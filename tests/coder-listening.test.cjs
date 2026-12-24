const { test } = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const load = require('./load-source.cjs')

/** The 截图模式 page with its effects run, `capture` standing in for the audio devices */
function mount(t, settings = {}, capture = async () => ['system']) {
  const previous = global.window
  t.after(() => {
    global.window = previous
  })
  // The page's hooks, kept across renders: an effect runs again when its dependencies change
  const effects = []
  const refs = []
  let effect = 0
  let ref = 0
  const page = { toggle: null, started: [], captured: [], stops: 0, errors: [] }
  const state = {
    isTranscribing: false,
    setIsTranscribing(v) {
      state.isTranscribing = v
    },
    setTranscriptionText() {
      /* unused mock */
    },
    clearText() {
      /* unused mock */
    }
  }
  const store = Object.assign(() => state, { getState: () => state })
  global.window = {
    api: {
      onToggleTranscription: (f) => {
        page.toggle = f
      },
      removeToggleTranscriptionListener() {
        /* unused mock */
      },
      startTranscription: async (key, options) => {
        page.started.push(options)
      },
      stopTranscription: async () => {
        page.stops++
      },
      onTranscriptionText() {
        /* unused mock */
      },
      onTranscriptionError() {
        /* unused mock */
      },
      onTranscriptionStopped() {
        /* unused mock */
      },
      onTranscriptionCleared() {
        /* unused mock */
      },
      removeTranscriptionTextListener() {
        /* unused mock */
      },
      removeTranscriptionErrorListener() {
        /* unused mock */
      },
      removeTranscriptionStoppedListener() {
        /* unused mock */
      },
      removeTranscriptionClearedListener() {
        /* unused mock */
      }
    }
  }
  const mocks = {
    react: {
      ...React,
      useCallback: (f) => f,
      useEffect: (f, deps) => {
        const index = effect++
        const last = effects[index]
        if (last && deps.every((value, i) => Object.is(value, last.deps[i]))) return
        effects[index] = { f, deps, cleanup: last?.cleanup, due: true }
      },
      useRef: (value) => (refs[ref++] ??= { current: value })
    },
    '@/lib/store/settings': {
      useSettingsStore: () => ({
        dashscopeApiKey: 'test',
        conversationSilenceMs: 800,
        ...settings
      })
    },
    '@/conversation/listening': {
      stopListening() {
        /* unused mock */
      }
    },
    '@/lib/store/transcription': { useTranscriptionStore: store },
    '@/lib/store/solution': {
      useSolutionStore: () => ({
        setErrorMessage(message) {
          if (message) page.errors.push(message)
        }
      })
    },
    '@/lib/audio-capture': {
      startAudioCapture: (options) => {
        page.captured.push(options)
        return capture(options)
      },
      stopAudioCapture() {
        /* unused mock */
      },
      describeCaptureError: (failure, error) => `${failure}：${error.source}`
    },
    '@/lib/use-mode-page': {
      useModePage() {
        /* unused mock */
      }
    }
  }
  for (const name of [
    'AppHeader',
    'AppContent',
    'AppStatusBar',
    'PrerequisitesChecker',
    'SnipQuestionDialog',
    'TranscriptionBar'
  ])
    mocks['./' + name] = { [name]: () => null }
  const CoderPage = load('src/renderer/src/coder/index.tsx', mocks).default
  // Call again after changing `settings`, as a store update would
  const render = () => {
    effect = ref = 0
    CoderPage()
    for (const entry of effects) {
      if (!entry.due) continue
      entry.due = false
      entry.cleanup?.()
      entry.cleanup = entry.f()
    }
  }
  render()
  return { page, state, render }
}

test('screenshot toggle cancels a pending capture without starting recognition afterward', async (t) => {
  let resolveCapture,
    captures = 0
  const { page, state } = mount(t, {}, () =>
    ++captures === 1
      ? new Promise((r) => {
          resolveCapture = r
        })
      : Promise.resolve(['system'])
  )
  const first = page.toggle()
  await new Promise((r) => setImmediate(r))
  await page.toggle()
  resolveCapture(['system'])
  await first
  assert.equal(page.started.length, 0)
  assert.equal(page.stops, 1)
  assert.equal(state.isTranscribing, false)
})

/** What listening starts with: the capture asked for, then the recognition's options */
async function startedWith(t, settings, sources) {
  const { page, state } = mount(t, settings, async () => sources)
  await page.toggle()
  assert.equal(state.isTranscribing, true)
  return { capture: page.captured[0], options: page.started[0] }
}

test('without 语音自动追问 listening starts as before, whatever the source setting says', async (t) => {
  assert.deepEqual(await startedWith(t, { screenshotAudioMode: 'dual' }, ['system']), {
    capture: undefined,
    options: { provider: 'dashscope' }
  })
})

test('语音自动追问 on 仅扬声器 only adds the sentence pause of 对话模式', async (t) => {
  const settings = { screenshotVoiceFollowUp: true, screenshotAudioMode: 'system' }
  assert.deepEqual(await startedWith(t, settings, ['system']), {
    capture: undefined,
    options: { provider: 'dashscope', maxSentenceSilence: 800 }
  })
})

test('麦克风 + 扬声器 captures and recognizes both sources', async (t) => {
  const settings = { screenshotVoiceFollowUp: true, screenshotAudioMode: 'dual' }
  assert.deepEqual(await startedWith(t, settings, ['system', 'microphone']), {
    capture: { mode: 'dual' },
    options: {
      provider: 'dashscope',
      maxSentenceSilence: 800,
      sources: ['system', 'microphone']
    }
  })
})

test('a microphone that fails to open starts no listening at all, and says which it was', async (t) => {
  t.mock.method(console, 'error', () => {})
  const settings = { screenshotVoiceFollowUp: true, screenshotAudioMode: 'dual' }
  const { page, state } = mount(t, settings, async () => {
    throw Object.assign(new Error('denied'), { source: 'microphone' })
  })
  await page.toggle()
  assert.equal(page.started.length, 0)
  assert.equal(page.captured.length, 1)
  assert.deepEqual(page.errors, ['启动录音失败：microphone'])
  assert.equal(state.isTranscribing, false)
})

const settled = () => new Promise((r) => setImmediate(r))

test('choosing another source while listening restarts recognition with it', async (t) => {
  const settings = {}
  const { page, state, render } = mount(t, settings, async (options) =>
    options ? ['system', 'microphone'] : ['system']
  )
  await page.toggle()
  Object.assign(settings, { screenshotVoiceFollowUp: true, screenshotAudioMode: 'dual' })
  render()
  await settled()
  assert.equal(page.stops, 1)
  assert.deepEqual(page.captured, [undefined, { mode: 'dual' }])
  assert.deepEqual(page.started[1], {
    provider: 'dashscope',
    maxSentenceSilence: 800,
    sources: ['system', 'microphone']
  })
  assert.equal(state.isTranscribing, true)
  // Nothing that matters to recognition changed
  render()
  await settled()
  assert.equal(page.started.length, 2)
})

test('choosing while not listening starts nothing', async (t) => {
  const settings = {}
  const { page, render } = mount(t, settings)
  settings.screenshotVoiceFollowUp = true
  render()
  await settled()
  assert.equal(page.captured.length, 0)
  assert.equal(page.started.length, 0)
  assert.equal(page.stops, 0)
})

test('a microphone that fails to open on the way stops listening and says so', async (t) => {
  t.mock.method(console, 'error', () => {})
  const settings = { screenshotVoiceFollowUp: true }
  const { page, state, render } = mount(t, settings, async (options) => {
    if (options) throw Object.assign(new Error('denied'), { source: 'microphone' })
    return ['system']
  })
  await page.toggle()
  settings.screenshotAudioMode = 'dual'
  render()
  await settled()
  assert.equal(page.started.length, 1)
  assert.equal(state.isTranscribing, false)
  assert.deepEqual(page.errors, ['启动录音失败：microphone'])
})

test('toggling during the restart leaves listening off', async (t) => {
  const settings = {}
  const { page, state, render } = mount(t, settings)
  await page.toggle()
  settings.screenshotVoiceFollowUp = true
  render()
  await page.toggle()
  await settled()
  assert.equal(page.started.length, 1)
  assert.equal(state.isTranscribing, false)
})
