import { describe, expect, it } from 'vitest'
import { preferredSendCoachId, sendableMatches, sendCoachFacts, sendMatchKey } from './coach-format'

const abyss = { map: 'Abyss', agent: 'Jett', game_type: 'valorant', rounds_won: 11, rounds_lost: 13, kills: 20, deaths: 17, assists: 4 }

describe('sendableMatches', () => {
  it('lists a match analysed twice once (newest first wins)', () => {
    const out = sendableMatches([{ id: 9, ...abyss }, { id: 8, ...abyss }, { id: 7, map: 'Bind' }], [])
    expect(out.map(m => m.id)).toEqual([9, 7])
  })
  it('hides a match already sent to any coach, even as another analysis of it', () => {
    expect(sendableMatches([{ id: 9, ...abyss }, { id: 5, map: 'Lotus' }], [{ analysis: { id: 5 } }]).map(m => m.id)).toEqual([9])
    expect(sendableMatches([{ id: 9, ...abyss }], [{ analysis: { id: 8, ...abyss } }])).toEqual([])
  })
  it('rows without stats are only matched by id', () => {
    expect(sendMatchKey({ map: 'Bind' })).toBeNull()
  })
})

describe('preferredSendCoachId', () => {
  it('picks the coach who most recently finished a review', () => {
    const completed = [{ coach: { id: 1 }, completed_at: '2026-07-01T00:00:00Z' }, { coach: { id: 2 }, completed_at: '2026-12-01T00:00:00Z' }]
    expect(preferredSendCoachId([1, 2], completed, [])).toBe(2)
  })
  it('never picks a coach whose request to you is overdue', () => {
    expect(preferredSendCoachId([1, 2], [{ coach: { id: 1 }, completed_at: '2026-12-01T00:00:00Z' }], [{ coach: { id: 1 }, overdue: true }])).toBe(2)
  })
  it('no signal: lets the sheet decide', () => {
    expect(preferredSendCoachId([1, 2], [], [])).toBeNull()
  })
})

describe('sendCoachFacts', () => {
  it('reviews left and typical reply time', () => {
    expect(sendCoachFacts({ review_limits: { active_reviews: 0, active_reviews_limit: 1, reviews_this_month: 1, reviews_month_limit: 3 }, roster_metrics: { avg_response_hours: 30 } }))
      .toBe('2 left this month · usually replies within a day')
    expect(sendCoachFacts({ roster_metrics: { avg_response_hours: 5.4 } })).toBe('usually replies in about 5 hours')
    expect(sendCoachFacts({ roster_metrics: { avg_response_hours: null, completed_reviews: 0 } })).toBe('no reviews in the last 90 days')
    expect(sendCoachFacts({})).toBeNull()
  })
})
