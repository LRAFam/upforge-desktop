/**
 * The one "Start UpForge with Windows?" choice in setup. Asked once, for new setups only: players
 * who finished setup before keep whatever they had (off unless they switched it on in Settings).
 */

/**
 * The answer pre-selected in setup. Off, to match the Settings default (settings-manager.ts
 * `launchOnStartup: false`): setup asks, but never switches it on unless the player ticks it.
 * The owner's call: flip to `true` to pre-select it.
 */
export const LAUNCH_ON_STARTUP_SETUP_DEFAULT = false

export const LAUNCH_ON_STARTUP_CHOICE_LABEL = 'Start UpForge with Windows'
export const LAUNCH_ON_STARTUP_CHOICE_HINT = 'It waits quietly in the tray, so your matches are recorded and checked without opening the app.'

export interface LaunchOnStartupChoicePatch {
  launchOnStartup: boolean
  launchOnStartupPromptAnswered: true
}

export function launchOnStartupChoicePatch(enabled: boolean): LaunchOnStartupChoicePatch {
  return { launchOnStartup: enabled, launchOnStartupPromptAnswered: true }
}

/** What setup shows as chosen: the saved answer once there is one, else the default. */
export function initialLaunchOnStartupChoice(saved: { launchOnStartup?: boolean; launchOnStartupPromptAnswered?: boolean } | null | undefined): boolean {
  if (saved?.launchOnStartupPromptAnswered === true) return saved.launchOnStartup === true
  return LAUNCH_ON_STARTUP_SETUP_DEFAULT
}
