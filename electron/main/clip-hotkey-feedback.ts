/**
 * F9 pressed with no recording running. When OBS isn't connected the player is told recording isn't
 * set up (and the toast opens Settings → Recording); otherwise the old "start a match first" text.
 */
export function clipHotkeyNotRecording(obsConnected: boolean, gameLabel: string): { title: string; body: string; setUp: boolean } {
  if (!obsConnected) {
    return { title: 'Recording isn\'t set up', body: 'Open UpForge to turn it on (2 min). F9 then saves clip moments.', setUp: true }
  }
  return { title: 'Not recording', body: `Start a ${gameLabel} match first — F9 saves clip moments during recording`, setUp: false }
}

/** Settings → Recording, starting OBS setup once (useSettings reads `setup=obs`). */
export const RECORDING_SETUP_ROUTE = { path: '/settings', query: { tab: 'recording', setup: 'obs' } }
