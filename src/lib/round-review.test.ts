import { describe, expect, it, vi } from 'vitest'
import { allowanceLine, clockLabel, fixesOnRecording, gameToVideoMs, jumpSeconds, matchPageQuery, pollRoundReview, reviewSourceLine, roundReviewFlag, roundReviewGame, type RoundReview } from './round-review'

const review = (status: RoundReview['status']): RoundReview => ({ id: 1, round_number: 3, status, credit_returned: false, story: null, fixes: [], error: null, created_at: null })

describe('round review helpers', () => {
  it('leaves the decision to the API unless this machine switches it off', () => {
    expect(roundReviewFlag(true, null)).toBe(true)
    expect(roundReviewFlag(false, null)).toBe(true)
    expect(roundReviewFlag(false, { getItem: () => '1' })).toBe(true)
    expect(roundReviewFlag(true, { getItem: () => '0' })).toBe(false)
  })
  it('words the allowance in whole numbers', () => {
    expect(allowanceLine({ enabled: true, used: 7, limit: 10, remaining: 3, resets_at: '' })).toBe('3 of 10 round reviews left this month')
    expect(allowanceLine({ enabled: true, used: 0, limit: 1, remaining: 1, resets_at: '' })).toBe('1 of 1 round review left this month')
  })
  it('jumps to 2 s before the evidence', () => {
    expect(jumpSeconds(190000)).toBe(188)
    expect(jumpSeconds(500)).toBe(0)
    expect(clockLabel(190000)).toBe('3:10')
  })
  it('polls until done and stops at the cap', async () => {
    const states = [review('queued'), review('processing'), review('completed')]
    let i = 0
    const done = await pollRoundReview(async () => states[Math.min(i++, 2)], { sleep: async () => {} })
    expect(done?.status).toBe('completed')
    let calls = 0
    const capped = await pollRoundReview(async () => { calls++; return review('processing') }, { maxPolls: 3, sleep: async () => {} })
    expect(calls).toBe(3)
    expect(capped?.status).toBe('processing')
  })
})

describe('replay-only reviews (game clock)', () => {
  const md = { killEvents: [
    { timeSinceGameStartMillis: 100000, videoOffsetMs: 40000 },
    { timeSinceGameStartMillis: 300000, videoOffsetMs: 241000 },
    { timeSinceGameStartMillis: 200000 },
  ] }

  it('places game time on the recording using the nearest kill with both clocks', () => {
    expect(gameToVideoMs(110000, md)).toBe(50000)
    expect(gameToVideoMs(290000, md)).toBe(231000)
  })

  it('returns null when no kill carries both clocks', () => {
    expect(gameToVideoMs(110000, { killEvents: [{ timeSinceGameStartMillis: 1 }] })).toBeNull()
    expect(gameToVideoMs(110000, null)).toBeNull()
  })

  it('converts game-clock evidence and leaves video reviews alone', () => {
    const fixes = [{ title: 't', detail: 'd', evidence_ms: [110000] }]
    expect(fixesOnRecording({ fixes, timeline: 'game_clock' }, md)[0].evidence_ms).toEqual([50000])
    expect(fixesOnRecording({ fixes, timeline: 'video' }, md)[0].evidence_ms).toEqual([110000])
    expect(fixesOnRecording({ fixes }, md)[0].evidence_ms).toEqual([110000])
  })

  it('drops evidence it cannot place, so no Watch button seeks to the wrong moment', () => {
    const fixes = [{ title: 't', detail: 'd', evidence_ms: [110000] }]
    expect(fixesOnRecording({ fixes, timeline: 'game_clock' }, { killEvents: [] })[0].evidence_ms).toEqual([])
  })
})

describe('which games get round reviews', () => {
  it('offers Valorant and CS2 only', () => {
    expect(roundReviewGame('valorant')).toBe('valorant')
    expect(roundReviewGame('cs2')).toBe('cs2')
    expect(roundReviewGame('deadlock')).toBeNull()
    expect(roundReviewGame(undefined)).toBeNull()
  })
  it('says a CS2 review reads the demo, not a video', () => {
    expect(reviewSourceLine('cs2', 4)).toBe('The coach reads round 4 from the match demo and tells you what happened and what to change.')
    expect(reviewSourceLine('valorant', 4)).toBe('The coach watches round 4 and tells you what happened and what to change.')
  })
})

describe('round review ready toast (UXQ1225-B06)', () => {
  it('reads how the match page was opened, ignoring anything unsafe', () => {
    expect(matchPageQuery({ id: 'rec_1' })).toEqual({ id: 'rec_1' })
    expect(matchPageQuery({ timelineId: '42', round: '3' })).toEqual({ timelineId: '42' })
    expect(matchPageQuery({ id: ['abc'] })).toEqual({ id: 'abc' })
    expect(matchPageQuery({ id: '../x' })).toBeNull()
    expect(matchPageQuery({})).toBeNull()
  })

  it('stops polling when the page is closed', async () => {
    let stop = false
    const get = vi.fn(async () => { stop = true; return null })
    await pollRoundReview(get, { sleep: async () => {}, shouldStop: () => stop })
    expect(get).toHaveBeenCalledTimes(1)
  })
})
