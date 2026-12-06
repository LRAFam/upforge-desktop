/**
 * What the match page says while it loads, so a long load shows progress instead of a silent skeleton.
 * Elapsed time picks the line: the timeline (and, for cloud matches, the recording link) usually lands in a few seconds.
 */
export function matchLoadingLine(elapsedMs: number, cloud: boolean): string {
  if (elapsedMs < 2500) return 'Loading the match…'
  if (elapsedMs < 6000) return cloud ? 'Getting the cloud recording…' : 'Reading the match timeline…'
  if (elapsedMs < 15000) return 'Lining up rounds and events with the video…'
  return 'Still loading. Long matches take a little longer.'
}

/**
 * The player's time readout before the video knows its length. Cloud footage can take a few seconds:
 * say so instead of "0:00 / --:--".
 */
export function videoTimeLoading(hasSource: boolean, durationSec: number, playbackError: string | null): boolean {
  return hasSource && !playbackError && !(durationSec > 0)
}
