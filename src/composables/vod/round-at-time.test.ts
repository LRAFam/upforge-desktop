import { describe, expect, it } from 'vitest'
import { reportWatchQuery } from '../../lib/report-video'
import { roundFromQuery } from '../../components/v3/matchpage/valorant/round-link'
import { ROUND_SEEK_LEAD_MS, roundAtMs, roundSeekSeconds, roundStartMs } from './round-at-time'

// 0-based rounds, first event of each round on the video (ms).
const rounds = [
  { roundNumber: 0, firstVideoOffsetMs: 30_000 },
  { roundNumber: 6, firstVideoOffsetMs: 600_000 },
  { roundNumber: 7, firstVideoOffsetMs: 677_000 },
  { roundNumber: 8, firstVideoOffsetMs: 760_000 },
  { roundNumber: 9, firstVideoOffsetMs: null },
]

describe('roundAtMs', () => {
  it('"Watch R8" lands on round 8, not round 7 (the seek lead belongs to the round it leads into)', () => {
    const wanted = roundFromQuery(reportWatchQuery({ id: 'r', matchId: 'm', hasLocalFile: true, analysisReadiness: { ready: true, state: 'ready', message: '' } } as never, 8)?.round)
    expect(wanted).toBe(7)
    const target = rounds.find(r => r.roundNumber === wanted)!
    const seekMs = roundSeekSeconds(target)! * 1000
    expect(seekMs).toBe(677_000 - ROUND_SEEK_LEAD_MS)
    expect(roundAtMs(rounds, seekMs)).toBe(7) // shown as R8
  })

  it('switches round at the start (first event minus lead), not at the first event', () => {
    expect(roundAtMs(rounds, 677_000 - ROUND_SEEK_LEAD_MS - 1)).toBe(6)
    expect(roundAtMs(rounds, 677_000 - ROUND_SEEK_LEAD_MS)).toBe(7)
    expect(roundAtMs(rounds, 700_000)).toBe(7)
  })

  it('before the first round reads as the first round; after the last as the last timed round', () => {
    expect(roundAtMs(rounds, 0)).toBe(0)
    expect(roundAtMs(rounds, 9_999_999)).toBe(8)
  })

  it('ignores rounds without a video position, and returns null with none', () => {
    expect(roundAtMs([{ roundNumber: 3, firstVideoOffsetMs: null }], 1000)).toBeNull()
    expect(roundAtMs([], 1000)).toBeNull()
  })

  it('never seeks before 0', () => {
    expect(roundStartMs({ roundNumber: 0, firstVideoOffsetMs: 500 })).toBe(0)
    expect(roundSeekSeconds({ roundNumber: 0, firstVideoOffsetMs: null })).toBeNull()
  })
})
