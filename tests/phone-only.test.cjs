const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

function setup(t, { stealthEnabled = true, phoneOnlyMode = true, viewers = false } = {}) {
  const handlers = new Map()
  const keys = new Set()
  const sent = []
  const noop = () => {}
  const state = { inCoderPage: true, inConversationPage: false, inSettingsPage: false }
  const settings = { dashscopeApiKey: 'fixture', stealthEnabled, phoneOnlyMode }
  let onViewersChanged = noop
  let onSettingsChanged = noop
  let onPageChange = noop

  const window = {
    position: [100, 100],
    visible: false,
    isDestroyed: () => false,
    isVisible() {
      return this.visible
    },
    isFocused: () => false,
    getPosition() {
      return this.position
    },
    setPosition(x, y) {
      this.position = [x, y]
    },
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

  const prevWindow = global.mainWindow
  global.mainWindow = window
  t.after(() => {
    global.mainWindow = prevWindow
  })
  t.mock.method(global, 'setInterval', () => 1)
  t.mock.method(global, 'clearInterval', noop)

  let miniShown = false
  let miniBlocked = null
  let toolbarSuppressed = null
  const api = load('src/main/shortcuts.ts', {
    electron: {
      app: { hide: noop },
      ipcMain: { handle: (name, cb) => handlers.set(name, cb) },
      globalShortcut: {
        register: (key) => {
          keys.add(key)
          return true
        },
        unregister: (key) => keys.delete(key),
        isRegistered: (key) => keys.has(key)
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
      setToolbarSuppressed: (v) => {
        toolbarSuppressed = v
      },
      setToolbarWidth: noop
    },
    './mini-bar-window': {
      showMiniBar: () => {
        miniShown = true
      },
      hideMiniBar: () => {
        miniShown = false
      },
      setMiniBarBlocked: (v) => {
        miniBlocked = v
      },
      isMiniBarVisible: () => miniShown,
      miniBarModeOf: () => null,
      moveMiniBar: noop,
      updateMiniBarState: noop
    },
    './take-screenshot': {},
    './region-picker': { pickCaptureRegion: async () => null },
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
    './settings': {
      settings,
      onSettingsChanged: (fn) => {
        onSettingsChanged = fn
      }
    },
    './transcription': {
      onTranscriptionStart: noop,
      onTranscriptionEnd: noop,
      onTranscriptionError: noop,
      onScreenshotSentence: noop
    },
    './mobile-sync': {
      hasMobileViewers: () => viewers,
      onMobileViewersChanged: (fn) => {
        onViewersChanged = fn
      },
      markMobileDirty: noop,
      pageMobile: noop,
      onMobileCommand: noop,
      registerMobileSource: noop
    }
  })

  const actions = [
    'hideOrShowMainWindow',
    'toggleMiniBar',
    'takeScreenshot',
    'appendScreenshot',
    'stopSolutionStream',
    'generateHint',
    'toggleTranscription',
    'moveMainWindowUp'
  ]
  handlers.get('initShortcuts')(
    null,
    Object.fromEntries(actions.map((action, i) => [action, { key: `Control+F${i + 1}` }]))
  )

  return {
    api,
    state,
    settings,
    window,
    sent,
    active: (action) => !!api.registeredShortcut(action),
    setViewers: (next) => {
      viewers = next
      onViewersChanged()
    },
    updateSettings: (patch) => {
      const prev = { ...settings }
      Object.assign(settings, patch)
      onSettingsChanged(prev)
    },
    pageChanged: () => onPageChange(),
    miniShown: () => miniShown,
    miniBlocked: () => miniBlocked,
    toolbarSuppressed: () => toolbarSuppressed
  }
}

test('phone-only mode keeps action shortcuts only while a phone viewer is connected', (t) => {
  const f = setup(t, { stealthEnabled: true, phoneOnlyMode: true, viewers: false })

  // No viewers: restricted to background shortcuts only.
  assert.equal(f.active('hideOrShowMainWindow'), true)
  assert.equal(f.active('takeScreenshot'), false)
  assert.equal(f.active('appendScreenshot'), false)
  assert.equal(f.active('stopSolutionStream'), false)
  assert.equal(f.active('toggleTranscription'), false)
  assert.equal(f.active('toggleMiniBar'), false)
  assert.equal(f.active('moveMainWindowUp'), false)

  // Phone connects: action shortcuts register while desktop window stays hidden.
  f.setViewers(true)
  assert.equal(f.window.isVisible(), false)
  assert.equal(f.active('takeScreenshot'), true)
  assert.equal(f.active('appendScreenshot'), true)
  assert.equal(f.active('stopSolutionStream'), true)
  assert.equal(f.active('toggleTranscription'), true)
  // Window-only and mini-bar toggles remain disabled in phone-only mode.
  assert.equal(f.active('toggleMiniBar'), false)
  assert.equal(f.active('moveMainWindowUp'), false)

  // Switching to conversation mode keeps hint shortcut live too.
  f.state.inCoderPage = false
  f.state.inConversationPage = true
  f.pageChanged()
  assert.equal(f.active('generateHint'), true)
  assert.equal(f.active('takeScreenshot'), false)

  // Phone disconnects: degrades back to hidden-window defaults.
  f.setViewers(false)
  assert.equal(f.active('generateHint'), false)
  assert.equal(f.active('stopSolutionStream'), false)
  assert.equal(f.active('hideOrShowMainWindow'), true)
})

test('hideOrShowMainWindow exits phone-only mode, unblocks mini-bar & toolbar, and reveals main window', (t) => {
  const f = setup(t, { stealthEnabled: true, phoneOnlyMode: true, viewers: false })
  assert.equal(f.window.isVisible(), false)

  f.api.runShortcutAction('hideOrShowMainWindow')
  assert.equal(f.settings.phoneOnlyMode, false)
  assert.equal(f.window.isVisible(), true)
  assert.equal(f.miniBlocked(), false)
  assert.equal(f.toolbarSuppressed(), false)
  assert.deepEqual(f.sent, [['phone-only-exited']])
  assert.equal(f.active('takeScreenshot'), true)
  assert.equal(f.active('toggleMiniBar'), true)
})

test('toggling phone-only on from settings navigates back to mode page and suppresses toolbar', (t) => {
  const f = setup(t, { stealthEnabled: true, phoneOnlyMode: false, viewers: true })
  f.window.visible = true
  f.state.inCoderPage = false
  f.state.inSettingsPage = true
  f.pageChanged()
  f.sent.length = 0

  f.updateSettings({ phoneOnlyMode: true })
  assert.equal(f.toolbarSuppressed(), true)
  assert.deepEqual(f.sent, [['phone-only-entered']])

  // Tray / single-instance reveal also cleanly exits phone-only mode.
  f.sent.length = 0
  f.api.revealMainWindow(f.window)
  assert.equal(f.settings.phoneOnlyMode, false)
  assert.equal(f.miniBlocked(), false)
  assert.equal(f.toolbarSuppressed(), false)
  assert.deepEqual(f.sent, [['phone-only-exited']])
})

test('phoneOnlyMode has no effect when stealthEnabled is off', (t) => {
  const f = setup(t, { stealthEnabled: false, phoneOnlyMode: true, viewers: false })
  f.window.visible = true
  f.pageChanged()
  assert.equal(f.active('takeScreenshot'), true)
  assert.equal(f.active('toggleMiniBar'), true)
  assert.equal(f.active('moveMainWindowUp'), true)

  // Turning stealth off while phoneOnlyMode stays on does not force hiding or block mini bar.
  f.updateSettings({ stealthEnabled: false })
  assert.equal(f.window.isVisible(), true)
})
