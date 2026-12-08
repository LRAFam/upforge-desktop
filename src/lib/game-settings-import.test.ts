import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { parseRiotUserSettings, parseVcfgConvars, readValorantSettings, readValveSettings } from './game-settings-import'
import { cmPer360, convertSensitivity } from './sens-converter'

const FIXTURES = path.join(__dirname, '..', '..', 'electron', 'main', '__fixtures__', 'game-settings')
const fixture = (p: string) => fs.readFileSync(path.join(FIXTURES, p), 'utf-8')

describe('readValorantSettings', () => {
  it('reads sensitivity, scoped multiplier and the crosshair profile in use', () => {
    const s = readValorantSettings(fixture('LocalAppData/VALORANT/Saved/Config/aaaa1111-eu/Windows/RiotUserSettings.ini'))
    expect(s.sensitivity).toBe(0.375)
    expect(s.scopedMultiplier).toBe(0.9)
    expect(s.adsMultiplier).toBe(1)
    expect(s.crosshairName).toBe('Main')
    expect(s.notes).toEqual([])
    // currentProfile 1 uses its custom colour FF8040, not the cyan slot and not profile 0's white
    expect(s.crosshair).toMatchObject({
      colorIndex: 6, customColor: 'FF8040',
      shadowShow: true, outlineThickness: 2, outlineOpacity: 0.75,
      dotShow: true, dotSize: 3, dotOpacity: 1,
      innerShow: true, innerThickness: 2, innerLength: 5, innerOffset: 2, innerOpacity: 1,
      outerShow: false,
    })
  })

  it('reads older files with flat crosshair keys and asks for a missing sensitivity', () => {
    const s = readValorantSettings(fixture('LocalAppData/VALORANT/Saved/Config/bbbb2222-na/Windows/RiotUserSettings.ini'))
    expect(s.sensitivity).toBeNull()
    expect(s.notes[0]).toMatch(/Type it in/)
    expect(s.scopedMultiplier).toBe(1)
    expect(s.crosshair).toMatchObject({ colorIndex: 5, dotShow: true, innerLength: 4, innerThickness: 2, innerOffset: 3 })
  })

  it('maps Valorant colour slots onto the same swatches as crosshair codes', () => {
    const data = JSON.stringify(JSON.stringify({ currentProfile: 0, profiles: [{ primary: { color: { r: 0, g: 255, b: 0, a: 255 }, bUseCustomColor: false } }] }))
    const s = readValorantSettings(`[Settings]\nEAresStringSettingName::SavedCrosshairProfileData=${data}\n`)
    expect(s.crosshair?.colorIndex).toBe(1)
  })

  it('survives broken or empty files', () => {
    const s = readValorantSettings('[Settings]\nEAresFloatSettingName::MouseSensitivity=abc\nEAresStringSettingName::SavedCrosshairProfileData="{not json"\n')
    expect(s.sensitivity).toBeNull()
    expect(s.crosshair).toBeNull()
    expect(readValorantSettings('').crosshair).toBeNull()
  })

  it('drops the setting-type prefix from keys', () => {
    expect(parseRiotUserSettings('[Settings]\r\nEAresFloatSettingName::MouseSensitivity=0.4\r\n')).toEqual({ MouseSensitivity: '0.4' })
  })
})

describe('readValveSettings', () => {
  it('reads CS2 sensitivity', () => {
    const s = readValveSettings(fixture('Steam/userdata/11111111/730/local/cfg/cs2_user_convars_0_slot0.vcfg'), 'cs2')
    expect(s).toMatchObject({ game: 'cs2', sensitivity: 1.2, crosshair: null, notes: [] })
  })

  it('folds a changed CS2 m_yaw into the sensitivity', () => {
    const s = readValveSettings('"config"\n{\n\t"convars"\n\t{\n\t\t"m_yaw"\t\t"0.044000"\n\t\t"sensitivity"\t\t"1.000000"\n\t}\n}\n', 'cs2')
    expect(s.sensitivity).toBe(2)
    expect(s.notes[0]).toMatch(/m_yaw/)
  })

  it('ignores convars it does not use and keys in any case', () => {
    expect(parseVcfgConvars('"Sensitivity"  "3"\n"fps_max" "0"')).toEqual({ sensitivity: '3', fps_max: '0' })
    expect(readValveSettings('', 'deadlock').sensitivity).toBeNull()
  })
})

describe('sens converter', () => {
  it('CS2 1.2 @ 800 DPI is Valorant 0.377 @ 800 DPI and the same cm/360', () => {
    const val = convertSensitivity(1.2, 'cs2', 800, 'valorant', 800)
    expect(val).toBe(0.377)
    expect(cmPer360(1.2, 'cs2', 800)).toBe(43.3)
    expect(cmPer360(val!, 'valorant', 800)).toBe(43.3)
  })

  it('accounts for a DPI change', () => {
    expect(convertSensitivity(0.4, 'valorant', 800, 'valorant', 1600)).toBe(0.2)
    expect(convertSensitivity(5, 'overwatch2', 800, 'apex', 800)).toBe(1.5)
  })

  it('refuses inputs that cannot turn the camera', () => {
    expect(convertSensitivity(0, 'cs2', 800, 'valorant', 800)).toBeNull()
    expect(convertSensitivity(1, 'cs2', NaN, 'valorant', 800)).toBeNull()
    expect(cmPer360(1, 'cs2', 0)).toBeNull()
  })
})
