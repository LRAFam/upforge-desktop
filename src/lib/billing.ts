/** Stripe statuses where the user should update their payment method. */
export function isPaymentPastDue(status: string | null | undefined): boolean {
  return status === 'past_due'
}

export async function openBillingPortal(): Promise<{ ok: boolean; error?: string }> {
  return window.api.billing.openPortal()
}

/**
 * "Manage billing" from Settings: the web Plan page (signed in through the app's web shell). Its
 * Manage billing asks why first and shows the save offers (pause, a cheaper plan) before Stripe,
 * the same as the website. Fixing a failed payment still goes straight to Stripe (openBillingPortal).
 */
export const MANAGE_PLAN_PATH = '/profile?tab=plan'

export async function openManagePlan(): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await window.api.app.openWebShell(MANAGE_PLAN_PATH)
    return res?.ok ? { ok: true } : { ok: false, error: res?.error || 'Could not open your plan page.' }
  } catch {
    return { ok: false, error: 'Could not open your plan page.' }
  }
}
