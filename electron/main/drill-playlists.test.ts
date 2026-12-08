import { describe, expect, it, vi } from 'vitest'
import { assignPlaylist, finishAssignedPlaylist, lookupPlaylist, playlistApiError, removePlaylist, savePlaylist } from './drill-playlists'

const err = (status: number, data: unknown = {}) => Object.assign(new Error('Request failed'), { response: { status, data } })

describe('drill playlists over the API', () => {
  it('needs a token for every write', async () => {
    const api = { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } as any
    for (const r of [await savePlaylist(api, null, {}), await lookupPlaylist(api, null, 'ABCD2345'), await removePlaylist(api, null, 1)]) {
      expect(r.ok).toBe(false)
    }
    expect(api.post).not.toHaveBeenCalled()
  })

  it('creates without an id and updates with one', async () => {
    const post = vi.fn().mockResolvedValue({ data: { playlist: { id: 3 } } })
    const put = vi.fn().mockResolvedValue({ data: { playlist: { id: 3 } } })
    const api = { post, put } as any
    await expect(savePlaylist(api, 'tok', { game: 'valorant', title: 'x', items: [1] })).resolves.toEqual({ ok: true, playlist: { id: 3 } })
    expect(post).toHaveBeenCalledWith('/api/drill-playlists', { game: 'valorant', title: 'x', items: [1] })
    await savePlaylist(api, 'tok', { id: 3, game: 'valorant', title: 'y', items: [] })
    expect(put).toHaveBeenCalledWith('/api/drill-playlists/3', { game: 'valorant', title: 'y', items: [] })
    await expect(savePlaylist(api, 'tok', { id: '../1' })).resolves.toEqual({ ok: false, error: 'Unknown playlist.' })
  })

  it('only sends clean codes to the URL and says when the code is unknown or rate limited', async () => {
    const get = vi.fn().mockRejectedValueOnce(err(404)).mockRejectedValueOnce(err(429)).mockResolvedValue({ data: { playlist: { title: 'x' } } })
    const api = { get } as any
    await expect(lookupPlaylist(api, 'tok', '../../etc')).resolves.toMatchObject({ ok: false })
    expect(get).not.toHaveBeenCalled()
    await expect(lookupPlaylist(api, 'tok', 'abcd-2345')).resolves.toEqual({ ok: false, error: 'No playlist has that code.' })
    expect(get).toHaveBeenCalledWith('/api/drill-playlists/code/ABCD2345')
    await expect(lookupPlaylist(api, 'tok', 'ABCD2345')).resolves.toEqual({ ok: false, error: 'Too many tries. Wait a minute and try again.' })
    await expect(lookupPlaylist(api, 'tok', 'ABCD2345')).resolves.toEqual({ ok: true, playlist: { title: 'x' } })
  })

  it('finishes a coach-sent playlist as complete or skip only', async () => {
    const post = vi.fn().mockResolvedValue({ data: {} })
    await expect(finishAssignedPlaylist({ post } as any, 'tok', 9, 'complete')).resolves.toEqual({ ok: true })
    expect(post).toHaveBeenCalledWith('/api/drill-playlists/assigned/9/complete')
    await expect(finishAssignedPlaylist({ post } as any, 'tok', 9, 'delete')).resolves.toMatchObject({ ok: false })
  })

  it('sends a playlist to a student with one request id and the API’s validation message on refusal', async () => {
    const post = vi.fn().mockResolvedValueOnce({ data: { assignment: { id: 1 } } })
      .mockRejectedValueOnce(err(422, { errors: { playlist_id: ['This student already has the most playlists from you.'] } }))
    const api = { post } as any
    await expect(assignPlaylist(api, 'tok', { studentId: 5, playlistId: 2, note: '  before ranked ' }, () => 'req-1')).resolves.toEqual({ ok: true, assignment: { id: 1 } })
    expect(post).toHaveBeenCalledWith('/api/coach/roster/students/5/playlists', { playlist_id: 2, note: 'before ranked', client_request_id: 'req-1' })
    await expect(assignPlaylist(api, 'tok', { studentId: 5, playlistId: 2 })).resolves.toEqual({ ok: false, error: 'This student already has the most playlists from you.' })
  })

  it('treats an already-deleted playlist as deleted', async () => {
    await expect(removePlaylist({ delete: vi.fn().mockRejectedValue(err(404)) } as any, 'tok', 4)).resolves.toEqual({ ok: true })
  })

  it('falls back to a status line for server errors', () => {
    expect(playlistApiError(err(500, { message: 'SQL broke' }), 'Couldn’t save.')).toBe('Couldn’t save. (HTTP 500)')
    expect(playlistApiError(new Error('offline'), 'Couldn’t save.')).toBe('Couldn’t save. Check your connection.')
  })
})
