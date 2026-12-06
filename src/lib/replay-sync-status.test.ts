import { describe, expect, it } from 'vitest'
import type { ReplayUsage } from '../../electron/main/valorant-replay-sync'
import { rawKeptLine, replaySyncStatusLine, replayUpgradeOffer } from './replay-sync-status'

const base = { lastRunMs: null, uploadedThisWeek: 0, failedThisWeek: 0, pending: 0, lastError: null, usage: null, pausedUntilMs: null }
const rel = () => '2h ago'
const date = () => '3 Jan'
const JAN3 = Date.parse('2027-01-03T10:00:00Z')

const usage = (over: Partial<ReplayUsage> = {}): ReplayUsage => ({
  unlimited: false, limit: 30, used: 10, paused: false, pausedUntil: null, resetsAt: '2027-01-03T10:00:00Z',
  planName: 'Free', nextPlan: 'Plus', nextPlanTier: 'premium', nextPlanLimit: 150, ...over,
})
const free = usage()
const plus = usage({ limit: 150, planName: 'Plus', nextPlan: 'Pro', nextPlanTier: 'pro', nextPlanLimit: 300 })
const pro = usage({ limit: 300, planName: 'Pro', nextPlan: null, nextPlanTier: null, nextPlanLimit: null })
const admin = usage({ unlimited: true, limit: null, planName: null, nextPlan: null, nextPlanTier: null, nextPlanLimit: null, resetsAt: null })

describe('replaySyncStatusLine', () => {
  it('shows the last saved replay when syncing', () => {
    expect(replaySyncStatusLine({ ...base, health: 'ok', message: '', lastUploadMs: 1, uploadedThisWeek: 3 }, rel))
      .toBe('Replays are syncing. Last replay saved 2h ago. 3 this week.')
  })
  it('leads with the reason when stuck', () => {
    expect(replaySyncStatusLine({ ...base, health: 'failing', message: 'Riot refused the request.', lastUploadMs: 1 }, rel))
      .toBe('Riot refused the request. Last replay saved 2h ago.')
  })
  it('says when paused replays resume and how many were used', () => {
    expect(replaySyncStatusLine({ ...base, health: 'paused', message: '', lastUploadMs: 1, pausedUntilMs: JAN3, usage: { ...free, used: 30, paused: true } }, rel, date))
      .toBe('Replays paused until 3 Jan (30 of 30 used this month).')
  })
  it('mentions the limit calmly from 80 % used, not before', () => {
    expect(replaySyncStatusLine({ ...base, health: 'ok', message: '', lastUploadMs: 1, uploadedThisWeek: 3, usage: { ...free, used: 24 } }, rel, date))
      .toBe('Replays are syncing. Last replay saved 2h ago. 24 of 30 replays used — resets 3 Jan.')
    expect(replaySyncStatusLine({ ...base, health: 'ok', message: '', lastUploadMs: 1, uploadedThisWeek: 3, usage: { ...free, used: 23 } }, rel, date))
      .toBe('Replays are syncing. Last replay saved 2h ago. 3 this week.')
  })
  it('never mentions a limit for admins', () => {
    expect(replaySyncStatusLine({ ...base, health: 'ok', message: '', lastUploadMs: 1, usage: { ...admin, used: 500 } }, rel, date))
      .toBe('Replays are syncing. Last replay saved 2h ago.')
  })
})

describe('replayUpgradeOffer', () => {
  const paused = (u: ReplayUsage) => ({ ...base, health: 'paused' as const, message: '', lastUploadMs: 1, pausedUntilMs: JAN3, usage: { ...u, used: u.limit ?? 0, paused: true } })
  const near = (u: ReplayUsage, used: number) => ({ ...base, health: 'ok' as const, message: '', lastUploadMs: 1, usage: { ...u, used } })

  it('offers the next plan with its limit, from 80 % used or when paused', () => {
    expect(replayUpgradeOffer(near(free, 24))).toEqual({ label: 'Upgrade to Plus for 150', tier: 'plus' })
    expect(replayUpgradeOffer(paused(free))).toEqual({ label: 'Upgrade to Plus for 150', tier: 'plus' })
    expect(replayUpgradeOffer(near(plus, 120))).toEqual({ label: 'Upgrade to Pro for 300', tier: 'pro' })
    expect(replayUpgradeOffer(paused(plus))).toEqual({ label: 'Upgrade to Pro for 300', tier: 'pro' })
  })
  it('stays quiet below 80 %, on the top plan, for admins and when sync is off', () => {
    expect(replayUpgradeOffer(near(free, 23))).toBeNull()
    expect(replayUpgradeOffer(near(pro, 299))).toBeNull()
    expect(replayUpgradeOffer(paused(pro))).toBeNull()
    expect(replayUpgradeOffer(near(admin, 999))).toBeNull()
    expect(replayUpgradeOffer({ ...near(free, 30), health: 'off' })).toBeNull()
  })
})

describe('rawKeptLine', () => {
  it('shows the date the full replay file is removed, nothing when kept', () => {
    expect(rawKeptLine('2027-01-03T10:00:00Z', date)).toBe('Full replay file kept until 3 Jan.')
    expect(rawKeptLine(null)).toBeNull()
    expect(rawKeptLine(undefined)).toBeNull()
  })
})
