/**
 * Warm-up playlists over the API (/api/drill-playlists and the coach's roster send). Main process only;
 * each call takes the API client and the current token so it can be tested without Electron.
 */
import type { AxiosInstance } from 'axios'
import { randomUUID } from 'node:crypto'

type Api = Pick<AxiosInstance, 'get' | 'post' | 'put' | 'delete'>
export type PlaylistResult<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; error: string }

const SIGNED_OUT = 'Sign in to use playlists.'

/** The API's own message (first validation error, else `message`), else a short status line. */
export function playlistApiError(err: unknown, fallback: string): string {
  const res = (err as { response?: { status?: number; data?: { message?: unknown; errors?: Record<string, unknown> } } })?.response
  const errors = res?.data?.errors
  if (errors && typeof errors === 'object') {
    for (const list of Object.values(errors)) {
      if (Array.isArray(list) && typeof list[0] === 'string') return list[0]
    }
  }
  if (res?.status === 429) return 'Too many tries. Wait a minute and try again.'
  if (res?.status === 404) return fallback
  const msg = res?.data?.message
  if (typeof msg === 'string' && msg.trim() && res?.status && res.status < 500) return msg
  return res?.status ? `${fallback} (HTTP ${res.status})` : `${fallback} Check your connection.`
}

function posInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null
}

export async function listPlaylists(api: Api, token: string | null | undefined): Promise<unknown | null> {
  if (!token) return null
  try {
    return (await api.get('/api/drill-playlists')).data ?? null
  } catch {
    return null
  }
}

/** Create (no id) or update a playlist. Items are passed through; the API validates them. */
export async function savePlaylist(api: Api, token: string | null | undefined, payload: unknown): Promise<PlaylistResult<{ playlist: unknown }>> {
  if (!token) return { ok: false, error: SIGNED_OUT }
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  const body = {
    game: typeof p.game === 'string' ? p.game : 'valorant',
    title: typeof p.title === 'string' ? p.title.slice(0, 60) : '',
    items: Array.isArray(p.items) ? p.items.slice(0, 20) : [],
  }
  const id = p.id == null ? null : posInt(p.id)
  if (p.id != null && !id) return { ok: false, error: 'Unknown playlist.' }
  try {
    const res = id ? await api.put(`/api/drill-playlists/${id}`, body) : await api.post('/api/drill-playlists', body)
    return { ok: true, playlist: res.data?.playlist ?? null }
  } catch (err) {
    return { ok: false, error: playlistApiError(err, 'Couldn’t save the playlist.') }
  }
}

export async function removePlaylist(api: Api, token: string | null | undefined, id: unknown): Promise<PlaylistResult> {
  if (!token) return { ok: false, error: SIGNED_OUT }
  const pid = posInt(id)
  if (!pid) return { ok: false, error: 'Unknown playlist.' }
  try {
    await api.delete(`/api/drill-playlists/${pid}`)
    return { ok: true }
  } catch (err) {
    if ((err as { response?: { status?: number } })?.response?.status === 404) return { ok: true }
    return { ok: false, error: playlistApiError(err, 'Couldn’t delete the playlist.') }
  }
}

/** Look a share code up. Only letters and digits reach the URL. */
export async function lookupPlaylist(api: Api, token: string | null | undefined, code: unknown): Promise<PlaylistResult<{ playlist: unknown }>> {
  if (!token) return { ok: false, error: SIGNED_OUT }
  const clean = typeof code === 'string' ? code.replace(/[\s-]+/g, '').toUpperCase() : ''
  if (!/^[A-Z0-9]{8}$/.test(clean)) return { ok: false, error: 'A code is 8 letters and numbers, like ABCD-2345.' }
  try {
    const res = await api.get(`/api/drill-playlists/code/${clean}`)
    return { ok: true, playlist: res.data?.playlist ?? null }
  } catch (err) {
    return { ok: false, error: playlistApiError(err, 'No playlist has that code.') }
  }
}

/** A coach-sent playlist: `complete` after playing it through, `skip` for "Not now". */
export async function finishAssignedPlaylist(api: Api, token: string | null | undefined, id: unknown, outcome: unknown): Promise<PlaylistResult> {
  if (!token) return { ok: false, error: SIGNED_OUT }
  const aid = posInt(id)
  if (!aid || (outcome !== 'complete' && outcome !== 'skip')) return { ok: false, error: 'Unknown playlist.' }
  try {
    await api.post(`/api/drill-playlists/assigned/${aid}/${outcome}`)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: playlistApiError(err, 'Couldn’t update that playlist.') }
  }
}

/** Coach: the student's training panel (own playlists to send, playlists already sent). Null when not allowed. */
export async function coachStudentTraining(api: Api, token: string | null | undefined, studentId: unknown): Promise<unknown | null> {
  const sid = posInt(studentId)
  if (!token || !sid) return null
  try {
    return (await api.get(`/api/coach/roster/students/${sid}/training`)).data ?? null
  } catch {
    return null
  }
}

/** Coach: send one of their playlists to a roster student. One request id per send, so a retry never doubles it. */
export async function assignPlaylist(
  api: Api,
  token: string | null | undefined,
  payload: unknown,
  requestId: () => string = randomUUID,
): Promise<PlaylistResult<{ assignment: unknown }>> {
  if (!token) return { ok: false, error: SIGNED_OUT }
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  const studentId = posInt(p.studentId)
  const playlistId = posInt(p.playlistId)
  if (!studentId || !playlistId) return { ok: false, error: 'Pick a playlist.' }
  const note = typeof p.note === 'string' ? p.note.trim().slice(0, 500) : ''
  try {
    const res = await api.post(`/api/coach/roster/students/${studentId}/playlists`, {
      playlist_id: playlistId, note: note || null, client_request_id: requestId(),
    })
    return { ok: true, assignment: res.data?.assignment ?? null }
  } catch (err) {
    return { ok: false, error: playlistApiError(err, 'Couldn’t send the playlist.') }
  }
}
