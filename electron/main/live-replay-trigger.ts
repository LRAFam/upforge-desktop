/**
 * Live replay-buffer saves for clips-only sessions (no full-match VOD).
 *
 * Game events UpForge already reads trigger `SaveReplayBuffer`:
 *   - CS2: your kills from Game State Integration (match_stats.kills going up).
 *   - Valorant: round end (live score change). Valorant has no live kill feed.
 *   - Any game: the clip hotkey (F9) saves straight away.
 *
 * Kills close together are grouped into one save so a multi-kill is one clip,
 * and each save waits a few seconds so the clip includes what happened after.
 */
import log from 'electron-log'
import type { ReplayClipSavedMeta } from './obs-recorder'

export interface LiveReplayTriggerDeps {
  /** True while a clips-only session's replay buffer is running. */
  isArmed: () => boolean
  /**
   * Automatic saves on game events (kills, round ends). Setting `liveAutoClips`, off by default:
   * then only the clip hotkey saves. Omitted = on (tests / callers that always want them).
   */
  autoSavesEnabled?: () => boolean
  /** Ask OBS to save the replay buffer; resolves with the saved file or null. */
  save: (meta: ReplayClipSavedMeta) => Promise<string | null>
  /** Epoch ms when the current capture started, or null. */
  getRecordingStartTime: () => number | null
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (t: ReturnType<typeof setTimeout>) => void
}

/** Wait after the last kill before saving, so the clip has a short tail. */
export const KILL_SAVE_DELAY_MS = 3_000
/** Never hold a kill group longer than this, or the first kill falls out of a 30 s buffer. */
export const KILL_GROUP_MAX_MS = 10_000
/** Wait after round end before saving (the kill or plant that ended it, plus a beat). */
export const ROUND_END_SAVE_DELAY_MS = 2_000

interface PendingKills {
  game: string
  count: number
  round: number | null
  firstAt: number
  timer: ReturnType<typeof setTimeout>
}

export class LiveReplayTrigger {
  private deps: LiveReplayTriggerDeps | null = null
  private pending: PendingKills | null = null
  private roundTimer: ReturnType<typeof setTimeout> | null = null
  private lastRoundSaved: number | null = null
  /** Capture start the round/kill state belongs to; a new capture clears it. */
  private session: number | null = null
  private queue: Promise<unknown> = Promise.resolve()

  configure(deps: LiveReplayTriggerDeps): void {
    this.deps = deps
  }

  isArmed(): boolean {
    return this.deps?.isArmed() === true
  }

  /** A kill by the local player. Grouped with kills in the next few seconds. */
  kill(game: string, round: number | null = null): void {
    const deps = this.deps
    if (!deps?.isArmed() || !this.autoSaves()) return
    this.syncSession()
    const now = this.now()
    const p = this.pending
    if (p && p.game === game) {
      this.clear(p.timer)
      p.count++
      if (round != null) p.round = round
      const wait = Math.max(0, Math.min(KILL_SAVE_DELAY_MS, p.firstAt + KILL_GROUP_MAX_MS - now))
      p.timer = this.timer(() => this.flushKills(), wait)
      return
    }
    if (p) this.flushKills()
    this.pending = {
      game,
      count: 1,
      round,
      firstAt: now,
      timer: this.timer(() => this.flushKills(), KILL_SAVE_DELAY_MS),
    }
  }

  /**
   * A round just ended (0-indexed round that finished). Only used for games with no live kill
   * feed (Valorant), so the clip is labelled as the round, never as a kill.
   */
  roundEnd(game: string, roundIndex: number): void {
    if (!this.deps?.isArmed() || !this.autoSaves()) return
    this.syncSession()
    if (this.lastRoundSaved === roundIndex) return
    this.lastRoundSaved = roundIndex
    if (this.roundTimer) this.clear(this.roundTimer)
    this.roundTimer = this.timer(() => {
      this.roundTimer = null
      void this.enqueue({
        trigger: 'manual',
        title: `Round ${roundIndex + 1}`,
        round: roundIndex,
        momentOffsetMs: this.offsetNow(),
      }, `${game} round ${roundIndex + 1} end`)
    }, ROUND_END_SAVE_DELAY_MS)
  }

  /**
   * Clip hotkey: save now. A pending kill group is folded in (this save already covers it).
   * Resolves with the saved path, or null when nothing was saved.
   */
  hotkey(): Promise<string | null> {
    if (!this.deps?.isArmed()) return Promise.resolve(null)
    const folded = this.pending
    if (folded) {
      this.clear(folded.timer)
      this.pending = null
    }
    return this.enqueue({
      trigger: 'hotkey',
      momentOffsetMs: this.offsetNow(),
      ...(folded ? { killCount: folded.count, round: folded.round } : {}),
    }, 'hotkey')
  }

  /** Drop pending saves (capture stopped / new match). */
  reset(): void {
    if (this.pending) this.clear(this.pending.timer)
    this.pending = null
    if (this.roundTimer) this.clear(this.roundTimer)
    this.roundTimer = null
    this.lastRoundSaved = null
  }

  private autoSaves(): boolean {
    const enabled = this.deps?.autoSavesEnabled
    return enabled ? enabled() === true : true
  }

  private syncSession(): void {
    const start = this.deps?.getRecordingStartTime() ?? null
    if (start === this.session) return
    this.reset()
    this.session = start
  }

  private flushKills(): void {
    const p = this.pending
    if (!p) return
    this.pending = null
    this.clear(p.timer)
    const trigger = p.count >= 5 ? 'ace' : p.count >= 2 ? 'multikill' : 'kill'
    void this.enqueue({
      trigger,
      killCount: p.count,
      round: p.round,
      momentOffsetMs: this.offsetAt(p.firstAt),
    }, `${p.game} ${p.count} kill(s)`)
  }

  /** One SaveReplayBuffer at a time; OBS only reports one pending save path. */
  private enqueue(meta: ReplayClipSavedMeta, label: string): Promise<string | null> {
    const run = async (): Promise<string | null> => {
      const deps = this.deps
      if (!deps?.isArmed()) return null
      log.info(`[LiveReplay] Saving replay buffer (${label})`)
      try {
        return await deps.save(meta)
      } catch (err) {
        log.warn('[LiveReplay] Replay save failed:', err)
        return null
      }
    }
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => null)
    return next
  }

  private offsetAt(at: number): number | undefined {
    const start = this.deps?.getRecordingStartTime()
    return start != null ? Math.max(0, at - start) : undefined
  }

  private offsetNow(): number | undefined {
    return this.offsetAt(this.now())
  }

  private now(): number {
    return this.deps?.now?.() ?? Date.now()
  }

  private timer(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
    return (this.deps?.setTimer ?? setTimeout)(fn, ms)
  }

  private clear(t: ReturnType<typeof setTimeout>): void {
    (this.deps?.clearTimer ?? clearTimeout)(t)
  }
}

/** Process-wide instance: wired in index.ts, used by the hotkey handler and live game feeds. */
export const liveReplayTrigger = new LiveReplayTrigger()
