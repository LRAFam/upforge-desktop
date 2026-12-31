import { describe, expect, it } from 'vitest'
import { roadmapConfirmLine, roadmapOfferLine } from './roadmap-offer'
import type { RoadmapOffer } from '../../../../electron/main/ipc/progress-plan-ipc'

const base: RoadmapOffer = { source: 'pro', canGenerate: true, quickReady: true, matchCount: 24, missing: null, matchesNeeded: 0 }

describe('roadmapOfferLine', () => {
  it('names the plan that pays for it and the matches it is built from', () => {
    expect(roadmapOfferLine(base)).toBe('Pro includes a 10-week plan each quarter. Build it from your last 24 matches.')
    expect(roadmapOfferLine({ ...base, source: 'plus' })).toMatch(/^Plus includes one 10-week plan a year\./)
    expect(roadmapOfferLine({ ...base, source: 'purchase' })).toMatch(/^Your 10-week plan is paid for\./)
  })
  it('says ready to build when answers need the form', () => {
    expect(roadmapOfferLine({ ...base, quickReady: false })).toBe("Pro includes a 10-week plan each quarter. It's ready to build.")
  })
  it('names the one missing step', () => {
    expect(roadmapOfferLine({ ...base, canGenerate: false, quickReady: false, missing: 'riot' })).toMatch(/Link your Riot ID/)
    expect(roadmapOfferLine({ ...base, canGenerate: false, quickReady: false, missing: 'matches', matchesNeeded: 1 }))
      .toMatch(/Play 1 more comp match and/)
    expect(roadmapOfferLine({ ...base, canGenerate: false, quickReady: false, missing: 'matches', matchesNeeded: 4 }))
      .toMatch(/Play 4 more comp matches/)
  })
})

describe('roadmapConfirmLine', () => {
  it('says which allowance is used', () => {
    expect(roadmapConfirmLine('pro')).toBe("This uses this quarter's Pro plan.")
    expect(roadmapConfirmLine('plus')).toBe("This uses this year's Plus plan.")
    expect(roadmapConfirmLine('purchase')).toBe('This uses the plan you bought.')
  })
})
