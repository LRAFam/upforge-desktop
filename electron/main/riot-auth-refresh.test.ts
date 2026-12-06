import { describe, expect, it, vi } from 'vitest'
import { RiotLocalApi, describeLocalAuthError } from './riot-local-api'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

interface Internal {
  accessToken: string | null
  entitlementsToken: string | null
  region: string | null
  ownPuuid: string | null
  lockfileData: { port: number; password: string } | null
  _fetchLocal(path: string): Promise<unknown>
  _fetchRecentMatchHistory(limit: number): Promise<unknown>
}

function signedIn() {
  const api = new RiotLocalApi()
  const internal = api as unknown as Internal
  Object.assign(internal, {
    accessToken: 'old-token', entitlementsToken: 'old-ent', region: 'eu', ownPuuid: 'p1',
    lockfileData: { port: 1, password: 'x' },
  })
  return { api, internal }
}

describe('Riot token refresh for background replay sync', () => {
  it('refreshes a cached (possibly expired) token before reading match history', async () => {
    const { api, internal } = signedIn()
    vi.spyOn(internal, '_fetchLocal').mockResolvedValue({ subject: 'p1', accessToken: 'new-token', token: 'new-ent' })
    const history = vi.spyOn(internal, '_fetchRecentMatchHistory').mockImplementation(async () => {
      expect(internal.accessToken).toBe('new-token')
      return []
    })
    expect(await api.listRecentMatches(5)).toEqual([])
    expect(history).toHaveBeenCalledWith(5)
    expect(internal.entitlementsToken).toBe('new-ent')
    expect(api.getAuthProblem()).toBeNull()
  })

  it('does not reuse stale tokens when the Riot Client is gone, and says why', async () => {
    const { api, internal } = signedIn()
    vi.spyOn(internal, '_fetchLocal').mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:1'))
    vi.spyOn(api, 'readLockfile').mockReturnValue(null)
    const history = vi.spyOn(internal, '_fetchRecentMatchHistory')
    expect(await api.listRecentMatches(5)).toBeNull()
    expect(history).not.toHaveBeenCalled()
    expect(api.getAuthProblem()).toBe('riot_client_closed')
    expect(api.getDiagnostics().lastAuthAttempt).toMatchObject({ ok: false, error: 'riot_client_closed' })
  })

  it('downloadOwnReplay reports riot_client_not_ready instead of calling Riot with old tokens', async () => {
    const { api, internal } = signedIn()
    vi.spyOn(internal, '_fetchLocal').mockRejectedValue(new Error('HTTP 404 for /entitlements/v1/token'))
    vi.spyOn(api, 'readLockfile').mockReturnValue({ port: 1, password: 'x' } as never)
    expect(await api.downloadOwnReplay('00000000-0000-0000-0000-000000000000')).toEqual({ ok: false, error: 'riot_client_not_ready' })
    expect(api.getAuthProblem()).toBe('riot_signed_out')
  })
})

describe('describeLocalAuthError', () => {
  it('maps local client failures to short codes', () => {
    expect(describeLocalAuthError(new Error('HTTP 404 for /entitlements/v1/token'))).toBe('riot_signed_out')
    expect(describeLocalAuthError(new Error('HTTP 500 for /entitlements/v1/token'))).toBe('riot_local_http_500')
    expect(describeLocalAuthError(new Error('connect ECONNREFUSED'))).toBe('riot_client_closed')
    expect(describeLocalAuthError(new Error('Timeout'))).toBe('riot_client_timeout')
    expect(describeLocalAuthError('weird')).toBe('riot_auth_failed')
  })
})
