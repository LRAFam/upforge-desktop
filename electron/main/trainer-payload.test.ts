import { describe, expect, it } from 'vitest'
import { buildTrainingSessionPayload, correlationInsightsFrom, drillConfigFromRequest, drillGameParams, drillReadConfig, withLaunchGame } from './trainer-payload'
import type { DrillConfig } from './trainer-bridge'
import { DEFAULT_CROSSHAIR_SETTINGS, DEFAULT_TRAINER_MOUSE } from './trainer-settings'

const result = {
  scenario: 'tracking', duration_seconds: 60, score: 55, accuracy_pct: 40, avg_reaction_ms: 0, consistency_score: 0,
  targets_hit: 0, targets_missed: 0, heatmap: [], completed_at: '2026-11-04T12:00:00',
  targets_per_minute: 0, metadata: { scoring_version: 3, difficulty: 'medium', on_target_ms: 24000, tracked_ms: 58000, pauses: 1 },
}

describe('buildTrainingSessionPayload', () => {
  it('attributes the run to the launch’s user drill and keeps the v3 metadata', () => {
    const payload = buildTrainingSessionPayload(result, { difficulty: 'medium', user_drill_id: 12 })
    expect(payload).toMatchObject({ targets_hit: 0, targets_missed: 0 })
    expect(payload.metadata).toEqual({
      scoring_version: 3, difficulty: 'medium', on_target_ms: 24000, tracked_ms: 58000, pauses: 1,
      targets_per_minute: 0, user_drill_id: 12,
    })
  })
  it('never sends a user_drill_id for free play', () => {
    const payload = buildTrainingSessionPayload({ ...result, metadata: { ...result.metadata, user_drill_id: 99 } }, { difficulty: 'medium' })
    expect((payload.metadata as Record<string, unknown>).user_drill_id).toBeUndefined()
    expect((buildTrainingSessionPayload(result, null).metadata as Record<string, unknown>).user_drill_id).toBeUndefined()
  })
  it('stamps the app and trainer version that produced the run', () => {
    const payload = buildTrainingSessionPayload(result, null, { app_version: '3.4.22', trainer_version: '1.13.0' })
    expect(payload.metadata).toMatchObject({ app_version: '3.4.22', trainer_version: '1.13.0', scoring_version: 3 })
  })
})

describe('drillConfigFromRequest', () => {
  const settings = { trainerMouse: DEFAULT_TRAINER_MOUSE, crosshairSettings: DEFAULT_CROSSHAIR_SETTINGS }
  it('uses saved settings, not renderer copies, and keeps user_drill_id', () => {
    const cfg = drillConfigFromRequest({ scenario: 'flick', duration_seconds: 90, difficulty: 'hard', user_drill_id: 5,
      mouse_settings: { dpi: 1 }, crosshair_settings: { color: [0, 0, 0] } }, settings)
    expect(cfg).toMatchObject({ scenario: 'flick', duration_seconds: 90, difficulty: 'hard', user_drill_id: 5 })
    expect(cfg.mouse_settings?.dpi).toBe(800)
    expect(cfg.crosshair_settings?.color).toEqual([0.0, 1.0, 0.42])
  })
  it('sends a known bot tier with its source, and never an unknown one', () => {
    expect(drillConfigFromRequest({ scenario: 'hold_angle', bot_tier: 'gold', bot_tier_source: 'rank' }, settings))
      .toMatchObject({ bot_tier: 'gold', bot_tier_source: 'rank' })
    expect(drillConfigFromRequest({ scenario: 'hold_angle', bot_tier: 'radiant', bot_tier_source: 'player' }, settings).bot_tier_source).toBe('player')
    const bad = drillConfigFromRequest({ scenario: 'hold_angle', bot_tier: 'emerald' }, settings)
    expect('bot_tier' in bad || 'bot_tier_source' in bad).toBe(false)
  })
  it('accepts the old `duration` key and drops a bad user_drill_id', () => {
    const cfg = drillConfigFromRequest({ scenario: 'flick', duration: 60, user_drill_id: 'x' }, settings)
    expect(cfg.duration_seconds).toBe(60)
    expect(cfg.difficulty).toBe('medium')
    expect('user_drill_id' in cfg).toBe(false)
  })
  it('sends the saved scoped sensitivity multiplier as mouse_settings.scoped_multiplier', () => {
    const cfg = drillConfigFromRequest({ scenario: 'operator_hold', mouse_settings: { scoped_multiplier: 2 } },
      { ...settings, trainerMouse: { ...DEFAULT_TRAINER_MOUSE, scopedMultiplier: 0.8 } })
    expect(cfg.scenario).toBe('operator_hold')
    expect(cfg.mouse_settings?.scoped_multiplier).toBe(0.8)
    expect(drillConfigFromRequest({ scenario: 'operator_hold' }, settings).mouse_settings?.scoped_multiplier).toBe(1)
  })
  it('sends the saved V-Sync and frame cap (renderer copies ignored)', () => {
    const cfg = drillConfigFromRequest({ scenario: 'flick', mouse_settings: { vsync: false, max_fps: 30 } },
      { ...settings, trainerMouse: { ...DEFAULT_TRAINER_MOUSE, vsync: true, maxFps: 144 } })
    expect(cfg.mouse_settings).toMatchObject({ vsync: true, max_fps: 144 })
    expect(drillConfigFromRequest({ scenario: 'flick' }, settings).mouse_settings).toMatchObject({ vsync: false, max_fps: 360 })
  })
  it('sends the saved target colour at the top level to the bundled trainer (1.14.0 reads target_palette)', () => {
    const cyan = { ...settings, trainerMouse: { ...DEFAULT_TRAINER_MOUSE, targetPalette: 'cyan' as const } }
    const cfg = drillConfigFromRequest({ scenario: 'gridshot' }, cyan)
    expect(cfg.target_palette).toBe('cyan')
    expect(cfg.mouse_settings).not.toHaveProperty('target_palette')
    expect(cfg.mouse_settings).not.toHaveProperty('targetPalette')
  })
  it('never sends target_palette to a trainer that does not read it, for "default", or from a renderer copy', () => {
    const magenta = { ...settings, trainerMouse: { ...DEFAULT_TRAINER_MOUSE, targetPalette: 'magenta' as const } }
    expect('target_palette' in drillConfigFromRequest({ scenario: 'gridshot' }, magenta, '1.13.0')).toBe(false)
    expect(drillConfigFromRequest({ scenario: 'gridshot' }, magenta, '1.14.0').target_palette).toBe('magenta')
    // The default colour leaves the message as it was before the setting existed.
    expect('target_palette' in drillConfigFromRequest({ scenario: 'gridshot' }, settings)).toBe(false)
    expect('target_palette' in drillConfigFromRequest({ scenario: 'gridshot', target_palette: 'yellow' }, settings)).toBe(false)
  })
  it('asks a trainer that stays open (1.16.0 and later) to keep its window open after the result', () => {
    const open = drillConfigFromRequest({ scenario: 'gridshot' }, settings, '1.16.0', { keepOpen: true })
    expect(open.keep_open).toBe(true)
    // An older trainer closes after its result whatever it is sent: it gets the message it always got.
    expect('keep_open' in drillConfigFromRequest({ scenario: 'gridshot' }, settings, '1.15.0', { keepOpen: true })).toBe(false)
    // The warm-up offer (a game is open) and callers that do not ask keep the trainer closing after the result.
    expect('keep_open' in drillConfigFromRequest({ scenario: 'gridshot' }, settings, '1.16.0', { keepOpen: false })).toBe(false)
    expect('keep_open' in drillConfigFromRequest({ scenario: 'gridshot' }, settings, '1.16.0')).toBe(false)
    // A renderer copy of the key is never passed through.
    expect('keep_open' in drillConfigFromRequest({ scenario: 'gridshot', keep_open: true }, settings, '1.15.0', { keepOpen: true })).toBe(false)
  })
  it('names the next drill on the end card only for a launchable drill, and only when the trainer stays open', () => {
    expect(drillConfigFromRequest({ scenario: 'gridshot', next_scenario: 'strafe_aim' }, settings, '1.16.0', { keepOpen: true }).next_scenario).toBe('strafe_aim')
    for (const next of ['no_such_drill', 7, null, '']) {
      expect('next_scenario' in drillConfigFromRequest({ scenario: 'gridshot', next_scenario: next }, settings, '1.16.0', { keepOpen: true }), String(next)).toBe(false)
    }
    expect('next_scenario' in drillConfigFromRequest({ scenario: 'gridshot', next_scenario: 'strafe_aim' }, settings, '1.15.0', { keepOpen: true })).toBe(false)
    expect('next_scenario' in drillConfigFromRequest({ scenario: 'gridshot', next_scenario: 'strafe_aim' }, settings, '1.16.0', { keepOpen: false })).toBe(false)
  })
  it('asks for the drill’s guided lesson only when the player asked to see it again', () => {
    expect(drillConfigFromRequest({ scenario: 'hold_angle', lesson: true }, settings).lesson).toBe(true)
    // Anything else leaves it to the trainer (a lesson runs the first time on this PC).
    for (const lesson of [false, 'true', 1, null, undefined]) {
      expect('lesson' in drillConfigFromRequest({ scenario: 'hold_angle', lesson }, settings), String(lesson)).toBe(false)
    }
  })
  it('sends the rerun pack only with rerun_this_death, and only to a trainer that has the drill', () => {
    const pack = { id: 'rerun_1', angles: [], rerun: { reps: 10 } }
    expect(drillConfigFromRequest({ scenario: 'rerun_this_death', angle_pack: pack }, settings, '1.25.0').angle_pack).toEqual(pack)
    expect('angle_pack' in drillConfigFromRequest({ scenario: 'flick', angle_pack: pack }, settings, '1.25.0')).toBe(false)
    expect('angle_pack' in drillConfigFromRequest({ scenario: 'rerun_this_death', angle_pack: [1] }, settings, '1.25.0')).toBe(false)
    // An older trainer would refuse the unknown drill: the player is told to update instead.
    expect(() => drillConfigFromRequest({ scenario: 'rerun_this_death', angle_pack: pack }, settings, '1.24.0'))
      .toThrow('Rerun this death needs the latest UpForge')
  })
})

describe('correlationInsightsFrom', () => {
  it('reads { insights } from the API and tolerates an array', () => {
    expect(correlationInsightsFrom({ insights: ['a', 'b'] })).toEqual(['a', 'b'])
    expect(correlationInsightsFrom(['c'])).toEqual(['c'])
    expect(correlationInsightsFrom(null)).toEqual([])
    expect(correlationInsightsFrom({ insights: 'x' })).toEqual([])
  })
})

describe('drillGameParams', () => {
  it('sends ?game= for a known game only', () => {
    expect(drillGameParams('cs2')).toEqual({ params: { game: 'cs2' } })
    expect(drillGameParams('lol')).toEqual({ params: { game: 'lol' } })
    expect(drillGameParams(undefined)).toEqual({})
    expect(drillGameParams('apex')).toEqual({})
    expect(drillGameParams(3)).toEqual({})
  })
})

describe('drillReadConfig', () => {
  it('sends every drill key this build can launch so the API never plans one it lacks', async () => {
    const { DRILL_COPY, isBundledScenario } = await import('../../src/lib/trainer-scenarios')
    const config = drillReadConfig('cs2')
    expect(config.params).toEqual({ game: 'cs2' })
    const keys = config.headers['X-Trainer-Scenarios'].split(',')
    // Every drill with desktop copy that the bundled trainer has (Angle Route only from trainer 1.19.0).
    expect(keys.sort()).toEqual(Object.keys(DRILL_COPY).filter(isBundledScenario).sort())
    expect(drillReadConfig('apex').params).toBeUndefined()
  })
})

describe('withLaunchGame', () => {
  it('stamps the game the drill was launched with so scores are compared per game', () => {
    const config = { mouse_settings: { game: 'cs2' } } as Pick<DrillConfig, 'mouse_settings'>
    expect(withLaunchGame(result, config).metadata?.game).toBe('cs2')
    expect((result.metadata as Record<string, unknown>).game).toBeUndefined() // input untouched
    expect(withLaunchGame({ ...result, metadata: { ...result.metadata, game: 'valorant' } }, config).metadata?.game).toBe('valorant')
    expect(withLaunchGame(result, {}).metadata?.game).toBeUndefined()
  })
})
