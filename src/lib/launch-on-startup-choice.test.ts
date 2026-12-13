import { describe, expect, it } from 'vitest'
import { LAUNCH_ON_STARTUP_SETUP_DEFAULT, initialLaunchOnStartupChoice, launchOnStartupChoicePatch } from './launch-on-startup-choice'

describe('launch on startup choice', () => {
  it('is not pre-selected in setup, matching the Settings default (off)', () => {
    expect(LAUNCH_ON_STARTUP_SETUP_DEFAULT).toBe(false)
    expect(initialLaunchOnStartupChoice(null)).toBe(LAUNCH_ON_STARTUP_SETUP_DEFAULT)
    expect(initialLaunchOnStartupChoice({ launchOnStartup: false })).toBe(LAUNCH_ON_STARTUP_SETUP_DEFAULT)
  })
  it('shows the saved answer once the player has answered', () => {
    expect(initialLaunchOnStartupChoice({ launchOnStartup: false, launchOnStartupPromptAnswered: true })).toBe(false)
    expect(initialLaunchOnStartupChoice({ launchOnStartup: true, launchOnStartupPromptAnswered: true })).toBe(true)
  })
  it('stores the answer so setup never asks again', () => {
    expect(launchOnStartupChoicePatch(true)).toEqual({ launchOnStartup: true, launchOnStartupPromptAnswered: true })
    expect(launchOnStartupChoicePatch(false)).toEqual({ launchOnStartup: false, launchOnStartupPromptAnswered: true })
  })
})
