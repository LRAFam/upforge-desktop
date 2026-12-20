import { describe, expect, it, vi } from 'vitest'
import type { IpcMain } from 'electron'
import type { AuthManager } from '../auth-manager'

const track = vi.fn().mockResolvedValue(undefined)
vi.mock('../funnel-events', () => ({ trackFunnelEvent: (...a: unknown[]) => track(...a) }))
const { setupReviewAskHandlers } = await import('./review-ask-ipc')

function setup(data: unknown = {}) {
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
  let owner: number | null = 1
  const get = vi.fn().mockResolvedValue({ data })
  setupReviewAskHandlers({ handle: (name: string, h: (...args: unknown[]) => Promise<unknown>) => handlers.set(name, h) } as unknown as IpcMain,
    { getToken: () => owner ? `token-${owner}` : null, getUser: () => owner ? { id: owner } : null, getApi: () => ({ get }) } as unknown as AuthManager)
  return { handlers, get, setOwner: (id: number | null) => { owner = id } }
}

describe('review ask bridge', () => {
  it('reads the API eligibility endpoint and passes only the fields the ask needs', async () => {
    const s = setup({ eligible: true, desktop_ask: true, rank_up_prompt_shown: false, rank_up: { from: 'Gold 2', to: 'Platinum 1', tiers: 1, days: 9 }, reward: { kind: 'pro_days', days: 14 }, metrics: { total_analyses: 3 } })
    const result = await s.handlers.get('review-ask:check')!()
    expect(s.get).toHaveBeenCalledWith('/api/reviews/check-eligibility')
    expect(result).toEqual({ ok: true, userId: 1, data: { eligible: true, desktop_ask: true, rank_up_prompt_shown: false, rank_up: { from: 'Gold 2', to: 'Platinum 1', tiers: 1 }, reward: { kind: 'pro_days', days: 14 } } })
  })

  it('an older API without the switch reads as off', async () => {
    const s = setup({ eligible: true, rank_up: { from: 'A', to: 'B' } })
    expect(await s.handlers.get('review-ask:check')!()).toMatchObject({ ok: true, data: { desktop_ask: false } })
  })

  it('sends nothing while signed out and drops replies after an account switch', async () => {
    const s = setup({ eligible: true, desktop_ask: true })
    s.setOwner(null)
    expect(await s.handlers.get('review-ask:check')!()).toEqual({ ok: false })
    expect(s.get).not.toHaveBeenCalled()
    s.setOwner(1)
    s.get.mockImplementation(async () => { s.setOwner(2); return { data: { eligible: true } } })
    expect(await s.handlers.get('review-ask:check')!()).toEqual({ ok: false })
    s.get.mockRejectedValue(new Error('offline'))
    expect(await s.handlers.get('review-ask:check')!()).toEqual({ ok: false })
  })

  it('records the same once-per-player event the website uses', async () => {
    const s = setup()
    await s.handlers.get('review-ask:shown')!({}, { tiers: 1, reward_days: 14, again: false })
    expect(track).toHaveBeenCalledWith('review_rankup_prompt_shown', { tiers: 1, reward: 14, again: false })
  })
})
