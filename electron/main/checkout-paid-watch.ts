/**
 * After a plan checkout opens in the browser, check the player's plan every few seconds so the app
 * can bring itself back the moment the payment lands (instead of waiting for the player to find it).
 *
 * Caps: one check every 5 s, for at most 15 minutes, one check in flight at a time. Stops on paid,
 * sign-out / account switch (checkPaid answers null), stop() or app quit.
 */

export const CHECKOUT_PAID_POLL_MS = 5_000
export const CHECKOUT_PAID_MAX_MS = 15 * 60 * 1000

export interface CheckoutPaidWatch {
  /** Start (or restart) watching. */
  start(): void
  /** Check now (e.g. the web page sent upforge://checkout/complete). No-op when not watching. */
  checkNow(): void
  stop(): void
  isWatching(): boolean
}

export interface CheckoutPaidWatchOptions {
  /** true = paid, false = not yet, null = stop (signed out or another account). Throwing = try again next tick. */
  checkPaid: () => Promise<boolean | null>
  onPaid: () => void
  pollMs?: number
  maxMs?: number
  now?: () => number
}

export function createCheckoutPaidWatch(opts: CheckoutPaidWatchOptions): CheckoutPaidWatch {
  const pollMs = opts.pollMs ?? CHECKOUT_PAID_POLL_MS
  const maxMs = opts.maxMs ?? CHECKOUT_PAID_MAX_MS
  const now = opts.now ?? Date.now
  let startedAt: number | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let inFlight = false
  let run = 0

  const clear = () => { if (timer) clearTimeout(timer); timer = null }
  const stop = () => { clear(); startedAt = null; run++ }
  const expired = () => startedAt === null || now() - startedAt > maxMs

  const schedule = () => {
    clear()
    if (expired()) { stop(); return }
    timer = setTimeout(() => { timer = null; void tick() }, pollMs)
    ;(timer as { unref?: () => void }).unref?.()
  }

  async function tick(): Promise<void> {
    if (expired()) { stop(); return }
    if (inFlight) return
    inFlight = true
    const myRun = run
    let paid: boolean | null = false
    try {
      paid = await opts.checkPaid()
    } catch {
      paid = false // offline or a server hiccup: try again on the next tick
    } finally {
      inFlight = false
    }
    if (myRun !== run) return // stopped or restarted while waiting
    if (paid === null) { stop(); return }
    if (paid) { stop(); opts.onPaid(); return }
    schedule()
  }

  return {
    start() { stop(); startedAt = now(); schedule() },
    checkNow() { if (startedAt !== null) { clear(); void tick() } },
    stop,
    isWatching: () => startedAt !== null && !expired(),
  }
}

/** Paid when the plan moved off the tier the player had when checkout opened (e.g. free → premium). */
export function planBecamePaid(startTier: string | null | undefined, tier: string | null | undefined): boolean {
  const before = startTier || 'free'
  return !!tier && tier !== 'free' && tier !== before
}

/** Player-facing plan name for the confirmation line. */
export function planName(tier: string | null | undefined): string {
  return tier === 'pro' ? 'Pro' : 'Plus'
}
