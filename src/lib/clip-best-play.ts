/**
 * "Best play of the match": one clip per match worth sharing first.
 * Order: clutch > ace > 4K > 3K > bookmarked moment > 2K > single kill.
 * Deaths and objective fights are for learning, never the best play.
 * Shared by the main process (match-end toast) and the Clips view (label).
 */
export interface BestPlaySource {
  id: string
  trigger: string
  killCount?: number | null
  overallScore?: number | null
  favorited?: boolean
}

export const BEST_PLAY_LABEL = 'Best play'

/** Higher tier wins; null = never a best play. */
export function bestPlayTier(clip: BestPlaySource): number | null {
  const k = typeof clip.killCount === 'number' && clip.killCount > 0 ? clip.killCount : 0
  switch (clip.trigger) {
    case 'clutch': return 60
    case 'ace': return 50
    case 'multikill':
      if (k >= 5) return 50
      if (k === 4) return 40
      if (k === 3) return 30
      return 15
    case 'hotkey':
    case 'manual': return 20
    case 'kill': return 10
    default: return null
  }
}

/** Within a tier: more kills, then the AI score, then a starred clip. Earlier input wins ties. */
function compareWithinTier(a: BestPlaySource, b: BestPlaySource): number {
  const kills = (b.killCount ?? 0) - (a.killCount ?? 0)
  if (kills !== 0) return kills
  const score = (b.overallScore ?? -1) - (a.overallScore ?? -1)
  if (score !== 0) return score
  return Number(!!b.favorited) - Number(!!a.favorited)
}

/** The one clip to lead with, or null when the match has nothing shareable. */
export function pickBestPlay<T extends BestPlaySource>(clips: readonly T[]): T | null {
  let best: T | null = null
  let bestTier = -1
  for (const clip of clips) {
    const tier = bestPlayTier(clip)
    if (tier == null) continue
    if (tier > bestTier || (tier === bestTier && best && compareWithinTier(clip, best) < 0)) {
      best = clip
      bestTier = tier
    }
  }
  return best
}

/** Best-play clip ids, one per group of clips (e.g. one per match). */
export function bestPlayIds<T extends BestPlaySource>(groups: ReadonlyArray<readonly T[]>): Set<string> {
  const out = new Set<string>()
  for (const clips of groups) {
    const best = pickBestPlay(clips)
    if (best) out.add(best.id)
  }
  return out
}
