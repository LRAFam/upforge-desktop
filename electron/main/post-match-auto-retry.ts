/**
 * Automatic retry of failed match uploads (UXQ1225-B01).
 * Only connection-type failures retry by themselves: at most 3 times, at least 5 min / 30 min / 2 h apart.
 * Quota, sign-in, integrity, cancelled and file problems never retry by themselves.
 */

import { getActivationError } from './activation-error-codes'
import { isLikelyNetworkFailure } from './network-diagnostics'

export const AUTO_RETRY_DELAYS_MS = [5 * 60_000, 30 * 60_000, 2 * 60 * 60_000] as const
export const MAX_AUTO_RETRIES = AUTO_RETRY_DELAYS_MS.length
/** While the PC is offline at the due time, look again this often (does not use up a try). */
export const OFFLINE_RECHECK_MS = 60_000

/** Upload codes that are retryable but need the player (or must never repeat on their own). */
const NEVER_AUTO_RETRY = new Set([
  'upload_aborted_by_user',
  'upload_authentication_expired',
  'upload_integrity_failed',
  'quota_required',
])

/** True when a failure with this activation code (and raw message) should retry by itself. */
export function isAutoRetryableFailure(code: string | null | undefined, rawMessage: string): boolean {
  if (code && NEVER_AUTO_RETRY.has(code)) return false
  if (code && code !== 'unknown') {
    const def = getActivationError(code)
    return def.retryable && def.category === 'upload'
  }
  // Unclassified errors only when they clearly look like a dropped connection.
  return isLikelyNetworkFailure(rawMessage)
}

/** When the next automatic retry may run, or null when the 3 tries are used up. */
export function nextAutoRetryAt(autoRetriesSoFar: number, now: number): number | null {
  if (autoRetriesSoFar < 0 || autoRetriesSoFar >= MAX_AUTO_RETRIES) return null
  return now + AUTO_RETRY_DELAYS_MS[autoRetriesSoFar]!
}
