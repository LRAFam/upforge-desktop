import { describe, expect, it } from 'vitest'
import {
  deriveOnboardingMissionProgress,
  deriveOnboardingMissionStage,
  hasUsableOnboardingRiotData,
  shouldUseOnboardingBonus,
} from './onboarding-match-mission'

describe('onboarding match mission state', () => {
  it('shows real capture states before a recording exists', () => {
    expect(deriveOnboardingMissionStage({ currentGame: null, waitingForMatch: false, recording: false }, null)).toBe('ready_for_game')
    expect(deriveOnboardingMissionStage({ currentGame: 'valorant', waitingForMatch: false, recording: false }, null)).toBe('game_detected')
    expect(deriveOnboardingMissionStage({ currentGame: 'valorant', waitingForMatch: true, recording: false }, null)).toBe('waiting_for_match')
    expect(deriveOnboardingMissionStage({ currentGame: 'valorant', waitingForMatch: false, recording: true }, null)).toBe('recording')
  })

  it('does not skip official match data or analysis readiness', () => {
    expect(deriveOnboardingMissionStage(
      { currentGame: null, waitingForMatch: false, recording: false },
      { pipelineStatus: 'pending', analysisReadiness: { state: 'waiting_match_data' } },
    )).toBe('waiting_match_data')
    expect(deriveOnboardingMissionStage(
      { currentGame: null, waitingForMatch: false, recording: false },
      { pipelineStatus: 'uploading', analysisReadiness: { state: 'ready' } },
    )).toBe('uploading')
    expect(deriveOnboardingMissionStage(
      { currentGame: null, waitingForMatch: false, recording: false },
      { pipelineStatus: 'analysing', analysisReadiness: { state: 'ready' } },
    )).toBe('analysing')
  })

  it('only becomes ready from a canonical analysis id', () => {
    expect(deriveOnboardingMissionStage(
      { currentGame: null, waitingForMatch: false, recording: false },
      { analysed: true },
    )).toBe('processing')
    expect(deriveOnboardingMissionStage(
      { currentGame: null, waitingForMatch: false, recording: false },
      { analysisId: 42 },
    )).toBe('ready')
  })

  it('keeps the mission active after upload without granting the bonus twice', () => {
    expect(shouldUseOnboardingBonus({ active: true, game: 'valorant' }, 'valorant')).toBe(true)
    expect(shouldUseOnboardingBonus({
      active: true,
      game: 'valorant',
      bonusClaimedJobId: 'job-claimed',
    }, 'valorant')).toBe(false)
  })
  it('does not call an empty Riot stats shell usable match data', () => {
    expect(hasUsableOnboardingRiotData({
      matchId: 'match-1',
      timeline: { finalStats: { kills: 0, deaths: 0, assists: 0 } },
    })).toBe(false)
  })

  it('moves progress beyond Riot matching once usable stats arrive', () => {
    const progress = deriveOnboardingMissionProgress('waiting_match_data', {
      matchId: 'match-1',
      timeline: { finalStats: { kills: 14, deaths: 12, assists: 5 } },
    })

    expect(progress.map((step) => step.state)).toEqual([
      'complete',
      'complete',
      'active',
      'pending',
    ])
  })
})

describe('missionRetryAction (first-match Try again)', () => {
  it('re-syncs stats or re-runs the analysis when that is the next step', async () => {
    const { missionRetryAction } = await import('./onboarding-match-mission')
    expect(missionRetryAction('retry_stats', { fileAvailable: true, attempts: 0 })).toBe('retry_stats')
    expect(missionRetryAction('retry_analysis', { fileAvailable: true, attempts: 1 })).toBe('analyse')
    expect(missionRetryAction('analyse', { fileAvailable: true, attempts: 0 })).toBe('analyse')
  })
  it('opens the recording when the file is gone, nothing can be retried, or after 2 tries', async () => {
    const { missionRetryAction, MISSION_RETRY_CAP } = await import('./onboarding-match-mission')
    expect(MISSION_RETRY_CAP).toBe(2)
    expect(missionRetryAction('retry_analysis', { fileAvailable: false, attempts: 0 })).toBe('open')
    expect(missionRetryAction(null, { fileAvailable: true, attempts: 0 })).toBe('open')
    expect(missionRetryAction('attach_replay', { fileAvailable: true, attempts: 0 })).toBe('open')
    expect(missionRetryAction('retry_analysis', { fileAvailable: true, attempts: 2 })).toBe('open')
  })
  it('the failed screen no longer sends players to the dashboard', async () => {
    const { readFileSync } = await import('node:fs')
    const view = readFileSync(new URL('../views/OnboardingView.vue', import.meta.url), 'utf8')
    expect(view).not.toContain('Open dashboard to retry')
    expect(view).toContain('@click="retryMission"')
  })
})
