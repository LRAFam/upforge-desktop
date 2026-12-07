/**
 * Fetch the parsed replay of a match for the 2D viewer. Runs in the main process because the page's
 * Content-Security-Policy only allows the UpForge API, not the storage host behind the short-lived link.
 */
import zlib from 'zlib'
import { promisify } from 'util'

const gunzip = promisify(zlib.gunzip)
import { getApiBaseUrl } from './api-base'
import { httpsGet, type HttpGet } from './valorant-replay-download'

/** rawKeptUntil: ISO date the full .vrf is deleted from UpForge storage (the parsed replay stays); null = kept. */
export type ViewerReplayResult =
  | { ok: true; status: 'parsed'; compact: unknown; rawKeptUntil?: string | null }
  | { ok: false; status: string; error?: string; rawKeptUntil?: string | null }

const MATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const cache = new Map<string, { compact: unknown; rawKeptUntil: string | null }>()

export async function fetchViewerReplay(matchId: string, token: string | null, get: HttpGet = httpsGet, apiBase = getApiBaseUrl()): Promise<ViewerReplayResult> {
  if (!MATCH_ID.test(matchId)) return { ok: false, status: 'none', error: 'invalid_match_id' }
  if (!token) return { ok: false, status: 'none', error: 'not_signed_in' }
  const id = matchId.toLowerCase()
  const hit = cache.get(id)
  if (hit) return { ok: true, status: 'parsed', ...hit }
  try {
    const meta = await get(`${apiBase}/api/valorant/replays/${id}`, { Authorization: `Bearer ${token}`, Accept: 'application/json' })
    if (meta.status !== 200) return { ok: false, status: 'none', error: `api_http_${meta.status}` }
    const info = JSON.parse(meta.body.toString('utf8')) as { status?: string; compact_url?: string | null; raw_kept_until?: string | null }
    const rawKeptUntil = typeof info.raw_kept_until === 'string' ? info.raw_kept_until : null
    if (info.status !== 'parsed' || !info.compact_url) return { ok: false, status: info.status ?? 'none', rawKeptUntil }
    const file = await get(info.compact_url, {})
    if (file.status !== 200) return { ok: false, status: 'parsed', error: `storage_http_${file.status}`, rawKeptUntil }
    const raw = file.body[0] === 0x1f && file.body[1] === 0x8b ? await gunzip(file.body) : file.body
    const compact = JSON.parse(raw.toString('utf8'))
    cache.set(id, { compact, rawKeptUntil })
    if (cache.size > 3) cache.delete(cache.keys().next().value as string)
    return { ok: true, status: 'parsed', compact, rawKeptUntil }
  } catch (err) {
    return { ok: false, status: 'none', error: err instanceof Error ? err.message.slice(0, 80) : 'network_error' }
  }
}

export function clearViewerReplayCache(): void {
  cache.clear()
}
