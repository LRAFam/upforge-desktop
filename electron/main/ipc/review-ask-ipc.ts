import type { IpcMain } from 'electron'
import type { AuthManager } from '../auth-manager'
import { trackFunnelEvent } from '../funnel-events'

/**
 * Y27 #1548: the rank-up review ask. Reads the website's own eligibility endpoint (the API owns
 * every rule, including the `desktop_ask` server switch) and records that the ask was shown, so
 * the website does not ask the same player again.
 */
export function setupReviewAskHandlers(ipc: IpcMain, auth: AuthManager) {
  ipc.handle('review-ask:check', async () => {
    const token = auth.getToken(), owner = auth.getUser()?.id
    if (!token || !owner) return { ok: false }
    try {
      const res = await auth.getApi().get('/api/reviews/check-eligibility')
      if (auth.getToken() !== token || auth.getUser()?.id !== owner) return { ok: false }
      const d = (res.data ?? {}) as Record<string, unknown>
      const rankUp = d.rank_up as { from?: unknown; to?: unknown; tiers?: unknown } | null | undefined
      const reward = d.reward as { kind?: unknown; days?: unknown } | null | undefined
      return {
        ok: true,
        userId: owner,
        data: {
          eligible: d.eligible === true,
          desktop_ask: d.desktop_ask === true,
          rank_up_prompt_shown: d.rank_up_prompt_shown === true,
          rank_up: rankUp && typeof rankUp.from === 'string' && typeof rankUp.to === 'string'
            ? { from: rankUp.from.slice(0, 40), to: rankUp.to.slice(0, 40), tiers: typeof rankUp.tiers === 'number' ? rankUp.tiers : undefined }
            : null,
          reward: reward && typeof reward.kind === 'string' && typeof reward.days === 'number'
            ? { kind: reward.kind, days: reward.days }
            : null,
        },
      }
    } catch {
      return { ok: false }
    }
  })
  ipc.handle('review-ask:shown', async (_event, props: unknown) => {
    const p = (props ?? {}) as { tiers?: unknown; reward_days?: unknown; again?: unknown }
    await trackFunnelEvent('review_rankup_prompt_shown', {
      tiers: typeof p.tiers === 'number' ? p.tiers : null,
      reward: typeof p.reward_days === 'number' ? p.reward_days : null,
      again: p.again === true,
    })
    return { ok: true }
  })
}
