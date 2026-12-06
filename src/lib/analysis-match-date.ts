/**
 * When an analysed match was played (ms). The analysis is often created after midnight, so its
 * created_at put a late-night match on the next day ("25 Nov" in Compare moments while every other
 * screen said "24 Nov"). Prefer the API's played_at, then the match data's start time, then created_at.
 */
export function analysisMatchMs(playedAt: unknown, matchStartMs: unknown, createdAt: unknown, now = Date.now()): number {
  const parse = (v: unknown) => (typeof v === 'string' ? Date.parse(v) : NaN)
  const played = parse(playedAt)
  if (Number.isFinite(played) && played > 0) return played
  // A start time "now" (the parser's fallback when the match has none) is not a match date.
  if (typeof matchStartMs === 'number' && Number.isFinite(matchStartMs) && matchStartMs > 0 && matchStartMs < now - 60_000) return matchStartMs
  const created = parse(createdAt)
  return Number.isFinite(created) ? created : 0
}
