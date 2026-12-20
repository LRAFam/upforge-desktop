import { describe, expect, it } from 'vitest'
import {
  REVIEW_ASK_SNOOZE_MS, afterAnswered, afterShown, parseReviewAskMemory, reviewAskCopy, reviewAskDecision, reviewRewardLabel,
  type ReviewAskEligibility,
} from './review-ask'

const NOW = 1_800_000_000_000
const res = (over: Partial<ReviewAskEligibility> = {}): ReviewAskEligibility => ({
  eligible: true,
  desktop_ask: true,
  rank_up: { from: 'Gold 2', to: 'Platinum 1', tiers: 1 },
  rank_up_prompt_shown: false,
  reward: { kind: 'pro_days', days: 14 },
  ...over,
})

describe('rank-up review ask', () => {
  it('asks a first time only when the server switch is on and the API sees a climb', () => {
    expect(reviewAskDecision(res(), null, NOW)).toBe('show_first')
    expect(reviewAskDecision(res({ desktop_ask: false }), null, NOW)).toBe('hide')
    expect(reviewAskDecision(res({ desktop_ask: undefined }), null, NOW)).toBe('hide') // older API
    expect(reviewAskDecision(res({ eligible: false }), null, NOW)).toBe('hide')
    expect(reviewAskDecision(res({ rank_up: null }), null, NOW)).toBe('hide')
    expect(reviewAskDecision(null, null, NOW)).toBe('hide')
  })

  it('never asks again once the website (or this app) has shown it', () => {
    expect(reviewAskDecision(res({ rank_up_prompt_shown: true }), null, NOW)).toBe('hide')
  })

  it('an unanswered ask ("Not now" or ignored) comes back once, 3 days later, then stops', () => {
    const shown = res({ rank_up_prompt_shown: true })
    const first = afterShown(null, NOW)
    expect(first).toEqual({ status: 'snoozed', until: NOW + REVIEW_ASK_SNOOZE_MS, shows: 1 })
    expect(reviewAskDecision(shown, first, NOW + 1000)).toBe('hide')
    expect(reviewAskDecision(shown, first, NOW + REVIEW_ASK_SNOOZE_MS)).toBe('show_again')
    expect(reviewAskDecision(res({ desktop_ask: false }), first, NOW + REVIEW_ASK_SNOOZE_MS)).toBe('hide')
    const second = afterShown(first, NOW + REVIEW_ASK_SNOOZE_MS)
    expect(second.shows).toBe(2)
    expect(reviewAskDecision(shown, second, NOW * 2)).toBe('hide')
  })

  it('a reviewed or "Don\'t ask again" player is never asked', () => {
    const done = afterAnswered(afterShown(null, NOW))
    expect(done).toEqual({ status: 'done', shows: 1 })
    expect(reviewAskDecision(res(), done, NOW * 2)).toBe('hide')
    expect(afterShown(done, NOW).shows).toBe(1) // a fresh record never inherits a finished one
  })

  it('reads stored memory safely', () => {
    expect(parseReviewAskMemory(null)).toBeNull()
    expect(parseReviewAskMemory('not json')).toBeNull()
    expect(parseReviewAskMemory('{"status":"other"}')).toBeNull()
    expect(parseReviewAskMemory(JSON.stringify({ status: 'snoozed', until: 5, shows: 1 }))).toEqual({ status: 'snoozed', until: 5, shows: 1 })
  })

  it('uses plain words with no claim about why the player climbed', () => {
    const copy = reviewAskCopy({ from: 'Gold 2', to: 'Platinum 1' }, { kind: 'pro_days', days: 14 })
    expect(copy.title).toBe('You went Gold 2 → Platinum 1. Nice climb.')
    expect(copy.body).toContain('2 weeks of Pro free')
    expect(copy.body).toContain('good or bad')
    const text = `${copy.title} ${copy.body}`.toLowerCase()
    for (const banned of ['carry over', 'because', 'thanks to', 'helped you', 'improved']) expect(text).not.toContain(banned)
    expect(reviewAskCopy({ from: 'A', to: 'B' }, null).body).not.toContain('Pro')
  })

  it('labels the reward', () => {
    expect(reviewRewardLabel({ kind: 'pro_days', days: 7 })).toBe('1 week of Pro')
    expect(reviewRewardLabel({ kind: 'pro_days', days: 10 })).toBe('10 days of Pro')
    expect(reviewRewardLabel({ kind: 'pro_days', days: 0 })).toBeNull()
    expect(reviewRewardLabel(null)).toBeNull()
  })
})
