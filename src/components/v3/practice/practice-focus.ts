/** Practice follows the one active focus (UXR1206-D1). Pure rules, tested. */

export type PracticeHeroKind = 'report' | 'challenge' | 'focus' | 'match' | 'session' | 'empty'

/** The shared active focus wins; the server's newest focus only when there is none yet. */
export function practiceFocusMetric(active: string | null | undefined, server: string | null | undefined): string | null {
  return active || server || null
}

/**
 * What Today leads with:
 * 1. a drill the player opened from a match report (they asked for it),
 * 2. the Rank Up Challenge step (a paid, scheduled programme: unchanged),
 * 3. the focus drill, or the focus itself when it has no trainer drill (its next-match task, said plainly),
 * 4. a coach drill from another habit, then the guided session.
 * Other habits' drills stay in the list below, never above the focus.
 */
export function practiceHeroKind(s: {
  reportDrill: boolean
  focusPlan: boolean
  focusDrills: number
  challenge: boolean
  matchDrill: boolean
  session: boolean
}): PracticeHeroKind {
  if (s.reportDrill) return 'report'
  if (s.challenge) return 'challenge'
  if (s.focusPlan) return 'focus'
  if (s.matchDrill) return 'match'
  if (s.session) return 'session'
  return 'empty'
}
