import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

export interface EdrDetectionResult {
  domainJoined: boolean
  edrProcesses: string[]
}

export interface StealthBootConfig {
  pebDisguise: boolean
}

interface NativeWinStealth {
  applyWindowShield(hwnd: Buffer, enabled: boolean): boolean
  applyProcessMitigations(): boolean
  disguiseAudioSessions(pids: number[]): number
  writeClipboardExcluded(text: string): boolean
  applyPebDisguise(): boolean
  detectEdr(): EdrDetectionResult
}

const BOOT_CONFIG_FILE = 'stealth-boot.json'
const EMPTY_EDR: EdrDetectionResult = { domainJoined: false, edrProcesses: [] }
const ADDON_RELATIVE_PATH = join('native', 'win-stealth', 'build', 'Release', 'win_stealth.node')

let loaded = false
let addon: NativeWinStealth | null = null
let warnedMissing = false

function candidateAddonPaths(): string[] {
  const paths: string[] = []
  if (process.resourcesPath) {
    paths.push(join(process.resourcesPath, 'app.asar.unpacked', ADDON_RELATIVE_PATH))
    paths.push(join(process.resourcesPath, ADDON_RELATIVE_PATH))
  }
  paths.push(join(__dirname, '..', '..', ADDON_RELATIVE_PATH))
  paths.push(join(process.cwd(), ADDON_RELATIVE_PATH))
  return [...new Set(paths)]
}

function getAddon(): NativeWinStealth | null {
  if (process.platform !== 'win32') return null
  if (loaded) return addon
  loaded = true

  const localRequire = createRequire(__filename)
  const candidates = candidateAddonPaths()
  const target = candidates.find((p) => existsSync(p))
  if (!target) {
    if (!warnedMissing) {
      warnedMissing = true
      console.warn('[win-stealth] native addon not found; falling back to Electron defaults')
    }
    return null
  }

  try {
    addon = localRequire(target) as NativeWinStealth
  } catch (error) {
    if (!warnedMissing) {
      warnedMissing = true
      console.warn('[win-stealth] failed to load native addon; falling back to defaults:', error)
    }
    addon = null
  }
  return addon
}

export function isNativeStealthLoaded(): boolean {
  return getAddon() !== null
}

export function applyWindowShield(hwnd: Buffer | null | undefined, enabled: boolean): boolean {
  const native = getAddon()
  if (!native || !Buffer.isBuffer(hwnd) || hwnd.length < 4) return false
  try {
    return Boolean(native.applyWindowShield(hwnd, enabled))
  } catch (error) {
    console.warn('[win-stealth] applyWindowShield failed:', error)
    return false
  }
}

export function applyProcessMitigations(): boolean {
  const native = getAddon()
  if (!native) return false
  try {
    return Boolean(native.applyProcessMitigations())
  } catch (error) {
    console.warn('[win-stealth] applyProcessMitigations failed:', error)
    return false
  }
}

export function disguiseAudioSessions(pids: number[]): number {
  const native = getAddon()
  if (!native || !Array.isArray(pids) || pids.length === 0) return 0
  const valid = pids.filter((pid) => Number.isInteger(pid) && pid > 0)
  if (valid.length === 0) return 0
  try {
    return native.disguiseAudioSessions(valid)
  } catch (error) {
    console.warn('[win-stealth] disguiseAudioSessions failed:', error)
    return 0
  }
}

export function writeClipboardExcluded(text: string): boolean {
  const native = getAddon()
  if (!native) return false
  try {
    return Boolean(native.writeClipboardExcluded(text))
  } catch (error) {
    console.warn('[win-stealth] writeClipboardExcluded failed:', error)
    return false
  }
}

export function applyPebDisguise(): boolean {
  const native = getAddon()
  if (!native) return false
  try {
    return Boolean(native.applyPebDisguise())
  } catch (error) {
    console.warn('[win-stealth] applyPebDisguise failed:', error)
    return false
  }
}

export function detectEdr(): EdrDetectionResult {
  const native = getAddon()
  if (!native) return { ...EMPTY_EDR, edrProcesses: [] }
  try {
    const result = native.detectEdr()
    return {
      domainJoined: Boolean(result?.domainJoined),
      edrProcesses: Array.isArray(result?.edrProcesses) ? [...result.edrProcesses] : []
    }
  } catch (error) {
    console.warn('[win-stealth] detectEdr failed:', error)
    return { ...EMPTY_EDR, edrProcesses: [] }
  }
}

export function stealthBootConfigPath(userDataDir: string): string {
  return join(userDataDir, BOOT_CONFIG_FILE)
}

export function readStealthBootConfig(userDataDir: string): StealthBootConfig {
  try {
    const file = stealthBootConfigPath(userDataDir)
    if (!existsSync(file)) return { pebDisguise: false }
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as Partial<StealthBootConfig>
    return { pebDisguise: raw?.pebDisguise === true }
  } catch {
    return { pebDisguise: false }
  }
}

export function writeStealthBootConfig(userDataDir: string, pebDisguise: boolean): void {
  try {
    writeFileSync(
      stealthBootConfigPath(userDataDir),
      JSON.stringify({ pebDisguise: Boolean(pebDisguise) }),
      'utf-8'
    )
  } catch (error) {
    console.warn('[win-stealth] failed to write stealth-boot.json:', error)
  }
}
