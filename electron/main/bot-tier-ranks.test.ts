import { afterEach, describe, expect, it, vi } from 'vitest'
import { BOT_TIER_RANKS_CACHE_MS, BOT_TIER_RANKS_WAIT_MS, BotTierRanks } from './bot-tier-ranks'

afterEach(() => { vi.useRealTimers() })

describe('BotTierRanks', () => {
  it('uses the rank, cached between launches', async () => {
    let now = 1000
    const fetchRanks = vi.fn(async () => ({ valorantRank: 'Gold 1', cs2PremierRating: 16000 }))
    const ranks = new BotTierRanks({ userId: () => 7, fetchRanks, now: () => now })
    expect(await ranks.forLaunch('valorant')).toEqual({ bot_tier: 'gold', bot_tier_source: 'rank' })
    expect(await ranks.forLaunch('cs2')).toEqual({ bot_tier: 'diamond', bot_tier_source: 'rank' })
    expect(fetchRanks).toHaveBeenCalledTimes(1)
    now += BOT_TIER_RANKS_CACHE_MS + 1
    await ranks.forLaunch('valorant')
    expect(fetchRanks).toHaveBeenCalledTimes(2)
  })

  it('signed out, or a failed fetch: no tier (the difficulty, as before)', async () => {
    expect(await new BotTierRanks({ userId: () => null, fetchRanks: async () => ({ valorantRank: 'Gold 1' }) }).forLaunch('valorant')).toEqual({})
    expect(await new BotTierRanks({ userId: () => 1, fetchRanks: async () => { throw new Error('offline') } }).forLaunch('valorant')).toEqual({})
  })

  it('never holds a launch for a slow fetch', async () => {
    vi.useFakeTimers()
    const ranks = new BotTierRanks({ userId: () => 1, fetchRanks: () => new Promise(() => {}) })
    const launch = ranks.forLaunch('valorant')
    await vi.advanceTimersByTimeAsync(BOT_TIER_RANKS_WAIT_MS + 1)
    expect(await launch).toEqual({})
  })

  it('the player pick wins for the same account only', async () => {
    let user: number | null = 1
    const ranks = new BotTierRanks({ userId: () => user, fetchRanks: async () => ({ valorantRank: 'Iron 1' }) })
    ranks.setPlayerPick('immortal')
    expect(await ranks.forLaunch('valorant')).toEqual({ bot_tier: 'immortal', bot_tier_source: 'player' })
    user = 2
    expect(await ranks.forLaunch('valorant')).toEqual({ bot_tier: 'iron', bot_tier_source: 'rank' })
  })
})
