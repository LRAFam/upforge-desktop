import { describe, expect, it } from 'vitest'
import { killSourceImage, killSourceLabel, resolveKillSourceFields } from './match-kill-display'
import { getWeaponImage } from './valorant'

describe('match-kill-display', () => {
  it('names Warden and Bandit, and an unknown gun is never blank', () => {
    const kill = (damageItem: string, weapon: string | null = null) => ({ weapon, killerAgent: 'Jett', finishingDamage: { damageType: 'Weapon', damageItem } })
    const WARDEN = '8db0a1bf-4a50-832a-4566-faaaa6d250ca'
    expect(killSourceLabel(kill(WARDEN))).toBe('Warden')
    expect(killSourceLabel(kill('410B2E0B-4CEB-1321-1727-20858F7F3477'))).toBe('Bandit')
    expect(killSourceImage(kill(WARDEN), getWeaponImage)).toContain(WARDEN)
    expect(killSourceLabel(kill('00000000-0000-0000-0000-000000000001'))).toBe('Unknown gun')
    // saved as unknown by an older build, known now
    expect(killSourceLabel(kill(WARDEN, 'Unknown gun'))).toBe('Warden')
  })

  it('resolves Chamber Tour de Force by ability name', () => {
    const resolved = resolveKillSourceFields({
      weapon: 'Tour de Force',
      killerAgent: 'Chamber',
    })
    expect(resolved.abilityName?.toLowerCase()).toContain('tour')
    const icon = killSourceImage(
      { weapon: 'Tour de Force', killerAgent: 'Chamber' },
      () => '',
    )
    expect(icon).toContain('Tour_De_Force')
  })

  it('uses ultimate slot from finishingDamage when weapon is generic Ability', () => {
    const resolved = resolveKillSourceFields({
      weapon: 'Ability',
      killerAgent: 'Chamber',
      finishingDamage: { damageType: 'Ultimate', damageItem: 'Ultimate' },
    })
    expect(resolved.abilitySlot).toBe('ultimate')
    const icon = killSourceImage(
      {
        weapon: 'Ability',
        killerAgent: 'Chamber',
        abilitySlot: resolved.abilitySlot,
        finishingDamage: { damageType: 'Ultimate', damageItem: 'Ultimate' },
      },
      () => '',
    )
    expect(icon).toContain('Tour_De_Force')
  })

  it('does not default Chamber ability kills to Rendezvous when slot is ultimate', () => {
    const icon = killSourceImage(
      {
        weapon: 'Ultimate',
        killerAgent: 'Chamber',
        abilitySlot: 'ultimate',
      },
      () => '',
    )
    expect(icon).not.toContain('Rendezvous')
    expect(icon).toContain('Tour_De_Force')
  })
})
