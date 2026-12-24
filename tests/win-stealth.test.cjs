const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const load = require('./load-source.cjs')

test('win-stealth returns safe no-ops on non-Windows platforms', (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  t.after(() => Object.defineProperty(process, 'platform', platform))

  const mod = load('src/main/win-stealth.ts')
  assert.equal(mod.isNativeStealthLoaded(), false)
  assert.equal(mod.applyWindowShield(Buffer.alloc(8), true), false)
  assert.equal(mod.applyProcessMitigations(), false)
  assert.equal(mod.disguiseAudioSessions([1234]), 0)
  assert.equal(mod.writeClipboardExcluded('secret'), false)
  assert.equal(mod.applyPebDisguise(), false)
  assert.deepEqual(mod.detectEdr(), { domainJoined: false, edrProcesses: [] })
})

test('win-stealth degrades safely on Windows when native binary is missing', (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: 'win32' })
  t.after(() => Object.defineProperty(process, 'platform', platform))

  const warnings = []
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')))

  const mod = load('src/main/win-stealth.ts', {
    'node:fs': {
      ...fs,
      existsSync: () => false
    }
  })

  assert.equal(mod.isNativeStealthLoaded(), false)
  assert.equal(mod.applyWindowShield(Buffer.alloc(8), true), false)
  assert.equal(mod.applyProcessMitigations(), false)
  assert.equal(mod.disguiseAudioSessions([process.pid]), 0)
  assert.equal(mod.writeClipboardExcluded('secret'), false)
  assert.equal(mod.applyPebDisguise(), false)
  assert.deepEqual(mod.detectEdr(), { domainJoined: false, edrProcesses: [] })
  assert.equal(warnings.length, 1)
})

test('stealth-boot.json round-trips boot flags safely', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiping-boot-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const mod = load('src/main/win-stealth.ts')
  assert.deepEqual(mod.readStealthBootConfig(dir), {
    pebDisguise: false,
    stealthEnabled: true,
    phoneOnlyMode: false
  })

  mod.writeStealthBootConfig(dir, true)
  assert.deepEqual(mod.readStealthBootConfig(dir), {
    pebDisguise: true,
    stealthEnabled: true,
    phoneOnlyMode: false
  })

  mod.writeStealthBootConfig(dir, { phoneOnlyMode: true })
  assert.deepEqual(mod.readStealthBootConfig(dir), {
    pebDisguise: true,
    stealthEnabled: true,
    phoneOnlyMode: true
  })

  mod.writeStealthBootConfig(dir, { pebDisguise: false, stealthEnabled: false })
  assert.deepEqual(mod.readStealthBootConfig(dir), {
    pebDisguise: false,
    stealthEnabled: false,
    phoneOnlyMode: true
  })

  fs.writeFileSync(mod.stealthBootConfigPath(dir), '{invalid-json', 'utf-8')
  assert.deepEqual(mod.readStealthBootConfig(dir), {
    pebDisguise: false,
    stealthEnabled: true,
    phoneOnlyMode: false
  })
})

test('window-privacy syncs native window shield on register, toggle, restore, and closed cleanup', () => {
  const calls = []
  const hwndMain = Buffer.from([1, 0, 0, 0, 0, 0, 0, 0])
  const hwndToolbar = Buffer.from([2, 0, 0, 0, 0, 0, 0, 0])

  class FakeWindow extends EventEmitter {
    constructor(hwnd) {
      super()
      this.hwnd = hwnd
      this.destroyed = false
      this.protection = []
    }
    isDestroyed() {
      return this.destroyed
    }
    getNativeWindowHandle() {
      return this.hwnd
    }
    setContentProtection(enabled) {
      this.protection.push(enabled)
    }
    setTitle(title) {
      this.title = title
    }
    setSkipTaskbar(skip) {
      this.skipTaskbar = skip
    }
    setHiddenInMissionControl(hidden) {
      this.hiddenInMissionControl = hidden
    }
  }

  const privacy = load('src/main/window-privacy.ts', {
    './win-stealth': {
      applyWindowShield: (hwnd, enabled) => {
        calls.push({ hwnd: hwnd[0], enabled })
        return true
      }
    }
  })

  const main = new FakeWindow(hwndMain)
  const toolbar = new FakeWindow(hwndToolbar)
  privacy.registerStealthWindow(main, '识屏 Shiping', true)
  privacy.registerStealthWindow(toolbar, '识屏 · 悬浮工具条')
  assert.deepEqual(calls, [
    { hwnd: 1, enabled: true },
    { hwnd: 2, enabled: true }
  ])

  calls.length = 0
  privacy.setStealthEnabled(false)
  assert.deepEqual(calls, [
    { hwnd: 1, enabled: false },
    { hwnd: 2, enabled: false }
  ])

  // Closing removes the JS map entry; subsequent toggles must not call applyWindowShield on closed window.
  toolbar.destroyed = true
  toolbar.emit('closed')

  calls.length = 0
  privacy.setStealthEnabled(true)
  assert.deepEqual(calls, [{ hwnd: 1, enabled: true }])

  // Restore path (forceReset) re-verifies native shield without turning it off first.
  calls.length = 0
  privacy.applyContentProtection(main, true)
  assert.deepEqual(calls, [{ hwnd: 1, enabled: true }])
})

test('window-privacy re-verifies native shield on display change, unlock-screen, and window restore without toggling off', (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: 'win32' })
  t.after(() => Object.defineProperty(process, 'platform', platform))

  const screenBus = new EventEmitter()
  const powerBus = new EventEmitter()
  const shieldCalls = []

  class FakeWindow extends EventEmitter {
    constructor(id) {
      super()
      this.hwnd = Buffer.from([id, 0, 0, 0, 0, 0, 0, 0])
      this.protection = []
    }
    isDestroyed() {
      return false
    }
    getNativeWindowHandle() {
      return this.hwnd
    }
    setContentProtection(enabled) {
      this.protection.push(enabled)
    }
    setTitle() {}
    setSkipTaskbar() {}
  }

  const privacy = load('src/main/window-privacy.ts', {
    electron: { screen: screenBus, powerMonitor: powerBus },
    './win-stealth': {
      applyWindowShield: (hwnd, enabled) => {
        shieldCalls.push({ id: hwnd[0], enabled })
        return true
      }
    }
  })

  const win = new FakeWindow(7)
  privacy.registerStealthWindow(win, '识屏 Shiping', true)
  const beforeProtectionCalls = win.protection.length
  shieldCalls.length = 0

  screenBus.emit('display-metrics-changed')
  powerBus.emit('unlock-screen')
  win.emit('restore')

  // Must re-verify native shield 3 times without ever toggling setContentProtection(false).
  assert.equal(win.protection.length, beforeProtectionCalls)
  assert.deepEqual(shieldCalls, [
    { id: 7, enabled: true },
    { id: 7, enabled: true },
    { id: 7, enabled: true }
  ])
})
