const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')
const { createLoader } = require('./load-source.cjs')

test('thinking level helpers map, cycle and patch all five levels', () => {
  const { THINKING_LEVELS, thinkingLevelOf, nextThinkingLevel, thinkingLevelPatch } = load(
    'src/shared/api-profile.ts'
  )

  assert.deepEqual(THINKING_LEVELS, ['off', '', 'low', 'medium', 'high'])
  assert.equal(thinkingLevelOf({ disableThinking: true, reasoningEffort: 'high' }), 'off')
  assert.equal(thinkingLevelOf({ disableThinking: false, reasoningEffort: '' }), '')
  assert.equal(thinkingLevelOf({ disableThinking: false, reasoningEffort: 'medium' }), 'medium')
  assert.equal(thinkingLevelOf({ disableThinking: false, reasoningEffort: 'unknown' }), '')

  assert.deepEqual(
    THINKING_LEVELS.map((level) => nextThinkingLevel(level)),
    ['', 'low', 'medium', 'high', 'off']
  )

  // Turning thinking off keeps reasoningEffort intact for Settings
  assert.deepEqual(thinkingLevelPatch('off'), { disableThinking: true })
  assert.deepEqual(thinkingLevelPatch(''), { disableThinking: false, reasoningEffort: '' })
  assert.deepEqual(thinkingLevelPatch('high'), { disableThinking: false, reasoningEffort: 'high' })
})

test('cycleConversationThinkingLevel updates only the conversation profile and warns when shared', () => {
  const toasts = []
  const profileUpdates = []
  const credentialUpdates = []
  const state = {
    conversationProfileId: 'conv',
    screenshotProfileId: 'shot',
    apiProfiles: [
      {
        id: 'shot',
        name: '截图模型',
        model: 'gpt-5',
        disableThinking: false,
        reasoningEffort: 'high'
      },
      {
        id: 'conv',
        name: '对话快模型',
        model: 'deepseek-chat',
        disableThinking: true,
        reasoningEffort: 'medium'
      }
    ],
    disableThinking: false,
    reasoningEffort: '',
    updateProfile(id, patch) {
      profileUpdates.push([id, patch])
      const target = state.apiProfiles.find((p) => p.id === id)
      Object.assign(target, patch)
    },
    updateCredential(patch) {
      credentialUpdates.push(patch)
      Object.assign(state, patch)
    }
  }

  const { cycleConversationThinkingLevel } = createLoader({
    sonner: { toast: (message, opts) => toasts.push({ message, description: opts?.description }) },
    '@/lib/api-profiles': {
      THINKING_LEVEL_LABELS: { off: '关闭', '': '默认', low: '低', medium: '中', high: '高' }
    },
    '@/lib/store/settings': { useSettingsStore: { getState: () => state } }
  })('src/renderer/src/conversation/thinking.ts')

  // Cycle all 5 steps starting from off
  for (const [expectedLabel, expectedPatch] of [
    ['默认', { disableThinking: false, reasoningEffort: '' }],
    ['低', { disableThinking: false, reasoningEffort: 'low' }],
    ['中', { disableThinking: false, reasoningEffort: 'medium' }],
    ['高', { disableThinking: false, reasoningEffort: 'high' }],
    ['关闭', { disableThinking: true }]
  ]) {
    cycleConversationThinkingLevel()
    assert.deepEqual(profileUpdates.at(-1), ['conv', expectedPatch])
    assert.equal(toasts.at(-1).message, `思考等级已切换为「${expectedLabel}」`)
    assert.equal(toasts.at(-1).description, '对话快模型：下次生成生效')
  }
  assert.equal(credentialUpdates.length, 0)
  // Screenshot profile stayed untouched
  assert.equal(state.apiProfiles[0].disableThinking, false)
  assert.equal(state.apiProfiles[0].reasoningEffort, 'high')

  // Shared profile mentions it in the toast description
  state.screenshotProfileId = 'conv'
  cycleConversationThinkingLevel()
  assert.equal(toasts.at(-1).description, '对话快模型（与截图模式共用）：下次生成生效')

  // Missing profile falls back to flat credential fields
  state.conversationProfileId = 'missing'
  cycleConversationThinkingLevel()
  assert.deepEqual(credentialUpdates, [{ disableThinking: false, reasoningEffort: 'low' }])
  assert.equal(toasts.at(-1).description, '当前配置：下次生成生效')
})

test('useShortcutsStore merges cycleThinkingLevel onto persisted v5 shortcuts', () => {
  const saved = new Map([
    [
      'interview-coder-shortcuts',
      JSON.stringify({
        state: {
          shortcuts: {
            toggleHintMode: {
              action: 'toggleHintMode',
              key: 'CommandOrControl+Shift+9',
              defaultKey: 'CommandOrControl+Shift+G',
              category: 'Conversation'
            }
          }
        },
        version: 5
      })
    ]
  ])
  const previousStorage = global.localStorage
  global.localStorage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
    removeItem: (key) => saved.delete(key)
  }
  try {
    for (const [isMac, expectedKey] of [
      [false, 'CommandOrControl+Shift+E'],
      [true, 'Alt+Shift+E']
    ]) {
      const { useShortcutsStore } = load('src/renderer/src/lib/store/shortcuts.ts', {
        '../utils/env': {
          isMac,
          platformAlt: isMac ? 'Alt' : 'CommandOrControl'
        }
      })
      const { shortcuts } = useShortcutsStore.getState()
      assert.equal(shortcuts.toggleHintMode.key, 'CommandOrControl+Shift+9')
      assert.deepEqual(shortcuts.cycleThinkingLevel, {
        action: 'cycleThinkingLevel',
        key: expectedKey,
        defaultKey: expectedKey,
        category: 'Conversation'
      })
    }
  } finally {
    if (previousStorage === undefined) delete global.localStorage
    else global.localStorage = previousStorage
  }
})

test('main shortcuts scope cycleThinkingLevel to conversation page and emit cycle-thinking-level', (t) => {
  const registered = new Map()
  const handlers = new Map()
  const sent = []
  const state = { inCoderPage: true, inConversationPage: false }
  let onPageChange = () => {}
  const noop = () => {}

  global.mainWindow = {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    setIgnoreMouseEvents: noop,
    setAlwaysOnTop: noop,
    getBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    webContents: {
      send: (channel, ...args) => sent.push([channel, ...args]),
      isDestroyed: () => false
    }
  }
  t.after(() => {
    delete global.mainWindow
  })
  t.mock.method(global, 'setInterval', () => 1)
  t.mock.method(global, 'clearInterval', noop)

  const api = load('src/main/shortcuts.ts', {
    electron: {
      app: { hide: noop },
      ipcMain: { handle: (name, cb) => handlers.set(name, cb) },
      globalShortcut: {
        register: (key, cb) => {
          registered.set(key, cb)
          return true
        },
        unregister: (key) => registered.delete(key),
        isRegistered: (key) => registered.has(key)
      },
      screen: { getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920 } }] }
    },
    './window-privacy': { applyContentProtection: noop },
    './toolbar-window': {
      showToolbar: noop,
      hideToolbar: noop,
      setToolbarWanted: noop,
      reassertToolbarTopMost: noop,
      sendToToolbar: noop,
      setToolbarSuppressed: noop,
      setToolbarWidth: noop
    },
    './mini-bar-window': {
      showMiniBar: noop,
      hideMiniBar: noop,
      isMiniBarVisible: () => false,
      miniBarModeOf: () => null,
      moveMiniBar: noop,
      updateMiniBarState: noop
    },
    './take-screenshot': {},
    './region-picker': { pickCaptureRegion: noop },
    './save-screenshot': {},
    './save-code': {},
    './ai': {},
    './stream': {},
    './conversation': { requestHint: () => true },
    './state': {
      state,
      inModePage: () => state.inCoderPage || state.inConversationPage,
      setPageChangeHandler: (fn) => {
        onPageChange = fn
      }
    },
    './settings': { settings: { dashscopeApiKey: '' }, onSettingsChanged: noop },
    './transcription': {
      onTranscriptionStart: noop,
      onTranscriptionEnd: noop,
      onTranscriptionError: noop,
      onScreenshotSentence: noop
    },
    './mobile-sync': {
      hasMobileViewers: () => false,
      onMobileViewersChanged: noop,
      markMobileDirty: noop,
      pageMobile: noop,
      onMobileCommand: noop,
      registerMobileSource: noop
    }
  })

  handlers.get('initShortcuts')(null, {
    cycleThinkingLevel: { key: 'CommandOrControl+Shift+E' }
  })

  // Screenshot page: shortcut must not register
  assert.equal(api.registeredShortcut('cycleThinkingLevel'), undefined)
  assert.equal(registered.has('CommandOrControl+Shift+E'), false)

  // Conversation page: shortcut registers and emits IPC event
  state.inCoderPage = false
  state.inConversationPage = true
  onPageChange()
  sent.length = 0
  assert.equal(api.registeredShortcut('cycleThinkingLevel'), 'CommandOrControl+Shift+E')
  registered.get('CommandOrControl+Shift+E')()
  assert.deepEqual(sent, [['cycle-thinking-level']])
})
