import { describe, expect, it } from 'vitest'
import { KEEP_PLAN_ERROR, parseKeepPlan, parsePlanStatus } from './plan-ending'

describe('parsePlanStatus', () => {
  it('a plan set to end gives its end date', () => {
    expect(parsePlanStatus({ status: 200, data: { subscription: { status: 'active', cancel_at_period_end: true, ends_at: '2027-01-03T10:00:00Z' } } }))
      .toEqual({ ok: true, cancelScheduled: true, endsAt: '2027-01-03T10:00:00Z' })
    expect(parsePlanStatus({ status: 200, data: { subscription: { status: 'active', cancel_at_period_end: true, ends_at: null, current_period_end: '2027-01-04T10:00:00Z' } } }))
      .toEqual({ ok: true, cancelScheduled: true, endsAt: '2027-01-04T10:00:00Z' })
  })

  it('renewing, ended, no plan or an error → nothing scheduled', () => {
    expect(parsePlanStatus({ status: 200, data: { subscription: { status: 'active', cancel_at_period_end: false, current_period_end: '2027-01-03T10:00:00Z' } } }))
      .toEqual({ ok: true, cancelScheduled: false, endsAt: null })
    expect(parsePlanStatus({ status: 200, data: { subscription: { status: 'canceled', cancel_at_period_end: true } } }).ok && true).toBe(true)
    expect(parsePlanStatus({ status: 200, data: { subscription: { status: 'canceled', cancel_at_period_end: true } } })).toEqual({ ok: true, cancelScheduled: false, endsAt: null })
    expect(parsePlanStatus({ status: 200, data: { subscription: null } })).toEqual({ ok: true, cancelScheduled: false, endsAt: null })
    expect(parsePlanStatus({ status: 500, data: null })).toEqual({ ok: false })
    expect(parsePlanStatus(null)).toEqual({ ok: false })
  })
})

describe('parseKeepPlan', () => {
  it('kept', () => {
    expect(parseKeepPlan({ status: 200, data: { success: true, kept: true, renews_at: '2027-01-03T10:00:00Z' } }))
      .toEqual({ ok: true, renewsAt: '2027-01-03T10:00:00Z' })
  })
  it('missing endpoint falls back to the web plan page', () => {
    expect(parseKeepPlan({ status: 404, data: null })).toEqual({ ok: false, fallback: true })
    expect(parseKeepPlan({ status: 405, data: null })).toEqual({ ok: false, fallback: true })
  })
  it('errors keep the API message, else a plain one', () => {
    expect(parseKeepPlan({ status: 422, data: { success: false, message: 'This plan has already ended.' } }))
      .toEqual({ ok: false, fallback: false, message: 'This plan has already ended.' })
    expect(parseKeepPlan(null)).toEqual({ ok: false, fallback: false, message: KEEP_PLAN_ERROR })
  })
})
