import { describe, expect, it, vi } from 'vitest'
import { isNonTrainerCategory, resolveTrainerScenario } from './trainer-scenarios'

describe('resolveTrainerScenario', () => {
  it('never guesses a drill from the category: only the API launch config counts', () => {
    for (const category of ['mechanics', 'crosshair_placement', 'game_sense', 'positioning']) {
      expect(resolveTrainerScenario({ category })).toBeNull()
    }
    expect(resolveTrainerScenario({ category: 'crosshair_placement', godot_config: { scenario: 'head_height' } })).toBe('head_height')
  })
  it('has no trainer drill for utility, economy or comms', () => {
    for (const category of ['utility_usage', 'economy', 'communication']) {
      expect(isNonTrainerCategory(category)).toBe(true)
      expect(resolveTrainerScenario({ category, trainer_scenario: null, godot_config: null })).toBeNull()
      // Older API responses guessed godot_config.scenario from the category
      expect(resolveTrainerScenario({ category, godot_config: { scenario: 'flick' } })).toBeNull()
    }
  })
  it('lets an explicit coach scenario win', () => {
    expect(resolveTrainerScenario({ category: 'utility_usage', trainer_scenario: 'tracking' })).toBe('tracking')
    expect(resolveTrainerScenario({ category: 'positioning', trainer_scenario: 'strafe_aim' })).toBe('strafe_aim')
  })
  it('never falls back to Flick', () => {
    expect(resolveTrainerScenario({})).toBeNull()
    expect(resolveTrainerScenario({ category: 'agent_specific', trainer_scenario: 'not_a_drill' })).toBeNull()
  })
})

describe('beta drills', () => {
  it('are registered, launchable and never auto-picked', async () => {
    const { BETA_SCENARIO_KEYS, RADAR_SCENARIO_KEYS, TRAINER_SCENARIO_KEYS, isBetaScenario, trainerScenarioDef } = await import('./trainer-scenarios')
    const beta = ['hold_angle', 'jiggle_peek', 'trade_window', 'stay_tradable', 'clear_site', 'flash_swing', 'operator_hold', 'defuse_decision', 'retake_crossfire', 'angle_route', 'spray_control']
    expect(BETA_SCENARIO_KEYS).toEqual(beta)
    for (const key of beta) {
      expect(TRAINER_SCENARIO_KEYS).toContain(key)
      expect(isBetaScenario(key)).toBe(true)
      // Spray Control is an aim drill; the other beta drills are duels.
      expect(trainerScenarioDef(key)).toMatchObject({ uiGroup: key === 'spray_control' ? 'aim' : 'duel', radar: false, beta: true })
      expect(RADAR_SCENARIO_KEYS).not.toContain(key)
    }
    expect(isBetaScenario('flick')).toBe(false)
    // A coach-picked beta drill is still honoured if sent explicitly; categories never resolve to one.
    expect(resolveTrainerScenario({ category: 'positioning' })).toBeNull()
    expect(resolveTrainerScenario({ trainer_scenario: 'clear_site' })).toBe('clear_site')
  })
  it('hides Valorant-only drills from other games’ pickers but still resolves them by key', async () => {
    const { isScenarioForGame, trainerScenariosForGame, trainerScenarioDef } = await import('./trainer-scenarios')
    const valorantOnly = ['flash_swing', 'operator_hold', 'defuse_decision', 'retake_crossfire']
    for (const key of valorantOnly) {
      expect(trainerScenarioDef(key)?.games).toEqual(['valorant'])
      expect(isScenarioForGame(key, 'valorant')).toBe(true)
      expect(isScenarioForGame(key, 'cs2')).toBe(false)
      expect(isScenarioForGame(key, 'deadlock')).toBe(false)
    }
    const cs2Keys = trainerScenariosForGame('cs2').map(s => s.key)
    expect(cs2Keys).toContain('hold_angle')
    expect(cs2Keys).toContain('flick')
    for (const key of valorantOnly) expect(cs2Keys).not.toContain(key)
    expect(trainerScenariosForGame('valorant').map(s => s.key)).toEqual(expect.arrayContaining(valorantOnly))
  })

  it('hides Head Height for Deadlock and keeps Strafe Aim Valorant-only, as on the API', async () => {
    const { isScenarioForGame } = await import('./trainer-scenarios')
    expect(isScenarioForGame('head_height', 'valorant')).toBe(true)
    expect(isScenarioForGame('head_height', 'cs2')).toBe(true)
    expect(isScenarioForGame('head_height', 'deadlock')).toBe(false)
    // Strafe Aim's counter-strafe model is fitted to Valorant movement; CS2 waits until its movement is measured.
    expect(isScenarioForGame('strafe_aim', 'valorant')).toBe(true)
    expect(isScenarioForGame('strafe_aim', 'cs2')).toBe(false)
    expect(isScenarioForGame('strafe_aim', 'deadlock')).toBe(false)
    expect(isScenarioForGame('strafe_track', 'deadlock')).toBe(true)
  })
})

describe('drills that need a newer trainer', () => {
  it('Angle Route is offered and launched only with trainer 1.19.0 or newer', async () => {
    const { trainerHasScenario, isBundledScenario, isScenarioForGame, trainerScenariosForGame, LAUNCHABLE_SCENARIO_KEYS, trainerScenarioDef } = await import('./trainer-scenarios')
    const trainerPin = (await import('../../trainer-version.json')).default
    expect(['1.18.0', '1.18.9', 'not a version'].map(v => trainerHasScenario(v, 'angle_route'))).toEqual([false, false, false])
    expect(['1.19.0', 'v1.19.0', '1.20.1', '2.0.0'].map(v => trainerHasScenario(v, 'angle_route'))).toEqual([true, true, true, true])
    expect(trainerHasScenario('1.12.0', 'flick')).toBe(true)
    // Stay Tradable (Trade Window's other side) is in the trainer after 1.25.0: never offered on 1.25.0.
    expect(['1.25.0', '1.25.9'].map(v => trainerHasScenario(v, 'stay_tradable'))).toEqual([false, false])
    expect(trainerHasScenario('1.26.0', 'stay_tradable')).toBe(true)
    const bundled = trainerHasScenario(trainerPin.version, 'angle_route')
    expect(isBundledScenario('angle_route')).toBe(bundled)
    expect(LAUNCHABLE_SCENARIO_KEYS.includes('angle_route')).toBe(bundled)
    for (const game of ['valorant', 'cs2']) {
      expect(isScenarioForGame('angle_route', game)).toBe(bundled)
      expect(trainerScenariosForGame(game).some(s => s.key === 'angle_route')).toBe(bundled)
    }
    expect(isScenarioForGame('angle_route', 'deadlock')).toBe(false)
    // Runs from any build still get a name.
    expect(trainerScenarioDef('angle_route')?.label).toBe('Angle Route')
  })
})

describe('retired drills', () => {
  it('stay launchable and resolvable for history but leave the drill pickers', async () => {
    const real = (await import('./trainer-scenarios.manifest.json')).default
    vi.resetModules()
    vi.doMock('./trainer-scenarios.manifest.json', () => ({
      default: { ...real, scenarios: real.scenarios.map(s => (s.key === 'microflick' ? { ...s, retired: true } : s)) },
    }))
    try {
      const lib = await import('./trainer-scenarios')
      expect(lib.trainerScenarioDef('microflick')?.retired).toBe(true)
      expect(lib.LAUNCHABLE_SCENARIO_KEYS).toContain('microflick')
      expect(lib.trainerScenariosForGame('valorant').map(s => s.key)).not.toContain('microflick')
      expect(lib.trainerScenariosForGame('valorant').map(s => s.key)).toContain('flick')
    } finally {
      vi.doUnmock('./trainer-scenarios.manifest.json')
      vi.resetModules()
    }
  })

  it('none are retired in the bundled list', async () => {
    const { TRAINER_SCENARIOS } = await import('./trainer-scenarios')
    expect(TRAINER_SCENARIOS.filter(s => s.retired)).toEqual([])
  })
})

describe('drill list contract (API manifest)', () => {
  it('has desktop copy for every API drill and no drill the API does not list', async () => {
    const { TRAINER_MANIFEST, DRILL_COPY, TRAINER_SCENARIO_KEYS, RERUN_SCENARIO_KEY } = await import('./trainer-scenarios')
    // "Rerun this death" is launched from a death only (unlisted in the API), never from a picker: no catalogue copy.
    const apiKeys = TRAINER_MANIFEST.scenarios.map(s => s.key).filter(k => k !== RERUN_SCENARIO_KEY)
    expect(TRAINER_MANIFEST.version).toBe(1)
    expect(Object.keys(DRILL_COPY).sort()).toEqual([...apiKeys].sort())
    expect(TRAINER_SCENARIO_KEYS).toEqual(apiKeys)
  })
  it('takes labels, groups and flags from the manifest only', async () => {
    const { TRAINER_MANIFEST, trainerScenarioDef, RERUN_SCENARIO_KEY } = await import('./trainer-scenarios')
    for (const s of TRAINER_MANIFEST.scenarios.filter(r => r.key !== RERUN_SCENARIO_KEY)) {
      const def = trainerScenarioDef(s.key)
      expect(def).toMatchObject({ label: s.label, uiGroup: s.ui_group, radar: s.radar, vodCategories: s.categories })
      expect(!!def?.beta).toBe(s.beta)
      expect(def?.games ?? null).toEqual(s.games)
      expect(['aim', 'reaction', 'precision', 'duel']).toContain(s.ui_group)
    }
  })
})

describe('drillDisplayName', () => {
  it('shows the display name, never the internal id', async () => {
    const { drillDisplayName, trainerScenarioDef } = await import('./trainer-scenarios')
    expect(drillDisplayName('flick')).toBe(trainerScenarioDef('flick')!.label)
    expect(drillDisplayName('flick')).not.toBe('flick')
    expect(drillDisplayName('some_new_drill')).toBe('Some New Drill')
  })
})

describe('drill roles (the recommended list, 4 Dec 2026)', () => {
  it('reads each drill\'s role from the bundled API manifest', async () => {
    const { trainerScenarioRole } = await import('./trainer-scenarios')
    expect(['microflick', 'strafe_track', 'gridshot', 'head_height'].map(trainerScenarioRole)).toEqual(['recommended', 'recommended', 'recommended', 'recommended'])
    expect(['sixshot', 'angle_clearing'].map(trainerScenarioRole)).toEqual(['variant', 'variant'])
    expect(['flick', 'switching', 'duel', 'strafe_aim'].map(trainerScenarioRole)).toEqual(['free_play', 'free_play', 'free_play', 'free_play'])
    expect(['tracking', 'microadjust', 'distance_switching'].map(trainerScenarioRole)).toEqual(['unlisted', 'unlisted', 'unlisted'])
    expect(trainerScenarioRole('hold_angle')).toBe('beta')
  })
})
