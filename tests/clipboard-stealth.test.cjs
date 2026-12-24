const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

function setup(t, { platform = 'win32', stealthEnabled = true, nativeResult = true } = {}) {
  const desc = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform })
  t.after(() => Object.defineProperty(process, 'platform', desc))

  const nativeCalls = []
  const electronCalls = []
  const handlers = new Map()
  const api = load('src/main/save-code.ts', {
    electron: {
      ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
      clipboard: {
        writeText: async (text) => {
          electronCalls.push(text)
        }
      }
    },
    './settings': {
      settings: {
        codeCopyToClipboard: true,
        clipboardContent: 'answer',
        codeAutoSave: false,
        codeSaveDir: '',
        stealthEnabled
      }
    },
    './win-stealth': {
      writeClipboardExcluded: (text) => {
        nativeCalls.push(text)
        return nativeResult
      }
    }
  })
  return { api, handlers, nativeCalls, electronCalls }
}

test('uses excluded native clipboard write on Windows when stealth is enabled', async (t) => {
  const f = setup(t, { platform: 'win32', stealthEnabled: true, nativeResult: true })
  await f.api.copyAnswerToClipboard('hello stealth')
  assert.deepEqual(f.nativeCalls, ['hello stealth'])
  assert.deepEqual(f.electronCalls, [])

  const res = await f.api.copyAnswerManually('manual answer')
  assert.deepEqual(res, { ok: true, kind: 'answer' })
  assert.deepEqual(f.nativeCalls, ['hello stealth', 'manual answer'])
  assert.deepEqual(f.electronCalls, [])
})

test('falls back to clipboard.writeText when native module is unavailable or fails', async (t) => {
  const f = setup(t, { platform: 'win32', stealthEnabled: true, nativeResult: false })
  await f.api.copyAnswerToClipboard('fallback text')
  assert.deepEqual(f.nativeCalls, ['fallback text'])
  assert.deepEqual(f.electronCalls, ['fallback text'])
})

test('uses standard clipboard.writeText when stealth is off or on non-Windows', async (t) => {
  const off = setup(t, { platform: 'win32', stealthEnabled: false, nativeResult: true })
  await off.api.copyAnswerToClipboard('normal text')
  assert.deepEqual(off.nativeCalls, [])
  assert.deepEqual(off.electronCalls, ['normal text'])

  const mac = setup(t, { platform: 'darwin', stealthEnabled: true, nativeResult: true })
  await mac.api.copyAnswerToClipboard('mac text')
  assert.deepEqual(mac.nativeCalls, [])
  assert.deepEqual(mac.electronCalls, ['mac text'])
})

test('clipboard:write-text IPC routes renderer copies (e.g. mobile-sync token URL) through stealth clipboard', async (t) => {
  const f = setup(t, { platform: 'win32', stealthEnabled: true, nativeResult: true })
  await f.handlers.get('clipboard:write-text')(null, 'http://192.168.1.2:8790/#t=secret')
  assert.deepEqual(f.nativeCalls, ['http://192.168.1.2:8790/#t=secret'])
  assert.deepEqual(f.electronCalls, [])
})
