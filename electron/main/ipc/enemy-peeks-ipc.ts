/**
 * "What the other team kept doing" (Valorant, one match): the spots an enemy agent peeked first
 * again and again, and whether the player held them. GET /api/valorant/insights/enemy-habits?match_id=
 * Read-only. Enemies are named by agent only. Every field is checked here so the screen never trusts the wire shape.
 * (The older `valorant:enemy-habits` channel is a different, local block: where enemy kills happened.)
 */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { AuthManager } from '../auth-manager'
import { isTrustedRendererUrl } from '../renderer-trust'

type Api = { get: (url: string, config?: { params?: Record<string, string | number> }) => Promise<{ data?: unknown }> }
type Refusal = { ok: false; error: string }

export type PeekSide = 'attack' | 'defense'
export interface EnemyPeek {
  enemy_agent: string
  side: PeekSide | null
  callout: string
  rounds: number
  of: number
  you_held: number
}
/** One sentence to show, with the enemy agent it is about (null when no habit matches the sentence). */
export interface EnemyPeekLine { text: string; agent: string | null }
export interface EnemyPeeks { match_id: string | null; lines: EnemyPeekLine[]; habits: EnemyPeek[] }
export type EnemyPeeksResult = { ok: true; peeks: EnemyPeeks | null } | Refusal

/** The contract caps a match at three lines. */
export const MAX_PEEK_LINES = 3

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

function parsePeek(v: unknown): EnemyPeek | null {
  const h = rec(v)
  const agent = str(h.enemy_agent)
  const callout = str(h.callout)
  if (!agent || !callout) return null
  const of = count(h.of)
  const rounds = of ? Math.min(of, count(h.rounds)) : count(h.rounds)
  return {
    enemy_agent: agent,
    side: h.side === 'attack' || h.side === 'defense' ? h.side : null,
    callout,
    rounds,
    of,
    you_held: Math.min(rounds, count(h.you_held)),
  }
}

/** The agent a sentence is about: the habit at the same position if the sentence names it, else the first one it names. */
function agentFor(text: string, i: number, habits: EnemyPeek[]): string | null {
  const t = text.toLowerCase()
  const names = (h: EnemyPeek | undefined): h is EnemyPeek => !!h && t.includes(h.enemy_agent.toLowerCase())
  const same = habits[i]
  if (names(same)) return same.enemy_agent
  return habits.find(names)?.enemy_agent ?? null
}

/** Null when there is nothing to show (no lines). Accepts a `{ data }` wrapper. */
export function parseEnemyPeeks(body: unknown): EnemyPeeks | null {
  const b = rec(rec(body).data ?? body)
  const habits = list(b.habits).map(parsePeek).filter((h): h is EnemyPeek => h != null)
  const lines = list(b.lines)
    .map(str)
    .filter((t): t is string => t != null)
    .slice(0, MAX_PEEK_LINES)
    .map((text, i) => ({ text, agent: agentFor(text, i, habits) }))
  if (!lines.length) return null
  return { match_id: str(b.match_id), lines, habits }
}

export async function fetchEnemyPeeks(api: Api, matchId: string): Promise<EnemyPeeksResult> {
  try {
    const res = await api.get('/api/valorant/insights/enemy-habits', { params: { match_id: matchId } })
    return { ok: true, peeks: parseEnemyPeeks(res.data) }
  } catch (e) {
    // 404 = no habits for this match: the empty state, not an error.
    if ((e as { response?: { status?: number } })?.response?.status === 404) return { ok: true, peeks: null }
    return { ok: false, error: 'Could not load what the other team kept doing.' }
  }
}

const safeId = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 128 && /^[\w\-.:]+$/.test(v) ? v : null)

export function setupEnemyPeeksHandlers(ipcMain: IpcMain, auth: AuthManager): void {
  const refusal = (event: IpcMainInvokeEvent): Refusal | null => {
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    if (!auth.isAuthenticated()) return { ok: false, error: 'Not signed in' }
    return null
  }
  ipcMain.handle('insights:enemy-habits', (event, matchId: unknown) => {
    const r = refusal(event)
    if (r) return r
    const id = safeId(matchId)
    if (!id) return { ok: false, error: 'Invalid request' }
    return fetchEnemyPeeks(auth.getApi(), id)
  })
}
