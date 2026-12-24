import { app } from 'electron'
import { onSettingsChanged, settings } from './settings'
import {
  isTranscriptionRunning,
  onTranscriptionEnd,
  onTranscriptionStart,
  onTranscriptionStarting
} from './transcription'
import { disguiseAudioSessions } from './win-stealth'

export const RESCAN_DELAYS_MS = [500, 1500, 4000] as const

const pendingTimers = new Set<ReturnType<typeof setTimeout>>()

function collectAppPids(): number[] {
  const pids = new Set<number>()
  if (typeof process.pid === 'number' && process.pid > 0) pids.add(process.pid)
  if (typeof app?.getAppMetrics === 'function') {
    for (const metric of app.getAppMetrics()) {
      if (typeof metric?.pid === 'number' && metric.pid > 0) pids.add(metric.pid)
    }
  }
  return [...pids]
}

export function clearAudioDisguiseTimers(): void {
  for (const timer of pendingTimers) {
    clearTimeout(timer)
  }
  pendingTimers.clear()
}

export function triggerAudioSessionDisguise(): void {
  if (process.platform !== 'win32' || !settings.stealthEnabled) return
  clearAudioDisguiseTimers()

  const runScan = () => {
    if (process.platform !== 'win32' || !settings.stealthEnabled) return
    disguiseAudioSessions(collectAppPids())
  }

  runScan()
  for (const delay of RESCAN_DELAYS_MS) {
    const timer = setTimeout(() => {
      pendingTimers.delete(timer)
      runScan()
    }, delay)
    timer.unref?.()
    pendingTimers.add(timer)
  }
}

onTranscriptionStarting?.(() => {
  triggerAudioSessionDisguise()
})

onTranscriptionStart(() => {
  triggerAudioSessionDisguise()
})

onTranscriptionEnd(() => {
  clearAudioDisguiseTimers()
})

onSettingsChanged?.((previous) => {
  if (
    !previous.stealthEnabled &&
    settings.stealthEnabled &&
    (isTranscriptionRunning?.('screenshot') || isTranscriptionRunning?.('conversation'))
  ) {
    triggerAudioSessionDisguise()
  }
})
