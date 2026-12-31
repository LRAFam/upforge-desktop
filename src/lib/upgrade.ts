/** Upgrade buttons: direct Stripe checkout for a specific plan/pack, else the logged-in pricing page. */
import { tryOpenUpgradeSheet } from './upgrade-sheet-store'

export type UpgradeIntent =
  | { kind: 'plan'; tier: 'plus' | 'pro' }
  | { kind: 'pack'; consent?: import('./purchase-consent').PurchaseConsentBody }
  | { kind: 'browse'; path?: string }

export function openUpgrade(source: string, intent: UpgradeIntent = { kind: 'browse' }): void {
  // A plain "see plans" click opens the in-app upgrade sheet when the API has it switched on.
  if (intent.kind === 'browse' && !intent.path && tryOpenUpgradeSheet(source)) return
  const fallback = intent.kind === 'browse' && intent.path ? intent.path : '/pricing'
  void window.api.app.startCheckout(intent, source).catch(() => {
    window.open(`https://upforge.gg${fallback}`, '_blank')
  })
}
