const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

function setup(t, { platform = 'win32', stealthEnabled = true, metrics = [{ pid: 100 }, { pid: 200 }] } = {}) {
  const desc = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform })
  t.after(() => Object.defineProperty(process, 'platform', desc))

  t.mock.timers.enable({ apis: ['setTimeout'] })

  let onStart = null
  let onStarting = null
  let onEnd = null
  let onSettings = null
  let running = false
  const scans = []
  const settings = { stealthEnabled }

  const mod = load('src/main/audio-disguise.ts', {
    electron: { app: { getAppMetrics: () => metrics } },
    './settings': {
      settings,
      onSettingsChanged: (fn) => {
        onSettings = fn
      }
    },
    './transcription': {
      isTranscriptionRunning: () => running,
      onTranscriptionStarting: (fn) => {
        onStarting = fn
      },
      onTranscriptionStart: (fn) => {
        onStart = fn
      },
      onTranscriptionEnd: (fn) => {
        onEnd = fn
      }
    },
    './win-stealth': {
      disguiseAudioSessions: (pids) => {
        scans.push(pids)
        return pids.length
      }
    }
  })

  return {
    mod,
    settings,
    scans,
    starting: () => onStarting(),
    start: () => onStart(),
    end: () => onEnd(),
    setRunning: (v) => {
      running = v
    },
    updateStealth: (next) => {
      const prev = { ...settings }
      settings.stealthEnabled = next
      onSettings(prev)
    }
  }
}

test('collects full app PID tree and runs immediate + 3 delayed rescans (500, 1500, 4000ms)', (t) => {
  const f = setup(t, { metrics: [{ pid: 111 }, { pid: 222 }, { pid: process.pid }] })
  f.start()
  assert.equal(f.scans.length, 1)
  assert.ok(f.scans[0].includes(process.pid))
  assert.ok(f.scans[0].includes(111))
  assert.ok(f.scans[0].includes(222))

  t.mock.timers.tick(499)
  assert.equal(f.scans.length, 1)
  t.mock.timers.tick(1)
  assert.equal(f.scans.length, 2)
  t.mock.timers.tick(1000)
  assert.equal(f.scans.length, 3)
  t.mock.timers.tick(2500)
  assert.equal(f.scans.length, 4)
})

test('cancels pending rescans on transcription end', (t) => {
  const f = setup(t)
  f.start()
  assert.equal(f.scans.length, 1)

  t.mock.timers.tick(500)
  assert.equal(f.scans.length, 2)

  f.end()
  t.mock.timers.tick(10000)
  assert.equal(f.scans.length, 2)
})

test('re-triggers on repeated starts and cancels stale timers from prior start', (t) => {
  const f = setup(t)
  f.start()
  assert.equal(f.scans.length, 1)

  t.mock.timers.tick(300)
  f.start()
  assert.equal(f.scans.length, 2)

  // Prior 500ms timer was cancelled: at +200ms no extra scan fires.
  t.mock.timers.tick(200)
  assert.equal(f.scans.length, 2)

  // New 500ms timer fires at +500ms.
  t.mock.timers.tick(300)
  assert.equal(f.scans.length, 3)
})

test('skips disguise when stealth is disabled', (t) => {
  const off = setup(t, { platform: 'win32', stealthEnabled: false })
  off.start()
  t.mock.timers.tick(5000)
  assert.equal(off.scans.length, 0)
})

test('skips disguise on non-Windows platforms', (t) => {
  const mac = setup(t, { platform: 'darwin', stealthEnabled: true })
  mac.start()
  t.mock.timers.tick(5000)
  assert.equal(mac.scans.length, 0)
})

test('disguises early on transcription start request and when stealth is enabled mid-session', (t) => {
  const f = setup(t, { platform: 'win32', stealthEnabled: true })
  f.starting()
  assert.equal(f.scans.length, 1)

  f.end()
  f.scans.length = 0
  f.updateStealth(false)
  f.setRunning(true)
  f.updateStealth(true)
  assert.equal(f.scans.length, 1)
})
