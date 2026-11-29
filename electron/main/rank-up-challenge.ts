/**
 * Rank Up Challenge v2, main process (contract: upforge-api docs/rank-up-challenge-v2.md).
 *
 * - `state()`: GET /api/rank-up-challenge/v2, plus this week's drill plan while a challenge is active.
 * - Cold benchmark: Practice arms it just before launching the benchmark drill. The first run of that
 *   drill that the upload queue saves is posted to POST /v2/benchmarks/{kind} with its training session
 *   id, so it is recorded even if the player leaves Practice. Armed for one run and one UTC day only.
 * - Check-in reminder: one quiet OS notification per check-in when it opens (setting on, signed in,
 *   never during a match: showAppNotification drops it while recording).
 */
import fs from 'node:fs'
import {
  benchmarkOutcome, checkinReminder, dueBenchmark, isBenchmarkKind, parseRankUpChallenge, parseRankUpSchedule,
  utcDayKey, type BenchmarkKind, type BenchmarkOutcome, type RankUpState,
} from '../../src/lib/rank-up-challenge'
import type { TrainerSyncOutcome } from '../../src/lib/trainer-sync'

const BASE = '/api/rank-up-challenge/v2'

export interface RankUpDeps {
  isSignedIn(): boolean
  /** Signed-in account id (benchmark and reminder state belong to one account). */
  accountId(): number | null
  get(path: string): Promise<unknown>
  post(path: string, body: unknown): Promise<unknown>
  /** Settings › Trainer "Rank Up Challenge reminders" (default on). */
  remindersEnabled(): boolean
  notify(title: string, body: string, onClick: () => void): void
  openPractice(): void
  /** Benchmark recorded (or refused): sent to every window. */
  sendBenchmarkOutcome(outcome: BenchmarkOutcome): void
  /** Shown check-in reminder keys, kept across restarts. */
  readShown(): string[]
  writeShown(keys: string[]): void
  now?: () => Date
  log?: (msg: string) => void
}

interface ArmedBenchmark {
  kind: BenchmarkKind
  scenario: string
  account: number
  day: string
}

const errorText = (err: unknown): string | null => {
  const data = (err as { response?: { data?: { error?: unknown } } })?.response?.data
  return typeof data?.error === 'string' ? data.error : null
}

export class RankUpChallengeDesktop {
  private armed: ArmedBenchmark | null = null
  private last: RankUpState | null = null
  private lastAccount: number | null = null

  constructor(private deps: RankUpDeps) {}

  private now(): Date { return this.deps.now?.() ?? new Date() }

  /** The challenge and this week's plan; null when signed out or the API could not be reached. */
  async state(): Promise<RankUpState | null> {
    if (!this.deps.isSignedIn()) return null
    const account = this.deps.accountId()
    try {
      const challenge = parseRankUpChallenge(await this.deps.get(BASE))
      let schedule = null
      if (challenge?.status === 'active') {
        schedule = await this.deps.get(`${BASE}/schedule`).then(parseRankUpSchedule).catch(() => null)
      }
      if (account !== this.deps.accountId()) return null
      this.last = { challenge, schedule }
      this.lastAccount = account
      return this.last
    } catch (err) {
      this.deps.log?.(`[RankUp] state failed: ${(err as Error)?.message ?? err}`)
      return null
    }
  }

  /** The last state read for this account (no network), or null. */
  cached(): RankUpState | null {
    return this.lastAccount !== null && this.lastAccount === this.deps.accountId() ? this.last : null
  }

  /** A cold benchmark can be done today: the warm-up offer stays quiet so it does not spoil it. */
  benchmarkDueToday(): boolean {
    const s = this.cached()
    return !!s && !!dueBenchmark(s)
  }

  /** Practice is about to launch the benchmark drill: record the next saved run of it. */
  arm(kind: unknown, scenario: unknown): boolean {
    const account = this.deps.accountId()
    const day = utcDayKey(this.now())
    if (!isBenchmarkKind(kind) || typeof scenario !== 'string' || !scenario || account === null || !day) return false
    this.armed = { kind, scenario, account, day }
    return true
  }

  disarm(): void { this.armed = null }

  isArmed(): boolean { return this.armed !== null }

  /** The upload queue saved (or gave up on) a run. Posts the benchmark for the first saved run of the armed drill. */
  async onRunSynced(outcome: TrainerSyncOutcome): Promise<void> {
    const a = this.armed
    if (!a) return
    if (a.account !== this.deps.accountId() || a.day !== utcDayKey(this.now())) { this.armed = null; return }
    const scenario = outcome.key.split('|')[0]
    if (scenario !== a.scenario) return
    if (outcome.state === 'pending') return // the queue retries; the first saved one counts
    this.armed = null
    if (outcome.state !== 'saved' || typeof outcome.sessionId !== 'number') {
      this.deps.sendBenchmarkOutcome(benchmarkOutcome(a.kind, null, 'That run didn’t upload, so it couldn’t be recorded. Try again on another day as your first run.'))
      return
    }
    try {
      const reply = await this.deps.post(`${BASE}/benchmarks/${a.kind}`, { training_session_id: outcome.sessionId })
      this.deps.sendBenchmarkOutcome(benchmarkOutcome(a.kind, reply))
    } catch (err) {
      this.deps.sendBenchmarkOutcome(benchmarkOutcome(a.kind, null, errorText(err)))
    }
    void this.state()
  }

  /**
   * Read the state (kept for the warm-up check) and show the check-in reminder once, if one has opened
   * and reminders are on.
   */
  async remind(): Promise<void> {
    if (!this.deps.isSignedIn()) return
    const state = await this.state()
    if (!state || !this.deps.remindersEnabled()) return
    const shown = new Set(this.deps.readShown())
    const r = checkinReminder(state.challenge, shown)
    if (!r) return
    shown.add(r.key)
    this.deps.writeShown([...shown].slice(-50))
    this.deps.notify(r.title, r.body, () => this.deps.openPractice())
  }
}

/** Shown reminder keys in a small JSON file (a list of strings). */
export function fileShownStore(file: string): { read(): string[]; write(keys: string[]): void } {
  return {
    read() {
      try {
        const v: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
        return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : []
      } catch {
        return []
      }
    },
    write(keys) {
      try { fs.writeFileSync(file, JSON.stringify(keys)) } catch { /* a reminder may show again; harmless */ }
    },
  }
}
