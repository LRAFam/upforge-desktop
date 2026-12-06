import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { planWithFocusDrill } from './practice-v3'

const plan = [
  { phase: 'warmup', scenario: 'strafe_track', difficulty: 'easy' },
  { phase: 'focus', scenario: 'gridshot', difficulty: 'medium' },
  { phase: 'cooldown', scenario: 'tracking', difficulty: 'easy' },
]

describe('guided session starts the drill the hero shows', () => {
  it('swaps only the focus step, keeping its settings', () => {
    expect(planWithFocusDrill(plan, 'microflick')).toEqual([
      plan[0], { phase: 'focus', scenario: 'microflick', difficulty: 'medium' }, plan[2],
    ])
  })
  it('leaves the plan alone with no drill or no focus step', () => {
    expect(planWithFocusDrill(plan, null)).toEqual(plan)
    expect(planWithFocusDrill([plan[0]], 'microflick')).toEqual([plan[0]])
  })
  it('the hero passes its drill to the session and Drills lists the same pick', () => {
    const src = readFileSync(new URL('../../../views/v3/PracticeV3.vue', import.meta.url), 'utf8')
    expect(src).toContain("emit('start-session', nextDrill.scenario ?? undefined)")
    expect(src).toContain("emit('start-session', focusDrills[0]?.scenario)")
    expect(src).toMatch(/const leads = heroKind\.value !== 'empty'/)
    const hub = readFileSync(new URL('../../../views/TrainingHubView.vue', import.meta.url), 'utf8')
    expect(hub).toContain('planWithFocusDrill(steps,')
  })
})
