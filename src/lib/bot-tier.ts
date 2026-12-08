/**
 * Trainer bot tiers, Iron to Radiant (upforge-trainer scripts/BotTier.gd). In drills whose enemies shoot back, the tier
 * sets how fast they shoot, how fast they peek and how often their first shot hits. The app picks the default from the
 * player's rank; the player can step it with ← → on the trainer's start and end cards.
 *
 * Results say which tier they were played on (metadata.bot_tier), and a run is only compared with runs on the same
 * tier (trainingComparisonModel). A launch without a tier plays the drill's difficulty as before.
 */
export const BOT_TIERS = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'diamond', 'ascendant', 'immortal', 'radiant'] as const
export type BotTier = typeof BOT_TIERS[number]
export type BotTierSource = 'rank' | 'player'

export function isBotTier(value: unknown): value is BotTier {
  return typeof value === 'string' && (BOT_TIERS as readonly string[]).includes(value)
}

/** "Gold bots" for a result's metadata, or null without a tier. */
export function botTierLabel(metadata: Record<string, unknown> | null | undefined): string | null {
  const tier = metadata?.bot_tier
  return isBotTier(tier) ? `${tier.charAt(0).toUpperCase()}${tier.slice(1)} bots` : null
}

const VALORANT_WORDS: Record<string, BotTier> = {
  iron: 'iron', bronze: 'bronze', silver: 'silver', gold: 'gold', plat: 'platinum', platinum: 'platinum',
  dia: 'diamond', diamond: 'diamond', asc: 'ascendant', ascendant: 'ascendant', immo: 'immortal', imm: 'immortal',
  immortal: 'immortal', radiant: 'radiant',
}

/** A Valorant rank ("Gold 2", "Immortal 1", "Radiant") → its tier; "Unranked", empty or unknown → null. */
export function botTierFromValorantRank(rank: string | null | undefined): BotTier | null {
  const m = /^\s*([a-z]+)\.?(?:\s*[1-3])?\s*$/i.exec(rank ?? '')
  return m ? VALORANT_WORDS[m[1].toLowerCase()] ?? null : null
}

/**
 * CS2 Premier rating → tier. The trainer's tier speeds come from time-to-damage by Premier rating (Leetify's public
 * figures: about 640 ms on average, 610 at 10–15k, 580 at 15–20k, 550–595 at 20–25k, 440–490 for the best players),
 * so the bands follow the same ratings.
 */
const PREMIER_BANDS: ReadonlyArray<[number, BotTier]> = [
  [30000, 'radiant'], [25000, 'immortal'], [20000, 'ascendant'], [15000, 'diamond'], [12500, 'platinum'],
  [10000, 'gold'], [7500, 'silver'], [5000, 'bronze'],
]
export function botTierFromPremierRating(rating: number | null | undefined): BotTier | null {
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating <= 0) return null
  for (const [min, tier] of PREMIER_BANDS) if (rating >= min) return tier
  return 'iron'
}

export interface PlayerRanks {
  valorantRank?: string | null
  cs2PremierRating?: number | null
}

/**
 * The tier a launch plays on: the player's own pick this session (← → in the trainer) wins, else the tier from their rank
 * in the game the trainer is set to, else none (the drill's difficulty, as before).
 */
export function launchBotTier(game: string | null | undefined, ranks: PlayerRanks, playerPick: BotTier | null):
  { bot_tier: BotTier; bot_tier_source: BotTierSource } | null {
  if (playerPick) return { bot_tier: playerPick, bot_tier_source: 'player' }
  const fromRank = game === 'valorant' ? botTierFromValorantRank(ranks.valorantRank)
    : game === 'cs2' ? botTierFromPremierRating(ranks.cs2PremierRating)
      : null
  return fromRank ? { bot_tier: fromRank, bot_tier_source: 'rank' } : null
}
