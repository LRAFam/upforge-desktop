/**
 * Which round a video position belongs to. A round "starts" a little before its first event,
 * because jumping to a round seeks ROUND_SEEK_LEAD_MS ahead of that event: without the lead,
 * "Watch R8" landed 2 s before R8's first event and the page labelled it R7.
 */
export const ROUND_SEEK_LEAD_MS = 2000

export interface TimedRound { roundNumber: number; firstVideoOffsetMs: number | null }

/** Rounds with a video position, earliest first. */
export function timedRoundsOf<T extends TimedRound>(rounds: readonly T[]): T[] {
  return rounds
    .filter(r => r.firstVideoOffsetMs != null)
    .sort((a, b) => (a.firstVideoOffsetMs ?? 0) - (b.firstVideoOffsetMs ?? 0))
}

/** Where a round starts on the video (ms): its first event minus the seek lead, never below 0. */
export function roundStartMs(round: TimedRound): number {
  return Math.max(0, (round.firstVideoOffsetMs ?? 0) - ROUND_SEEK_LEAD_MS)
}

/** Seconds to seek to when jumping to a round. Same point the round is said to start. */
export function roundSeekSeconds(round: TimedRound): number | null {
  return round.firstVideoOffsetMs == null ? null : roundStartMs(round) / 1000
}

/**
 * The round (0-based roundNumber) playing at `ms`. Before the first round → the first round;
 * after the last start → the last round. Null when no round has a video position.
 */
export function roundAtMs(rounds: readonly TimedRound[], ms: number): number | null {
  const timed = timedRoundsOf(rounds)
  if (!timed.length) return null
  let current = timed[0].roundNumber
  for (const r of timed) {
    if (ms >= roundStartMs(r)) current = r.roundNumber
    else break
  }
  return current
}
