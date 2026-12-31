/**
 * Renderer state for the in-app upgrade sheet. The main window mounts the sheet (`hosted`) and keeps the
 * API's answer fresh in the background; an Upgrade click opens the sheet only when that answer is already
 * here and says on. Otherwise the caller opens the pricing page as before: a click never waits on the API.
 */
import { reactive } from 'vue'
import type { UpgradeSheetContext } from './upgrade-sheet'

export const REFRESH_AFTER_MS = 5 * 60 * 1000

export const upgradeSheet = reactive({
  hosted: false,
  open: false,
  source: '',
  ctx: null as UpgradeSheetContext | null,
  loadedAt: 0,
})

let inFlight: Promise<void> | null = null

/** Fetch the switch + the player's numbers. A failed read clears them (old behaviour until it works). */
export function refreshUpgradeContext(force = false, now = Date.now()): Promise<void> {
  if (!force && upgradeSheet.ctx && now - upgradeSheet.loadedAt < REFRESH_AFTER_MS) return Promise.resolve()
  if (inFlight) return inFlight
  const api = typeof window !== 'undefined' ? window.api?.upgradeSheet : undefined
  if (!api) return Promise.resolve()
  inFlight = api.context()
    .then((res) => {
      upgradeSheet.ctx = res?.ok && res.data ? res.data : null
      upgradeSheet.loadedAt = Date.now()
    })
    .catch(() => { upgradeSheet.ctx = null })
    .finally(() => { inFlight = null })
  return inFlight
}

/** Open the sheet for this Upgrade click if it is switched on for this (free) player. */
export function tryOpenUpgradeSheet(source: string): boolean {
  const ctx = upgradeSheet.ctx
  if (!upgradeSheet.hosted || !ctx?.enabled || ctx.paid || ctx.plans.length < 2) return false
  upgradeSheet.source = source.slice(0, 40)
  upgradeSheet.open = true
  void window.api.upgradeSheet.viewed(upgradeSheet.source).catch(() => {})
  // Quietly bring the numbers up to date while the sheet is open.
  void refreshUpgradeContext(true)
  return true
}

export function closeUpgradeSheet(): void {
  upgradeSheet.open = false
}

/** Test hook. */
export function resetUpgradeSheetForTests(): void {
  Object.assign(upgradeSheet, { hosted: false, open: false, source: '', ctx: null, loadedAt: 0 })
  inFlight = null
}
