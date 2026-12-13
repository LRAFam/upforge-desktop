import { describe, expect, it } from 'vitest'
import { CLIENT_OPEN_SYNC_DELAYS_MS, shouldRetryClientOpenSync, shouldSyncOnClientOpen } from './client-open-sync'

describe('shouldSyncOnClientOpen', () => {
  it('syncs when Valorant opens and this account has never synced on this PC', () => {
    expect(shouldSyncOnClientOpen({ open: true, newestSyncedStartMs: null, lastFailReason: null })).toBe(true)
  })

  it('syncs when the last sync could not reach the Riot client', () => {
    expect(shouldSyncOnClientOpen({ open: true, newestSyncedStartMs: 1_700_000_000_000, lastFailReason: 'riot_client_unavailable' })).toBe(true)
  })

  it('leaves later syncs to match end once the first report exists', () => {
    expect(shouldSyncOnClientOpen({ open: true, newestSyncedStartMs: 1_700_000_000_000, lastFailReason: null })).toBe(false)
    expect(shouldSyncOnClientOpen({ open: true, newestSyncedStartMs: 1_700_000_000_000, lastFailReason: 'http_502' })).toBe(false)
  })

  it('never syncs when Valorant closes', () => {
    expect(shouldSyncOnClientOpen({ open: false, newestSyncedStartMs: null, lastFailReason: 'riot_client_unavailable' })).toBe(false)
  })
})

describe('client-open sync timing', () => {
  it('first tries within a minute of Valorant opening, then once more', () => {
    expect(CLIENT_OPEN_SYNC_DELAYS_MS[0]).toBeLessThanOrEqual(60_000)
    expect(CLIENT_OPEN_SYNC_DELAYS_MS).toHaveLength(2)
  })

  it('retries only while Riot is still getting ready', () => {
    expect(shouldRetryClientOpenSync('riot_client_unavailable')).toBe(true)
    expect(shouldRetryClientOpenSync('no_recent_matches')).toBe(true)
    expect(shouldRetryClientOpenSync('http_401')).toBe(false)
    expect(shouldRetryClientOpenSync(undefined)).toBe(false)
  })
})
