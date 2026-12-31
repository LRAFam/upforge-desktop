import { describe, expect, it } from 'vitest'
import {
  matchSyncFailureLine,
  matchSyncFallback,
  reportFallbackEnabled,
  startingReportRoute,
  startingReportUrl,
  videoReportFallback,
} from './report-fallback'

describe('report fallback switch', () => {
  it('is off unless the server turns it on for the account', () => {
    expect(reportFallbackEnabled(null)).toBe(false)
    expect(reportFallbackEnabled({})).toBe(false)
    expect(reportFallbackEnabled({ features: null })).toBe(false)
    expect(reportFallbackEnabled({ features: { report_fallback: 'true' } })).toBe(false)
    expect(reportFallbackEnabled({ features: { report_fallback: true } })).toBe(true)
  })
})

describe('videoReportFallback', () => {
  it('offers the web starting report for failures the player cannot fix', () => {
    for (const code of ['recording_file_missing', 'recording_file_incomplete', 'analysis_permanently_failed', 'insufficient_video_observations']) {
      const f = videoReportFallback({ enabled: true, failureCode: code, game: 'valorant' })
      expect(f?.url).toBe('https://upforge.gg/starting-report/valorant?from=desktop_fallback')
      expect(f?.line).toMatch(/Riot ID/)
    }
  })

  it('opens the in-app starting report first, with the web page kept as a backup', () => {
    const f = videoReportFallback({ enabled: true, failureCode: 'recording_file_missing', game: 'deadlock' })
    expect(f?.route).toEqual({ path: '/starting-report/deadlock', query: { from: 'desktop_fallback' } })
    expect(f?.route).toEqual(startingReportRoute('deadlock'))
    expect(f?.label).toBe('Get your free starting report')
    expect(f?.label).not.toMatch(/upforge\.gg/)
    expect(f?.line).not.toMatch(/upforge\.gg/)
    expect(f?.url).toBe(startingReportUrl('deadlock'))
  })

  it('stays quiet for failures the player can fix, quota walls and work still running', () => {
    for (const code of ['upload_stalled', 'upload_network_interrupted', 'preparation_timeout', 'quota_required', 'obs_not_running', 'upload_already_in_progress', 'media_not_ready', 'unknown']) {
      expect(videoReportFallback({ enabled: true, failureCode: code, game: 'valorant' })).toBeNull()
    }
  })

  it('is off when the switch is off', () => {
    expect(videoReportFallback({ enabled: false, failureCode: 'recording_file_missing', game: 'valorant' })).toBeNull()
  })

  it('links the right game and has no Riot ID line for Steam games', () => {
    const cs2 = videoReportFallback({ enabled: true, failureCode: 'recording_file_missing', game: 'cs2' })
    expect(cs2?.url).toBe(startingReportUrl('cs2'))
    expect(cs2?.line).not.toMatch(/Riot ID/)
    expect(videoReportFallback({ enabled: true, failureCode: 'recording_file_missing', game: 'fortnite' })).toBeNull()
    expect(videoReportFallback({ enabled: true, failureCode: 'recording_file_missing', game: null })?.url).toContain('/starting-report/valorant')
  })
})

describe('matchSyncFallback', () => {
  const on = { enabled: true, uploaded: 0 }

  it('waits for the last retry before offering the web report for passing problems', () => {
    expect(matchSyncFallback({ ...on, reason: 'riot_client_unavailable', finalAttempt: false })).toBeNull()
    expect(matchSyncFallback({ ...on, reason: 'riot_client_unavailable', finalAttempt: true })?.url).toContain('/starting-report/valorant')
  })

  it('offers it at once when waiting will not help', () => {
    expect(matchSyncFallback({ ...on, reason: 'not_your_match', finalAttempt: false })).not.toBeNull()
    expect(matchSyncFallback({ ...on, reason: 'invalid_match', finalAttempt: false })).not.toBeNull()
    for (const reason of ['invalid_match_data', 'unsupported_mode', 'serialize_failed']) {
      expect(matchSyncFallback({ ...on, reason, finalAttempt: false })?.url).toContain('/starting-report/valorant')
    }
  })

  it('never offers it when a report was made, sign-in is the fix, or the switch is off', () => {
    expect(matchSyncFallback({ enabled: true, uploaded: 1, reason: 'some_matches_failed', finalAttempt: true })).toBeNull()
    expect(matchSyncFallback({ ...on, reason: 'sign_in_required', finalAttempt: true })).toBeNull()
    expect(matchSyncFallback({ ...on, reason: 'sync_in_progress', finalAttempt: true })).toBeNull()
    expect(matchSyncFallback({ ...on, reason: undefined, finalAttempt: true })).toBeNull()
    expect(matchSyncFallback({ enabled: false, uploaded: 0, reason: 'not_your_match', finalAttempt: true })).toBeNull()
  })

  it('says plainly what happened', () => {
    expect(matchSyncFailureLine('not_your_match')).toMatch(/not the one linked/)
    expect(matchSyncFailureLine('match_history_unavailable')).toMatch(/not released/)
    expect(matchSyncFailureLine('http_500')).toBe('We could not make a report for that match.')
  })
})
