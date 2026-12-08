/**
 * The player's ranks for the trainer's default bot tier (src/lib/bot-tier.ts), and their own pick this session.
 * A launch never waits long for them: a cached answer is used for CACHE_MS, and a fetch that takes longer than
 * WAIT_MS launches without a tier (the drill's difficulty, as before) while the answer is kept for the next launch.
 */
import { launchBotTier, type BotTier, type BotTierSource, type PlayerRanks } from '../../src/lib/bot-tier'

export const BOT_TIER_RANKS_CACHE_MS = 10 * 60 * 1000
export const BOT_TIER_RANKS_WAIT_MS = 1500

export interface BotTierRankSources {
  /** Signed-in account id (ranks and picks belong to one account), or null. */
  userId: () => number | null
  fetchRanks: () => Promise<PlayerRanks>
  now?: () => number
}

export class BotTierRanks {
  private cached: { userId: number; at: number; ranks: PlayerRanks } | null = null
  private pending: Promise<PlayerRanks> | null = null
  private pick: { userId: number | null; tier: BotTier } | null = null

  constructor(private readonly src: BotTierRankSources) {}

  /** ← → in the trainer: later launches this session play this tier. */
  setPlayerPick(tier: BotTier): void {
    this.pick = { userId: this.src.userId(), tier }
  }

  /** The bot tier keys for a launch on `game`, or {} (no rank, signed out, or too slow to answer). */
  async forLaunch(game: string | null | undefined): Promise<{ bot_tier?: BotTier; bot_tier_source?: BotTierSource }> {
    const userId = this.src.userId()
    const pick = this.pick && this.pick.userId === userId ? this.pick.tier : null
    if (pick) return launchBotTier(game, {}, pick) ?? {}
    if (userId === null) return {}
    const ranks = await this.ranks(userId)
    return launchBotTier(game, ranks ?? {}, null) ?? {}
  }

  private async ranks(userId: number): Promise<PlayerRanks | null> {
    const now = this.src.now?.() ?? Date.now()
    if (this.cached && this.cached.userId === userId && now - this.cached.at < BOT_TIER_RANKS_CACHE_MS) return this.cached.ranks
    if (!this.pending) {
      this.pending = this.src.fetchRanks()
        .then((ranks) => {
          this.cached = { userId, at: this.src.now?.() ?? Date.now(), ranks }
          return ranks
        })
        .catch(() => ({}))
        .finally(() => { this.pending = null })
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), BOT_TIER_RANKS_WAIT_MS) })
    try {
      return await Promise.race([this.pending, late])
    } finally {
      clearTimeout(timer)
    }
  }
}
