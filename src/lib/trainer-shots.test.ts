import { describe, expect, it } from 'vitest'
import { shotBars, shotNumbers, shotSentence, shotSummary } from './trainer-shots'

const meta = (review: Record<string, unknown>) => ({ shot_review: review })
const base = { n: 4, hits: 2, heads: 1, aimed: 3, early: 1, late: 1, settled: 1, errs: [0.2, 3, 1, -1], marks: 'hmbm', mean_err_deg: 1.4, median_err_deg: 1 }

describe('shotSummary', () => {
  it('reads the trainer summary', () => {
    const s = shotSummary(meta(base))!
    expect(s.n).toBe(4)
    expect(s.hits).toBe(2)
    expect(s.medianErrDeg).toBe(1)
    expect(s.errs).toEqual([0.2, 3, 1, -1])
    expect(s.marks).toBe('hmbm')
  })

  it('is null without shots or with nonsense', () => {
    expect(shotSummary(undefined)).toBeNull()
    expect(shotSummary({})).toBeNull()
    expect(shotSummary(meta({ n: 0, hits: 0 }))).toBeNull()
    expect(shotSummary(meta({ n: 2, hits: 3 }))).toBeNull()
    expect(shotSummary({ shot_review: [1, 2] })).toBeNull()
    expect(shotSummary({ shots: 12 })).toBeNull()
  })

  it('keeps errs and marks the same length, at most 40', () => {
    const s = shotSummary(meta({ ...base, n: 60, errs: Array(60).fill(1), marks: 'm'.repeat(60) }))!
    expect(s.errs.length).toBe(40)
    expect(s.marks.length).toBe(40)
    const short = shotSummary(meta({ ...base, marks: 'hx' }))!
    expect(short.marks).toBe('h')
    expect(short.errs).toEqual([0.2])
  })

  it('drops an angle that is not one', () => {
    const s = shotSummary(meta({ ...base, median_err_deg: -3, mean_err_deg: 'x' }))!
    expect(s.medianErrDeg).toBeNull()
    expect(s.meanErrDeg).toBeNull()
  })
})

describe('shotBars', () => {
  it('scales to 8° and colours by hit', () => {
    const bars = shotBars(shotSummary(meta({ ...base, errs: [0.2, 16, 4, -1] }))!)
    expect(bars.map(b => b.kind)).toEqual(['head', 'miss', 'body', 'none'])
    expect(bars[1].height).toBe(1)
    expect(bars[2].height).toBe(0.5)
    expect(bars[3].err).toBeNull()
  })
})

describe('shotSentence', () => {
  const s = (o: Record<string, unknown>) => shotSentence(shotSummary(meta({ ...base, ...o }))!)
  it('says every shot hit', () => expect(s({ hits: 4 })).toBe('Every shot hit.'))
  it('says shots at nothing', () => expect(s({ errs: [-1, -1, 1, 1], marks: 'mmhh' })).toBe('2 of your misses were fired with no enemy in sight.'))
  it('says early', () => expect(s({ early: 4, late: 1 })).toMatch(/^Most clicks were early/))
  it('says late', () => expect(s({ early: 0, late: 3 })).toMatch(/^Most clicks were late/))
  it('falls back to the median', () => expect(s({})).toBe('Your clicks landed a median 1.0° from the nearest head.'))
  it('lists the numbers', () => expect(shotNumbers(shotSummary(meta(base))!)).toBe('4 shots · 2 hit · 1 head · median 1.0° · 1 early · 1 late'))
})
