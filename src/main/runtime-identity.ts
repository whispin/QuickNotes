import { app } from 'electron'
import { join } from 'path'

export const RUNTIME_APP_NAME = 'QuickNotes'
export const APP_USER_MODEL_ID = 'app.quicknotes.desktop'

export interface RuntimeIdentityApp {
  name: string
  getPath(name: 'appData' | 'userData' | 'sessionData'): string
  setName(name: string): void
  setPath(name: 'userData' | 'sessionData', path: string): void
}

/**
 * Configure the runtime app name and default userData/sessionData directories
 * to the neutral QuickNotes identity without migrating or touching legacy folders.
 * Imported before anything opens userData or acquires the single-instance lock.
 */
export function configureRuntimeIdentity(electronApp: RuntimeIdentityApp = app): string {
  const appData = electronApp.getPath('appData')
  const currentUserData = electronApp.getPath('userData')
  const defaultUserData = join(appData, electronApp.name)
  const usesDefaultUserData = currentUserData === defaultUserData

  let currentSessionData: string | null = null
  try {
    currentSessionData = electronApp.getPath('sessionData')
  } catch {
    currentSessionData = null
  }

  if (electronApp.name !== RUNTIME_APP_NAME) {
    electronApp.setName(RUNTIME_APP_NAME)
  }

  if (!usesDefaultUserData) {
    // Respect explicit --user-data-dir overrides even if setName() altered userData
    if (electronApp.getPath('userData') !== currentUserData) {
      electronApp.setPath('userData', currentUserData)
    }
    return currentUserData
  }

  const targetUserData = join(appData, RUNTIME_APP_NAME)
  if (electronApp.getPath('userData') !== targetUserData) {
    electronApp.setPath('userData', targetUserData)
  }

  try {
    if (
      currentSessionData !== null &&
      currentSessionData === currentUserData &&
      currentUserData !== targetUserData
    ) {
      electronApp.setPath('sessionData', targetUserData)
    }
  } catch {
    // Ignore if the runtime refuses to update sessionData separately
  }

  return targetUserData
}

if (app && typeof app.getPath === 'function') {
  configureRuntimeIdentity(app)
}
