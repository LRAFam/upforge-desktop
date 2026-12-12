import { watch, type Ref } from 'vue'
import type { StartingGame } from '../../../lib/starting-report'

/** Games already marked as opened this app session, so the full page tells the server once. */
const sentThisSession = new Set<StartingGame>()

/**
 * Tells the server the player opened their full starting report, once per game per app session,
 * and only when a ready report is on screen (the Home card never calls this). Fails silently:
 * an older server or a dropped connection must never show an error or retry in a loop.
 */
export function useStartingReportViewed(game: Ref<StartingGame>, ready: Ref<boolean>): void {
  watch([game, ready], ([g, isReady]) => {
    if (!isReady || sentThisSession.has(g)) return
    sentThisSession.add(g)
    try {
      void window.api?.app?.markStartingReportViewed?.(g)?.catch(() => null)
    } catch { /* bridge missing or threw: nothing to show */ }
  }, { immediate: true })
}

/** Test hook: forget what was sent this session. */
export function resetStartingReportViewedForTest(): void {
  sentThisSession.clear()
}
