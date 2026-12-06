import type { ReplaySyncSummary } from '../../electron/main/valorant-replay-sync'

/** One line for Settings: what replay sync is doing, when it last saved a replay, and why not if stuck. */
export function replaySyncStatusLine(s: ReplaySyncSummary, relative: (iso: string) => string): string {
  if (s.health === 'off') return s.message
  const last = s.lastUploadMs != null ? `Last replay saved ${relative(new Date(s.lastUploadMs).toISOString()).toLowerCase()}.` : null
  const week = s.uploadedThisWeek > 0 ? `${s.uploadedThisWeek} this week.` : null
  if (s.health === 'ok') return ['Replays are syncing.', last, week].filter(Boolean).join(' ')
  return [s.message, last].filter(Boolean).join(' ')
}
