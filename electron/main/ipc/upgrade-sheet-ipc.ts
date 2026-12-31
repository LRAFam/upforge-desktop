import type { IpcMain } from 'electron'
import type { AuthManager } from '../auth-manager'
import { trackFunnelEvent, trackUpgradeClicked } from '../funnel-events'
import { parseUpgradeContext } from '../../../src/lib/upgrade-sheet'

/**
 * In-app upgrade sheet. The API owns the switch and every number on the sheet
 * (GET /api/upgrade/context); while the switch is off the answer is `enabled: false` and Upgrade
 * buttons keep opening the pricing page.
 */
export function setupUpgradeSheetHandlers(ipc: IpcMain, auth: AuthManager) {
  ipc.handle('upgrade-sheet:context', async () => {
    const token = auth.getToken(), owner = auth.getUser()?.id
    if (!token || !owner) return { ok: false }
    try {
      const res = await auth.getApi().get('/api/upgrade/context')
      // Signed out or switched accounts while waiting: never show one player's numbers to another.
      if (auth.getToken() !== token || auth.getUser()?.id !== owner) return { ok: false }
      return { ok: true, userId: owner, data: parseUpgradeContext(res.data) }
    } catch {
      return { ok: false }
    }
  })

  // The Upgrade click still counts as upgrade_clicked (same source), so the funnel stays comparable.
  ipc.handle('upgrade-sheet:viewed', async (_event, source: unknown) => {
    const safeSource = typeof source === 'string' ? source.slice(0, 40) : 'unknown'
    trackUpgradeClicked(safeSource)
    await trackFunnelEvent('upgrade_sheet_viewed', { source: safeSource })
    return { ok: true }
  })
}
