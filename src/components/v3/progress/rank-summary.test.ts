import { describe, expect, it } from 'vitest'
import { linePaths, peakLine, rankPointRows, rankSummary, rankTimeline, spansYears, untrackedGames } from './progress-chart'

const snap = (date: string, rank: string | null, rr: number, elo: number) => ({ date, rank, rr, elo })

// Shaped like the reviewed account: placeholder 0 RR start + idle repeats, a Diamond 2 peak, a gap, then Plat 1.
const history = [
  snap('2026-11-03T10:00:00Z', 'Platinum 2', 0, 1500),
  snap('2026-11-03T11:00:00Z', 'Platinum 2', 0, 1500),
  snap('2026-11-04T11:00:00Z', 'Platinum 2', 0, 1500),
  snap('2026-11-07T11:00:00Z', 'Diamond 1', 30, 1830),
  snap('2026-11-09T11:00:00Z', 'Diamond 2', 10, 1910),
  snap('2026-11-13T11:00:00Z', 'Diamond 2', 10, 1910),
  snap('2026-11-13T12:00:00Z', 'Diamond 2', 10, 1910),
  snap('2026-11-14T11:00:00Z', 'Platinum 3', 80, 1780),
  snap('2026-12-06T11:00:00Z', 'Platinum 1', 50, 1550),
]

describe('rankTimeline', () => {
  it('drops the 0 RR placeholder start and collapses no-change repeats', () => {
    const s = rankTimeline(history)
    expect(s.map(p => p.rank)).toEqual(['Diamond 1', 'Diamond 2', 'Platinum 3', 'Platinum 1'])
    expect(s.some(p => p.rr === 0)).toBe(false)
  })
  it('keeps a lone 0 RR history (nothing better to show)', () => {
    expect(rankTimeline([snap('2026-01-01', 'Gold 1', 0, 1200), snap('2026-01-02', 'Gold 1', 0, 1250)])).toHaveLength(2)
  })
  it('flags jumps bigger than one game as untracked-game gaps', () => {
    const s = rankTimeline(history)
    expect(s.map(p => p.gap)).toEqual([false, true, true, true])
    expect(untrackedGames(-230)).toBe(5)
    expect(untrackedGames(60)).toBe(2)
  })
  it('sorts by date even when the API order is mixed', () => {
    const s = rankTimeline([history[8], history[4], history[3]])
    expect(s.map(p => p.rank)).toEqual(['Diamond 1', 'Diamond 2', 'Platinum 1'])
  })
})

describe('rankSummary / peakLine', () => {
  it('reports the peak (latest time it was held) and whole divisions from it', () => {
    const sum = rankSummary(history)!
    expect(sum.current.rank).toBe('Platinum 1')
    expect(sum.peak.rank).toBe('Diamond 2')
    expect(new Date(sum.peak.t).toISOString().slice(0, 10)).toBe('2026-11-09')
    expect(sum.divisionsFromPeak).toBe(4)
    expect(sum.atPeak).toBe(false)
    expect(peakLine(sum)).toBe('Peak Diamond 2 (9 Nov) · 4 divisions below')
  })
  it('says "at your peak" when the latest point is the highest', () => {
    const sum = rankSummary(history.slice(0, 5))!
    expect(sum.atPeak).toBe(true)
    expect(peakLine(sum)).toBe('At your peak: Diamond 2')
  })
  it('is null with no usable points', () => {
    expect(rankSummary([])).toBeNull()
    expect(peakLine(null)).toBeNull()
  })
})

describe('dates across years', () => {
  const two = [snap('2025-11-16T12:00:00Z', 'Platinum 1', 88, 1588), snap('2026-03-02T12:00:00Z', 'Platinum 2', 40, 1640)]
  it('adds the year to rows when the points span years', () => {
    expect(spansYears(rankTimeline(two))).toBe(true)
    expect(rankPointRows(rankTimeline(two)).map(r => r.date)).toEqual(['16 Nov 2025', '2 Mar 2026'])
  })
  it('keeps short dates inside one year', () => {
    expect(rankPointRows(rankTimeline(history)).map(r => r.date)[0]).toBe('7 Nov')
  })
  it('labels a gap row as untracked games, not one giant swing', () => {
    const rows = rankPointRows(rankTimeline(history))
    expect(rows[2].change).toBe('−130 rating over at least 3 untracked games')
    expect(rows[1].change).toBe('+80 rating over at least 2 untracked games')
  })
})

describe('linePaths', () => {
  it('splits the line into solid tracked parts and dashed gaps', () => {
    const pts = [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 20, y: 0 }]
    expect(linePaths(pts, [false, false, true])).toEqual({ solid: 'M0,0 L10,5', dashed: 'M10,5 L20,0' })
  })
})
