import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron-log', () => ({ default: { debug: vi.fn(), info: vi.fn(), warn: vi.fn() } }))

import {
  initFunnelEvents,
  preparationFailureExtras,
  matchSyncReasonCode,
  resetMatchSyncFailuresForTest,
  trackFirstMatchSynced,
  trackMatchSyncFailed,
  trackRecordingFailed,
  trackRecordingStarted,
  trackReportFallbackShown,
  trackUploadFailed,
  trackUploadStarted,
  uploadFailureCode,
} from './funnel-events'

function fakeAuth() {
  const post = vi.fn().mockResolvedValue({ data: { success: true } })
  initFunnelEvents({ getToken: () => 'tok', getApi: () => ({ post }) } as never, '9.9.9')
  return post
}
const sent = (post: ReturnType<typeof vi.fn>) => post.mock.calls.map(c => c[1] as { event: string; properties?: Record<string, unknown> })

describe('free match report sync failures', () => {
  beforeEach(() => resetMatchSyncFailuresForTest())

  it('sends a known reason code with the trigger', async () => {
    const post = fakeAuth()
    expect(trackMatchSyncFailed('not_your_match', 'match_end')).toBe(true)
    await Promise.resolve()
    expect(sent(post)).toEqual([expect.objectContaining({
      event: 'match_sync_failed',
      app_version: '9.9.9',
      properties: { game: 'valorant', reason: 'not_your_match', trigger: 'match_end', uploaded: 0, expected: true, app_version: '9.9.9' },
    })])
  })

  it('sends which check failed, and marks reasons that are not bugs', async () => {
    const post = fakeAuth()
    trackMatchSyncFailed('serialize_failed', 'match_end', 0, 'round_totals_mismatch')
    trackMatchSyncFailed('no_recent_matches', 'match_end')
    await Promise.resolve()
    expect(sent(post)[0]?.properties).toMatchObject({ reason: 'serialize_failed', detail: 'round_totals_mismatch' })
    expect(sent(post)[0]?.properties).not.toHaveProperty('expected')
    expect(sent(post)[1]?.properties).toMatchObject({ reason: 'no_recent_matches', expected: true })
  })

  it('sends each reason once per session and skips a sync already running', async () => {
    const post = fakeAuth()
    trackMatchSyncFailed('riot_client_unavailable', 'manual')
    trackMatchSyncFailed('riot_client_unavailable', 'match_end')
    trackMatchSyncFailed('sync_in_progress', 'manual')
    trackMatchSyncFailed('http_502', 'match_end')
    await Promise.resolve()
    expect(sent(post).map(e => e.properties?.reason)).toEqual(['riot_client_unavailable', 'http_502'])
  })

  it('does not report the Riot Client not running yet on startup or client open', async () => {
    const post = fakeAuth()
    expect(trackMatchSyncFailed('riot_client_unavailable', 'startup')).toBe(false)
    expect(trackMatchSyncFailed('riot_client_unavailable', 'client_open')).toBe(false)
    await Promise.resolve()
    expect(sent(post)).toEqual([])
    // Still reported once the player or a finished match asks for a sync.
    expect(trackMatchSyncFailed('riot_client_unavailable', 'match_end')).toBe(true)
    // Other startup failures are still real failures.
    expect(trackMatchSyncFailed('http_500', 'startup')).toBe(true)
  })

  it('passes known 422 codes and serialize_failed through as the reason', async () => {
    const post = fakeAuth()
    for (const r of ['invalid_match_data', 'unsupported_mode', 'not_your_match', 'serialize_failed', 'invalid_match', 'http_429']) {
      trackMatchSyncFailed(r, 'match_end')
    }
    await Promise.resolve()
    expect(sent(post).map(e => e.properties?.reason)).toEqual(['invalid_match_data', 'unsupported_mode', 'not_your_match', 'serialize_failed', 'invalid_match', 'http_429'])
  })

  it('never sends free text from a reason', () => {
    expect(matchSyncReasonCode('Error: secret token abc')).toBe('other')
    expect(matchSyncReasonCode(undefined)).toBe('other')
    expect(matchSyncReasonCode('http_503')).toBe('http_503')
    expect(matchSyncReasonCode('http_50x')).toBe('other')
  })

  it('first_match_synced carries the game', async () => {
    const post = fakeAuth()
    trackFirstMatchSynced(2, 'valorant')
    await Promise.resolve()
    expect(sent(post)[0]).toMatchObject({ event: 'first_match_synced', properties: { uploaded: 2, game: 'valorant' } })
  })
})

describe('recording and upload steps for every game', () => {
  it('keeps the game on start, failure and upload events', async () => {
    const post = fakeAuth()
    trackRecordingStarted('lol')
    trackRecordingFailed('OBS start timed out', 'record', 'deadlock')
    trackUploadStarted('cs2')
    trackUploadFailed('upload stalled', 'cs2')
    trackReportFallbackShown('cs2', 'video', 'recording_file_missing')
    await Promise.resolve()
    expect(sent(post).map(e => [e.event, e.properties?.game])).toEqual([
      ['recording_started', 'lol'],
      ['desktop_first_recording', 'lol'],
      ['recording_failed', 'deadlock'],
      ['upload_started', 'cs2'],
      ['upload_failed', 'cs2'],
      ['report_fallback_shown', 'cs2'],
    ])
    const byEvent = Object.fromEntries(sent(post).map(e => [e.event, e.properties]))
    expect(byEvent.upload_failed?.app_version).toBe('9.9.9')
    expect(byEvent.report_fallback_shown?.app_version).toBe('9.9.9')
  })
})

describe('upload failure codes', () => {
  it.each([
    ['S3 part upload failed (HTTP 403): <Error>', 'upload_s3_http_403'],
    ['S3 upload timed out after 60 minutes', 'upload_s3_timeout'],
    ['Request failed (422)', 'upload_http_422'],
    ['Unexpected server response (HTTP 502)', 'upload_http_502'],
    ['Too many requests. Try again after 10:00:00.', 'upload_rate_limited'],
    ['Presign response missing job_id', 'upload_bad_presign_response'],
    ["EBUSY: resource busy or locked, open 'C:\\Users\\someone\\match.mp4'", 'upload_ebusy'],
    ['remake', 'api_remake'],
    ['The duel_moments.0.round field must be an integer.', 'api_validation_rejected'],
    ['', 'upload_no_message'],
    ['Something new happened to Someone', 'unknown'],
    ['upload_request_unconfirmed: lost', 'upload_request_unconfirmed'],
  ])('%s -> %s', (reason, code) => {
    expect(uploadFailureCode(reason)).toBe(code)
    expect(code).toMatch(/^[a-z0-9_.:-]{1,48}$/)
  })
})

it('names the failed step and encoders of a recording that could not be prepared, without FFmpeg text', () => {
  const attempt = (encoder: string) => ({ stage: 'transcode' as const, encoder, exit_code: 1, signal: null, error_code: null, timed_out: false })
  expect(preparationFailureExtras({
    reason: 'encoder', prepare_stage: 'transcode', ffmpeg: attempt('libx264'), attempts: [attempt('h264_nvenc'), attempt('libx264')],
  })).toEqual({ prepare_reason: 'encoder', prepare_stage: 'transcode', encoder: 'libx264', exit_code: 1, encoders_tried: 'h264_nvenc,libx264' })
  expect(preparationFailureExtras(undefined)).toBeUndefined()
})
