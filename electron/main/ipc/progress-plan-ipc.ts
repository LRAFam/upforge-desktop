/**
 * Progress v3: the 10-week roadmap's current week (GET /api/goals/current) and the
 * category skill profile (GET /api/skill-profile, Plus). Read-only; trimmed to what the screen shows.
 */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { AuthManager } from '../auth-manager'
import { isTrustedRendererUrl } from '../renderer-trust'

type Api = {
  get: (url: string) => Promise<{ data?: unknown }>
  post?: (url: string, body?: unknown) => Promise<{ data?: unknown }>
}
type Refusal = { ok: false; error: string }

export interface WeeklyPlan {
  /** 1-based week of the active roadmap. */
  week: number
  totalWeeks: number
  focusTopic: string | null
  whyItMatters: string | null
  goals: Array<{ text: string; done: boolean }>
}
/** `plan: null` = no active roadmap (no add-on, or finished). */
export type WeeklyPlanResult = { ok: true; plan: WeeklyPlan | null } | Refusal

export interface SkillProfileSummary {
  /** Coached matches the scores come from (newest first on the API, at most 20). */
  matches: number
  categories: Array<{ key: string; latest: number | null; average: number; samples: number }>
}
/** `locked: true` = the plan doesn't include the skill profile (API 403). */
export type SkillProfileResult = { ok: true; locked: boolean; profile: SkillProfileSummary | null } | Refusal

/**
 * UXQ1225-D03: the 10-week plan the player's plan already includes (never an upsell).
 * `null` = a roadmap is running, or nothing is included (used up / Free with no purchase).
 */
export interface RoadmapOffer {
  /** What pays for it: the Pro quarterly plan, the Plus yearly plan, or a bought plan not built yet. */
  source: 'pro' | 'plus' | 'purchase'
  /** The API can build it now (enough Valorant data). */
  canGenerate: boolean
  /** Answers can be taken from the player's matches (one tap, no form). */
  quickReady: boolean
  /** Synced Valorant matches the answers come from (capped at the 50 the API reads). */
  matchCount: number
  /** The one step left when it can't be built yet. */
  missing: 'riot' | 'matches' | null
  /** Matches still needed when `missing` is 'matches'. */
  matchesNeeded: number
}
export type RoadmapOfferResult = { ok: true; offer: RoadmapOffer | null } | Refusal
export type RoadmapBuildResult = { ok: true; jobId: string } | { ok: false; error: string; needsAnswers?: boolean }
export type RoadmapBuildStatus = { ok: true; status: 'queued' | 'processing' | 'completed' | 'failed' } | Refusal

const ROADMAP_WEEKS = 10
const QUICK_MATCHES_READ = 50
const MIN_MATCHES = 10
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
/** Category scores are 0–10; a stray 0–100 value is brought back to 0–10, never scaled up. */
const score10 = (v: number): number => Math.min(10, Math.max(0, v > 10 ? v / 10 : v))

export function parseWeeklyPlan(body: unknown): WeeklyPlan | null {
  const b = rec(body)
  const week = num(b.current_week)
  if (week == null || week < 1) return null
  const info = rec(b.week_info)
  const goals = (Array.isArray(b.goals) ? b.goals : [])
    .map(g => ({ text: str(rec(g).text), done: rec(g).completed === true }))
    .filter((g): g is { text: string; done: boolean } => g.text != null)
  return {
    week: Math.round(week),
    totalWeeks: ROADMAP_WEEKS,
    focusTopic: str(info.focus_topic),
    whyItMatters: str(info.why_it_matters),
    goals,
  }
}

/** Spelling variants the AI has used for one category ("Game Sense", "gameSense", "game-sense"). */
const CATEGORY_ALIASES: Record<string, string> = {
  gamesense: 'game_sense',
  crosshair: 'crosshair_placement',
  utility: 'utility_usage',
  util_usage: 'utility_usage',
  decisions: 'decision_making',
}

/** One fixed key per category, so the same category never shows twice under one name. */
export function canonicalCategoryKey(raw: string): string {
  const k = raw.trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return CATEGORY_ALIASES[k] ?? CATEGORY_ALIASES[k.replace(/_/g, '')] ?? k
}

export function parseSkillProfile(body: unknown): SkillProfileSummary | null {
  const history = Array.isArray(rec(body).category_history) ? rec(body).category_history as unknown[] : []
  const sums = new Map<string, { total: number; n: number; latest: number | null }>()
  history.forEach((entry, i) => {
    // Variants of one category inside the same match count as one score for that match.
    const perMatch = new Map<string, number[]>()
    for (const [raw, value] of Object.entries(rec(rec(entry).categories))) {
      const v = num(value)
      if (v == null) continue
      const key = canonicalCategoryKey(raw)
      if (!key) continue
      perMatch.set(key, [...(perMatch.get(key) ?? []), score10(v)])
    }
    for (const [key, vals] of perMatch) {
      const v = vals.reduce((a, b) => a + b, 0) / vals.length
      const s = sums.get(key) ?? { total: 0, n: 0, latest: null }
      s.total += v
      s.n += 1
      if (i === 0) s.latest = Math.round(v * 10) / 10
      sums.set(key, s)
    }
  })
  const matches = history.filter(e => Object.keys(rec(rec(e).categories)).length > 0).length
  if (!matches) return null
  const categories = [...sums.entries()]
    .map(([key, s]) => ({ key, latest: s.latest, average: Math.round((s.total / s.n) * 10) / 10, samples: s.n }))
    .sort((a, b) => b.samples - a.samples || a.average - b.average)
  return { matches, categories }
}

export function parseRoadmapOffer(body: unknown): RoadmapOffer | null {
  const b = rec(body)
  if (b.has_roadmap !== false) return null
  const access = rec(b.access)
  const readiness = rec(b.readiness)
  const pro = (num(access.pro_included_remaining) ?? 0) > 0
  const plus = (num(access.plus_included_remaining) ?? 0) > 0
  const source: RoadmapOffer['source'] | null = b.has_pending_purchase === true ? 'purchase' : pro ? 'pro' : plus ? 'plus' : null
  if (!source) return null
  const canGenerate = readiness.can_generate === true
  const matches = Math.max(0, Math.round(num(readiness.match_count) ?? 0))
  const missing: RoadmapOffer['missing'] = canGenerate ? null : readiness.riot_linked === true ? 'matches' : 'riot'
  return {
    source,
    canGenerate,
    quickReady: canGenerate && b.quick_answers != null && typeof b.quick_answers === 'object',
    matchCount: Math.min(matches, QUICK_MATCHES_READ),
    missing,
    matchesNeeded: missing === 'matches' ? Math.max(1, MIN_MATCHES - matches) : 0,
  }
}

export async function fetchRoadmapOffer(api: Api): Promise<RoadmapOfferResult> {
  try {
    const res = await api.get('/api/roadmap/current')
    return { ok: true, offer: parseRoadmapOffer(res.data) }
  } catch {
    return { ok: false, error: 'Could not load your plan.' }
  }
}

/** One-tap build: the API picks the answers from the player's matches and queues the job. */
export async function startRoadmapBuild(api: Api): Promise<RoadmapBuildResult> {
  if (!api.post) return { ok: false, error: 'Could not start your plan.' }
  try {
    const res = await api.post('/api/roadmap/generate', { quick: true })
    const jobId = str(rec(res.data).job_id)
    return jobId ? { ok: true, jobId } : { ok: false, error: 'Could not start your plan.' }
  } catch (e) {
    const r = (e as { response?: { status?: number; data?: unknown } })?.response
    const data = rec(r?.data)
    // Already building (double tap, or started earlier): follow that job.
    const running = str(data.job_id)
    if (r?.status === 409 && running) return { ok: true, jobId: running }
    if (r?.status === 422 && data.needs_answers === true) return { ok: false, error: 'needs_answers', needsAnswers: true }
    return { ok: false, error: str(data.message) ?? 'Could not start your plan.' }
  }
}

export async function fetchRoadmapBuildStatus(api: Api, jobId: unknown): Promise<RoadmapBuildStatus> {
  if (typeof jobId !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(jobId)) return { ok: false, error: 'Bad job' }
  try {
    const res = await api.get(`/api/roadmap/generate/status/${jobId}`)
    const status = rec(res.data).status
    return status === 'completed' || status === 'failed' || status === 'processing'
      ? { ok: true, status }
      : { ok: true, status: 'queued' }
  } catch {
    return { ok: false, error: 'Could not check your plan.' }
  }
}

export async function fetchWeeklyPlan(api: Api): Promise<WeeklyPlanResult> {
  try {
    const res = await api.get('/api/goals/current')
    return { ok: true, plan: parseWeeklyPlan(res.data) }
  } catch {
    return { ok: false, error: 'Could not load your roadmap.' }
  }
}

export async function fetchSkillProfile(api: Api): Promise<SkillProfileResult> {
  try {
    const res = await api.get('/api/skill-profile')
    return { ok: true, locked: false, profile: parseSkillProfile(res.data) }
  } catch (e) {
    if ((e as { response?: { status?: number } })?.response?.status === 403) return { ok: true, locked: true, profile: null }
    return { ok: false, error: 'Could not load your skill profile.' }
  }
}

export function setupProgressPlanHandlers(ipcMain: IpcMain, auth: AuthManager): void {
  const refusal = (event: IpcMainInvokeEvent): Refusal | null => {
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    if (!auth.isAuthenticated()) return { ok: false, error: 'Not signed in' }
    return null
  }
  ipcMain.handle('progress:weekly-plan', event => refusal(event) ?? fetchWeeklyPlan(auth.getApi()))
  ipcMain.handle('progress:skill-profile', event => refusal(event) ?? fetchSkillProfile(auth.getApi()))
  ipcMain.handle('progress:roadmap-offer', event => refusal(event) ?? fetchRoadmapOffer(auth.getApi()))
  ipcMain.handle('progress:roadmap-build', event => refusal(event) ?? startRoadmapBuild(auth.getApi()))
  ipcMain.handle('progress:roadmap-build-status', (event, jobId: unknown) => refusal(event) ?? fetchRoadmapBuildStatus(auth.getApi(), jobId))
}
