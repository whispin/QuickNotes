// 截图模式 end to end in node: the real shortcuts.ts and transcription.ts, with
// Electron, the recognition socket and the AI streams faked. Not a test file.
const { EventEmitter } = require('node:events')
const load = require('./load-source.cjs')

const tick = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve))
}

/** An AI stream the test feeds by hand; like the real one it ends when aborted */
function controlledStream(signal) {
  const queue = []
  let wake = () => {}
  let done = false
  let failure = null
  signal?.addEventListener('abort', () => wake())
  const push = async (item) => {
    queue.push(item)
    wake()
    await tick()
  }
  return {
    text: (delta) => push({ kind: 'text', delta }),
    reason: (delta) => push({ kind: 'reasoning', delta }),
    async end() {
      done = true
      wake()
      await tick()
    },
    async fail(message) {
      failure = new Error(message)
      wake()
      await tick()
    },
    iterable: (async function* () {
      for (;;) {
        if (signal?.aborted) return
        if (queue.length) {
          yield queue.shift()
          continue
        }
        if (failure) throw failure
        if (done) return
        await new Promise((resolve) => {
          wake = resolve
        })
      }
    })()
  }
}

/** One line per message, so a whole conversation compares at a glance */
function compact(messages) {
  return messages.map((message) => {
    const content =
      typeof message.content === 'string'
        ? message.content
        : message.content.map((part) => (part.type === 'image' ? '[图]' : part.text)).join('')
    return `${message.role}:${content}`
  })
}

module.exports = function setup(t, initialSettings = {}) {
  const handlers = new Map()
  const registered = new Map()
  const sent = []
  const sockets = []
  const requests = []
  const clipboardWrites = []
  const hintRegenerations = []
  const noop = () => {}
  const state = { inCoderPage: true, inConversationPage: false, inSettingsPage: false }
  let onPageChange = noop
  let onSettings = []
  let mobileSource = () => ({})
  let screenshotCounter = 0
  let capture = null
  let picked = null

  const settings = {
    codeCopyToClipboard: false,
    clipboardContent: 'answer',
    codeAutoSave: false,
    codeSaveDir: '',
    dashscopeApiKey: 'test',
    conversationMinChars: 4,
    conversationIgnoreWords: '嗯\n好的',
    ...initialSettings
  }

  class Socket extends EventEmitter {
    static OPEN = 1
    static CONNECTING = 0
    readyState = 1
    constructor() {
      super()
      sockets.push(this)
      queueMicrotask(() => this.emit('open'))
    }
    event(message) {
      this.emit('message', Buffer.from(JSON.stringify(message)))
    }
    send(data) {
      if (typeof data !== 'string') return
      const action = JSON.parse(data).header.action
      if (action === 'run-task')
        queueMicrotask(() => this.event({ header: { event: 'task-started' } }))
      if (action === 'finish-task')
        queueMicrotask(() => this.event({ header: { event: 'task-finished' } }))
    }
    close() {
      this.readyState = 3
      this.emit('close')
    }
    ping() {
      /* unused mock */
    }
    terminate() {
      this.close()
    }
  }

  const window = {
    visible: true,
    isDestroyed: () => false,
    isVisible() {
      return this.visible
    },
    isFocused: () => false,
    focus: noop,
    blur: noop,
    getPosition: () => [100, 100],
    setPosition: noop,
    setOpacity: noop,
    setIgnoreMouseEvents: noop,
    setAlwaysOnTop: noop,
    moveTop: noop,
    hide() {
      this.visible = false
    },
    showInactive() {
      this.visible = true
    },
    show() {
      this.visible = true
    },
    webContents: { send: (channel, ...args) => sent.push([channel, ...args]) }
  }

  const previousWindow = global.mainWindow
  global.mainWindow = window
  t.mock.method(global, 'setInterval', () => ({ unref: noop }))
  t.mock.method(global, 'clearInterval', noop)

  const request = (kind, messages, signal, extra = {}) => {
    const stream = controlledStream(signal)
    requests.push({
      kind,
      messages: compact(messages),
      signal,
      ...extra,
      text: stream.text,
      reason: stream.reason,
      end: stream.end,
      fail: stream.fail
    })
    return stream.iterable
  }

  const api = load('src/main/shortcuts.ts', {
    ws: Socket,
    electron: {
      app: { hide: noop },
      ipcMain: {
        handle: (name, callback) => handlers.set(name, callback),
        on: (name, callback) => handlers.set(name, callback)
      },
      globalShortcut: {
        register: (key, callback) => {
          registered.set(key, callback)
          return true
        },
        unregister: (key) => registered.delete(key),
        isRegistered: (key) => registered.has(key)
      },
      screen: { getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920 } }] },
      clipboard: { writeText: async (text) => clipboardWrites.push(text) }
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
    './take-screenshot': {
      takeScreenshot: () => {
        const image = `img-${++screenshotCounter}`
        return capture ? capture.then(() => image) : Promise.resolve(image)
      }
    },
    './region-picker': {
      pickCaptureRegion: async () => null,
      pickScreenshot: async () => picked
    },
    './save-screenshot': { saveScreenshotToDisk: noop },
    './ai': {
      getSolutionStream: (messages, signal, query) =>
        request('solution', messages, signal, { query }),
      getFollowUpStream: (messages, question, signal) =>
        request('follow-up', [...messages, { role: 'user', content: question }], signal, {
          query: question
        }),
      getGeneralStream: (messages, signal, query) =>
        request('general', messages, signal, { query }),
      getVoiceFollowUpStream: (messages, heard, signal, query) =>
        request('voice', messages, signal, { heard, query })
    },
    './conversation': {
      requestHint: () => true,
      stopHints: () => false,
      regenerateHint: () => hintRegenerations.push(true),
      clearConversation: noop
    },
    './state': {
      state,
      inModePage: () => state.inCoderPage || state.inConversationPage,
      setPageChangeHandler: (callback) => {
        onPageChange = callback
      }
    },
    './settings': {
      settings,
      getModeProfile: () => ({ apiKey: 'test-key' }),
      onSettingsChanged: (callback) => onSettings.push(callback)
    },
    './mobile-sync': {
      hasMobileViewers: () => false,
      onMobileViewersChanged: noop,
      markMobileDirty: noop,
      pageMobile: noop,
      onMobileCommand: noop,
      registerMobileSource: (name, source) => {
        if (name === 'screenshot') mobileSource = source
      }
    }
  })

  const KEYS = {
    takeScreenshot: 'F1',
    appendScreenshot: 'F2',
    stopSolutionStream: 'F3',
    copyAnswer: 'F4',
    clearTranscription: 'F5',
    snipScreenshot: 'F6',
    snipAppendScreenshot: 'F7',
    regenerate: 'F8'
  }
  handlers.get('initShortcuts')(
    null,
    Object.fromEntries(Object.entries(KEYS).map(([action, key]) => [action, { action, key }]))
  )

  let now = 1000
  t.mock.method(performance, 'now', () => (now += 1000))

  t.after(async () => {
    await handlers.get('stop-transcription')?.()
    global.mainWindow = previousWindow
  })

  return {
    api,
    handlers,
    state,
    settings,
    sent,
    requests,
    clipboardWrites,
    hintRegenerations,
    tick,
    compact,
    mobile: () => mobileSource(),
    /** The request made last */
    last: () => requests.at(-1),
    /** Every payload sent to the page on `channel` */
    sentOn: (channel) => sent.filter(([name]) => name === channel).map(([, ...args]) => args),
    /** The answer text as the page accumulates it since the last clear */
    pageText() {
      const from = sent.findLastIndex(([name]) => name === 'solution-clear')
      return sent
        .slice(from + 1)
        .filter(([name]) => name === 'solution-chunk')
        .map(([, chunk]) => chunk)
        .join('')
    },
    async press(action) {
      const callback = registered.get(KEYS[action])
      if (!callback) throw new Error(`${action} is not registered`)
      callback()
      await tick()
    },
    async ask(question) {
      void handlers.get('sendFollowUpQuestion')(null, question)
      await tick()
    },
    /** Hold the next captures back until the returned function is called */
    holdCapture() {
      let release
      capture = new Promise((resolve) => {
        release = resolve
      })
      return async () => {
        capture = null
        release()
        await tick()
      }
    },
    setPicked(value) {
      picked = value
    },
    async changeSettings(patch) {
      const previous = { ...settings }
      Object.assign(settings, patch)
      onSettings.forEach((listener) => listener(previous))
      await tick()
    },
    async leavePage() {
      state.inCoderPage = false
      onPageChange()
      await tick()
    },
    async listen(sources) {
      await handlers.get('start-transcription')(null, 'test', { purpose: 'screenshot', sources })
      await tick()
    },
    /** A sentence from the recogniser: the other side unless `source` says otherwise */
    async hear(text, { final = true, source = 'system' } = {}) {
      const socket = source === 'microphone' ? sockets.at(-1) : sockets[0]
      socket.event({
        header: { event: 'result-generated' },
        payload: { output: { sentence: { text, sentence_end: final } } }
      })
      await tick()
    }
  }
}

module.exports.tick = tick
module.exports.compact = compact
