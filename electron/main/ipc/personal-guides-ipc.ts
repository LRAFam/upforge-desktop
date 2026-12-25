/**
 * UXQ1225-D05: personal guides from the app (Plus 4 / Pro 10 a month, API `guides_per_month`).
 * The API counts the allowance and writes the guide in a queued job; this only asks, starts and checks.
 */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { AuthManager } from '../auth-manager'
import { isTrustedRendererUrl } from '../renderer-trust'

type Api = {
  get: (url: string) => Promise<{ data?: unknown }>
  post: (url: string, body?: unknown) => Promise<{ data?: unknown }>
}
type Refusal = { ok: false; error: string }

/** limit/remaining null = no monthly cap (admins). */
export interface GuideUsage { used: number; limit: number | null; remaining: number | null }
export type GuideUsageResult = { ok: true; usage: GuideUsage } | Refusal
export type GuideType = 'mechanics' | 'game_sense'
export type MakeGuideResult =
  | { ok: true; guideId: number; usage: GuideUsage | null }
  | { ok: false; error: string; limited?: boolean }
export type GuideStatusResult = { ok: true; status: 'processing' | 'completed' | 'failed' } | Refusal

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : null)
const status = (e: unknown): number | undefined => (e as { response?: { status?: number } })?.response?.status

export function parseGuideUsage(v: unknown): GuideUsage | null {
  const u = rec(v)
  const used = int(u.used)
  if (used == null) return null
  return { used, limit: int(u.limit), remaining: int(u.remaining) }
}

export async function fetchGuideUsage(api: Api): Promise<GuideUsageResult> {
  try {
    const res = await api.get('/api/guides/usage')
    const usage = parseGuideUsage(rec(res.data).usage)
    return usage ? { ok: true, usage } : { ok: false, error: 'Could not load your guides.' }
  } catch {
    return { ok: false, error: 'Could not load your guides.' }
  }
}

export async function makeGuide(api: Api, input: unknown): Promise<MakeGuideResult> {
  const i = rec(input)
  const focusArea = typeof i.focusArea === 'string' ? i.focusArea.trim().slice(0, 255) : ''
  const guideType: GuideType = i.guideType === 'mechanics' ? 'mechanics' : 'game_sense'
  if (!focusArea) return { ok: false, error: 'Nothing to make a guide on.' }
  try {
    const res = await api.post('/api/guides/generate', { guide_type: guideType, focus_area: focusArea })
    const body = rec(res.data)
    const guideId = int(rec(body.guide).id)
    if (!guideId) return { ok: false, error: "Couldn't start your guide. Try again." }
    return { ok: true, guideId, usage: parseGuideUsage(body.usage) }
  } catch (e) {
    const data = rec((e as { response?: { data?: unknown } })?.response?.data)
    if (status(e) === 402) return { ok: false, limited: true, error: typeof data.message === 'string' ? data.message : "You've used this month's guides." }
    if (status(e) === 403) return { ok: false, error: 'Personal guides come with Plus and Pro.' }
    return { ok: false, error: "Couldn't start your guide. Try again." }
  }
}

export async function fetchGuideStatus(api: Api, id: unknown): Promise<GuideStatusResult> {
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) return { ok: false, error: 'Bad guide' }
  try {
    const res = await api.get(`/api/guides/${id}`)
    const s = rec(rec(res.data).guide).status
    return { ok: true, status: s === 'completed' || s === 'failed' ? s : 'processing' }
  } catch {
    return { ok: false, error: 'Could not check your guide.' }
  }
}

export function setupPersonalGuideHandlers(ipcMain: IpcMain, auth: AuthManager): void {
  const refusal = (event: IpcMainInvokeEvent): Refusal | null => {
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    if (!auth.isAuthenticated()) return { ok: false, error: 'Not signed in' }
    return null
  }
  ipcMain.handle('guides:usage', event => refusal(event) ?? fetchGuideUsage(auth.getApi()))
  ipcMain.handle('guides:make', (event, input: unknown) => refusal(event) ?? makeGuide(auth.getApi(), input))
  ipcMain.handle('guides:status', (event, id: unknown) => refusal(event) ?? fetchGuideStatus(auth.getApi(), id))
}
