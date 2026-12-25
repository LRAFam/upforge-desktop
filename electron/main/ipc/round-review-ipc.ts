import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { AuthManager } from '../auth-manager'
import { isTrustedRendererUrl } from '../renderer-trust'
import { getRoundReview, getRoundReviewAllowance, listRoundReviews, requestRoundReview } from '../round-review'
import { RoundReviewWatcher, type WatchedRoundReview } from '../round-review-watch'

/** `onReady`: a followed review finished (UXQ1225-B06) — show the "Round N review ready" toast. */
export function setupRoundReviewHandlers(
  ipcMain: IpcMain,
  auth: AuthManager,
  ready?: { onReady: (w: WatchedRoundReview) => void },
): RoundReviewWatcher {
  // Only the app's own windows may read or spend round reviews, and only when signed in.
  const refusal = (event: IpcMainInvokeEvent): { ok: false; error: string } | null => {
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    if (!auth.isAuthenticated()) return { ok: false, error: 'Not signed in' }
    return null
  }
  ipcMain.handle('round-review:allowance', (event) => refusal(event) ?? getRoundReviewAllowance(auth.getApi()))
  ipcMain.handle('round-review:list', (event, jobId: unknown) => refusal(event) ?? listRoundReviews(auth.getApi(), jobId))
  ipcMain.handle('round-review:get', (event, jobId: unknown, round: unknown) => refusal(event) ?? getRoundReview(auth.getApi(), jobId, round))
  ipcMain.handle('round-review:request', (event, jobId: unknown, round: unknown) => refusal(event) ?? requestRoundReview(auth.getApi(), jobId, round))

  // Follow a pending review from main so its toast arrives even after the match page is closed.
  const watcher = new RoundReviewWatcher({
    get: async (jobId, round) => {
      const res = await getRoundReview(auth.getApi(), jobId, round)
      return res.ok ? res.review : null
    },
    onReady: (w) => ready?.onReady(w),
    canContinue: () => auth.isAuthenticated(),
    owner: () => auth.getUser()?.id ?? null,
  })
  ipcMain.handle('round-review:watch', (event, jobId: unknown, round: unknown, open: unknown) =>
    refusal(event) ?? { ok: watcher.watch(jobId, round, open) })
  ipcMain.handle('round-review:seen', (event, jobId: unknown, round: unknown) => {
    const refused = refusal(event)
    if (refused) return refused
    watcher.seen(jobId, round)
    return { ok: true }
  })
  return watcher
}
