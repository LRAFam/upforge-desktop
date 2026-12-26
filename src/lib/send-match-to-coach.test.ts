import { describe, expect, it } from 'vitest'
import { sendMatchState } from './send-match-to-coach'

const V = { game: 'valorant', matchId: 'm-1', hasLocalVideo: true }
const COACH = { id: 1, display_name: 'Astar', price_cents: 500 }
const ON = { success: true, enabled: true, from_price_cents: 500, coaches: [COACH], open_review: null, analysis_id: null, has_video: true }

describe('sendMatchState', () => {
  it('hides without a reply, without coaches, or when sending is off', () => {
    expect(sendMatchState(null, V).kind).toBe('hidden')
    expect(sendMatchState({ ...ON, coaches: [] }, V).kind).toBe('hidden')
    expect(sendMatchState({ enabled: false, reason: 'off', open_review: null }, V).kind).toBe('hidden')
  })
  it('offers a match whose video is in the cloud, on its report or its analysed page', () => {
    expect(sendMatchState(ON, V)).toEqual({
      kind: 'offer', price: '$5', coaches: [{ id: 1, name: 'Astar', price: '$5', turnaround: 'within 2 days' }], needsUpload: false, unseen: false, webPath: '/report/m-1',
    })
    expect(sendMatchState({ ...ON, from_price_cents: 750, analysis_id: 42 }, V)).toMatchObject({ price: '$7.50', webPath: '/valorant/results/42' })
  })
  it('asks for the upload when the only video is on this PC, and hides when there is none', () => {
    const none = { enabled: false, reason: 'no_video', coaches: [], open_review: null, analysis_id: null, has_video: false }
    expect(sendMatchState(none, V)).toMatchObject({ kind: 'offer', price: null, needsUpload: true })
    expect(sendMatchState(none, { ...V, hasLocalVideo: false }).kind).toBe('hidden')
  })
  it('names the coaches and price before the upload, and never asks for one nobody would take', () => {
    const before = { enabled: false, reason: 'no_video', needs_footage: true, coaches: [], open_review: null, analysis_id: null, has_video: false }
    const after_upload = { from_price_cents: 500, coaches: [{ ...COACH, turnaround_hours: 24 }] }
    expect(sendMatchState({ ...before, after_upload }, V)).toMatchObject({ price: '$5', needsUpload: true, unseen: false, coaches: [{ name: 'Astar', price: '$5', turnaround: 'within a day' }] })
    expect(sendMatchState({ ...before, after_upload: { from_price_cents: null, coaches: [] } }, V).kind).toBe('hidden')
    expect(sendMatchState({ ...before, after_upload: null }, V)).toMatchObject({ kind: 'offer', price: null, coaches: [], unseen: false })
  })
  it('a match the API has never seen: offered without a price, only when this PC has the video', () => {
    expect(sendMatchState({ not_uploaded: true }, V)).toMatchObject({ kind: 'offer', price: null, coaches: [], needsUpload: true, unseen: true })
    expect(sendMatchState({ not_uploaded: true }, { ...V, hasLocalVideo: false }).kind).toBe('hidden')
  })
  it('hides a match with no page to pay on', () => {
    expect(sendMatchState(ON, { ...V, game: 'cs2', matchId: 'demo:ab' }).kind).toBe('hidden')
  })
  it('always shows a review already paid for, even when sending is off', () => {
    const open_review = { id: 9, status: 'completed', coach: { id: 1, display_name: 'Astar' } }
    expect(sendMatchState({ enabled: false, reason: 'off', open_review }, V)).toEqual({ kind: 'sent', coachName: 'Astar', line: 'review ready', readPath: '/coach-feedback/9' })
    expect(sendMatchState({ enabled: true, open_review: { ...open_review, status: 'pending' } }, V)).toMatchObject({ line: 'waiting for the coach', readPath: null })
  })
})
