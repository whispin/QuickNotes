import { powerMonitor, screen, type BrowserWindow } from 'electron'
import { applyWindowShield } from './win-stealth'

let stealthEnabled = true
let environmentHooksInstalled = false
const windows = new Map<BrowserWindow, { title: string; primary: boolean }>()

function syncNativeShield(window: BrowserWindow): void {
  if (window.isDestroyed() || typeof window.getNativeWindowHandle !== 'function') return
  applyWindowShield(window.getNativeWindowHandle(), stealthEnabled)
}

/**
 * Re-verify native display affinity and DWM shield on one window without
 * toggling protection off first (so visible windows never leak a frame).
 */
export function reverifyStealthWindow(window: BrowserWindow): void {
  if (!stealthEnabled || process.platform !== 'win32' || window.isDestroyed()) return
  syncNativeShield(window)
}

/**
 * Re-verify native display affinity and DWM shield on all managed windows without
 * toggling protection off first (so visible windows never leak a frame).
 */
export function reverifyStealthWindows(): void {
  if (!stealthEnabled || process.platform !== 'win32') return
  for (const window of windows.keys()) {
    if (!window.isDestroyed()) syncNativeShield(window)
  }
}

function ensureEnvironmentHooks(): void {
  if (environmentHooksInstalled || process.platform !== 'win32') return
  environmentHooksInstalled = true
  // Display hotplug / DPI scaling changes and lock-screen / sleep resume can cause
  // Windows DWM to drop window display affinity; re-verify seamlessly on each event.
  const reverify = () => reverifyStealthWindows()
  if (typeof screen?.on === 'function') {
    screen.on('display-added', reverify)
    screen.on('display-removed', reverify)
    screen.on('display-metrics-changed', reverify)
  }
  if (typeof powerMonitor?.on === 'function') {
    powerMonitor.on('resume', reverify)
    powerMonitor.on('unlock-screen', reverify)
  }
}

/** Windows can lose capture protection after a soft-hide; reset it when restoring. */
export function applyContentProtection(window: BrowserWindow, forceReset = false): void {
  if (window.isDestroyed()) return
  if (stealthEnabled && forceReset && process.platform === 'win32') {
    window.setContentProtection(false)
  }
  window.setContentProtection(stealthEnabled)
  syncNativeShield(window)
}

function applyWindowPrivacy(window: BrowserWindow, title: string, primary: boolean): void {
  if (window.isDestroyed()) return
  applyContentProtection(window)
  // Chromium's share-window picker omits untitled windows even without content protection.
  window.setTitle(stealthEnabled ? '' : title)
  if (primary) {
    window.setSkipTaskbar(stealthEnabled)
    if (process.platform === 'darwin') window.setHiddenInMissionControl(stealthEnabled)
  }
}

/** Every app window follows the preference, including ones created after a toggle. */
export function registerStealthWindow(window: BrowserWindow, title: string, primary = false): void {
  ensureEnvironmentHooks()
  windows.set(window, { title, primary })
  applyWindowPrivacy(window, title, primary)
  window.on('page-title-updated', (event) => {
    event.preventDefault()
    window.setTitle(stealthEnabled ? '' : title)
  })
  window.on('restore', () => {
    if (stealthEnabled && process.platform === 'win32') syncNativeShield(window)
  })
  window.once('closed', () => windows.delete(window))
}

export function setStealthEnabled(enabled: boolean): void {
  stealthEnabled = enabled
  for (const [window, { title, primary }] of windows) {
    applyWindowPrivacy(window, title, primary)
  }
}
