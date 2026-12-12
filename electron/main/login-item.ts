/**
 * "Launch on startup": start with Windows quietly in the tray, so matches are still recorded and
 * coached after a reboot without a window popping up. Pure rules; the caller applies them.
 */

/** Passed by the Windows login item: start in the tray instead of opening the window. */
export const HIDDEN_START_ARG = '--hidden'

export interface LoginItemUpdate {
  openAtLogin: boolean
  openAsHidden?: boolean
  args?: string[]
}

/**
 * Login item calls for the toggle. Windows matches entries by their arguments, so switching off
 * also removes an entry saved by older versions without `--hidden`.
 */
export function loginItemUpdates(enabled: boolean, platform: NodeJS.Platform): LoginItemUpdate[] {
  if (platform === 'win32') {
    return enabled
      ? [{ openAtLogin: true, args: [HIDDEN_START_ARG] }]
      : [{ openAtLogin: false, args: [HIDDEN_START_ARG] }, { openAtLogin: false }]
  }
  return [{ openAtLogin: enabled, openAsHidden: enabled }]
}

/**
 * Start in the tray: only when the system started the app at login AND the player is signed in
 * (signed out, the window is the only way to sign in, so it still opens).
 */
export function shouldStartHidden(input: { argv: readonly string[]; openedAsHidden?: boolean; authenticated: boolean }): boolean {
  if (!input.authenticated) return false
  return input.argv.includes(HIDDEN_START_ARG) || input.openedAsHidden === true
}
