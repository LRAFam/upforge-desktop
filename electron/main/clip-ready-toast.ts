/**
 * "Clips Ready" toast after a match: leads with the best play, opens it on click,
 * and offers Share (upload if needed + copy the link) as a toast button.
 */
import { pickBestPlay, BEST_PLAY_LABEL, type BestPlaySource } from '../../src/lib/clip-best-play'
import { clipMomentLabel, type ClipMomentSource } from '../../src/lib/clip-priority'

export type ClipReadySource = BestPlaySource & ClipMomentSource

export interface ClipsReadyNotice {
  title: string
  body: string
  /** Clip the toast opens (the best play), or null to just open Clips. */
  bestClipId: string | null
  actions: string[]
}

export const CLIPS_READY_TITLE = 'UpForge — Clips Ready'
export const CLIPS_READY_SHARE_ACTION = 'Share'

export function clipsReadyNotice(clips: readonly ClipReadySource[], totalSaved: number, late = false): ClipsReadyNotice {
  const count = `${totalSaved} highlight clip${totalSaved === 1 ? '' : 's'} saved${late ? ' from your match' : ''}`
  const best = pickBestPlay(clips)
  if (!best) return { title: CLIPS_READY_TITLE, body: count, bestClipId: null, actions: [] }
  return {
    title: CLIPS_READY_TITLE,
    body: `${BEST_PLAY_LABEL}: ${clipMomentLabel(best)}. ${count}. Click to watch.`,
    bestClipId: best.id,
    actions: [CLIPS_READY_SHARE_ACTION],
  }
}
