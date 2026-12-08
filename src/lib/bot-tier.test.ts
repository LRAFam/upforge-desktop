import { describe, expect, it } from 'vitest'
import { BOT_TIERS, botTierFromPremierRating, botTierFromValorantRank, botTierLabel, isBotTier, launchBotTier } from './bot-tier'

describe('bot tiers', () => {
  it('has the trainer tiers, Iron to Radiant', () => {
    expect(BOT_TIERS).toEqual(['iron', 'bronze', 'silver', 'gold', 'platinum', 'diamond', 'ascendant', 'immortal', 'radiant'])
    expect(isBotTier('gold')).toBe(true)
    expect(isBotTier('Gold')).toBe(false)
    expect(isBotTier(3)).toBe(false)
  })

  it('reads a Valorant rank, with or without a division', () => {
    expect(botTierFromValorantRank('Gold 2')).toBe('gold')
    expect(botTierFromValorantRank('Immortal 3')).toBe('immortal')
    expect(botTierFromValorantRank('Radiant')).toBe('radiant')
    expect(botTierFromValorantRank('plat 1')).toBe('platinum')
    expect(botTierFromValorantRank('Unranked')).toBeNull()
    expect(botTierFromValorantRank(null)).toBeNull()
  })

  it('places a CS2 Premier rating on the same scale', () => {
    expect(botTierFromPremierRating(3000)).toBe('iron')
    expect(botTierFromPremierRating(11000)).toBe('gold')
    expect(botTierFromPremierRating(17500)).toBe('diamond')
    expect(botTierFromPremierRating(26000)).toBe('immortal')
    expect(botTierFromPremierRating(31000)).toBe('radiant')
    expect(botTierFromPremierRating(0)).toBeNull()
    expect(botTierFromPremierRating(null)).toBeNull()
  })

  it('a launch takes the player pick, else the rank of the game the trainer is set to, else no tier', () => {
    const ranks = { valorantRank: 'Silver 3', cs2PremierRating: 21000 }
    expect(launchBotTier('valorant', ranks, null)).toEqual({ bot_tier: 'silver', bot_tier_source: 'rank' })
    expect(launchBotTier('cs2', ranks, null)).toEqual({ bot_tier: 'ascendant', bot_tier_source: 'rank' })
    expect(launchBotTier('deadlock', ranks, null)).toBeNull()
    expect(launchBotTier('valorant', {}, null)).toBeNull()
    expect(launchBotTier('valorant', ranks, 'radiant')).toEqual({ bot_tier: 'radiant', bot_tier_source: 'player' })
  })

  it('labels a result that was played against a tier', () => {
    expect(botTierLabel({ bot_tier: 'diamond' })).toBe('Diamond bots')
    expect(botTierLabel({})).toBeNull()
    expect(botTierLabel(undefined)).toBeNull()
  })
})
