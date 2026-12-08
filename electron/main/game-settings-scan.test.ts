import path from 'path'
import { describe, expect, it } from 'vitest'
import { nodeScanFs, scanGameSettings, type ScanFs } from './game-settings-scan'

const FIXTURES = path.join(__dirname, '__fixtures__', 'game-settings')
const ROOTS = { localAppData: path.join(FIXTURES, 'LocalAppData'), steamPath: path.join(FIXTURES, 'Steam') }

/** The fixture files, with modified times set by account folder (git does not keep them). */
function fixtureFs(mtimes: Record<string, number>): ScanFs & { reads: string[] } {
  const reads: string[] = []
  return {
    reads,
    readdir: dir => nodeScanFs.readdir(dir),
    fileMtimeMs(file) {
      if (nodeScanFs.fileMtimeMs(file) === null) return null
      const hit = Object.entries(mtimes).find(([part]) => file.includes(part))
      return hit ? hit[1] : 1
    },
    readText(file) {
      reads.push(file)
      return nodeScanFs.readText(file)
    },
  }
}

describe('scanGameSettings', () => {
  it('reads the most recently saved Valorant account and only that file', () => {
    const scanFs = fixtureFs({ 'aaaa1111-eu': 2_000, 'bbbb2222-na': 1_000 })
    const [val] = scanGameSettings({ ...ROOTS, steamPath: null }, scanFs)
    expect(val.game).toBe('valorant')
    expect(val.accounts).toBe(2)
    expect(val.sensitivity).toBe(0.375)
    expect(val.scopedMultiplier).toBe(0.9)
    expect(val.crosshairName).toBe('Main')
    expect(val.savedAt).toBe(new Date(2_000).toISOString())
    expect(scanFs.reads).toHaveLength(1)
    expect(scanFs.reads[0]).toContain('aaaa1111-eu')
  })

  it('never treats the machine-wide WindowsClient folder as an account', () => {
    const scanFs = fixtureFs({ WindowsClient: 9_999 })
    const [val] = scanGameSettings({ ...ROOTS, steamPath: null }, scanFs)
    expect(val.accounts).toBe(2)
    expect(scanFs.reads.some(f => f.includes('WindowsClient'))).toBe(false)
  })

  it('reads the newest CS2 account and Deadlock from Steam userdata', () => {
    const found = scanGameSettings({ localAppData: null, steamPath: ROOTS.steamPath }, fixtureFs({ '22222222': 5_000, '11111111': 4_000 }))
    expect(found.map(f => f.game)).toEqual(['cs2', 'deadlock'])
    expect(found[0]).toMatchObject({ sensitivity: 2.5, accounts: 2 })
    expect(found[1]).toMatchObject({ sensitivity: 0.8, accounts: 1 })
  })

  it('finds nothing when the folders are missing (Mac, game never played)', () => {
    expect(scanGameSettings({ localAppData: null, steamPath: null })).toEqual([])
    expect(scanGameSettings({ localAppData: path.join(FIXTURES, 'nope'), steamPath: path.join(FIXTURES, 'nope') })).toEqual([])
  })

  it('leaves out a file it cannot read', () => {
    const scanFs = { ...fixtureFs({}), readText: () => null }
    expect(scanGameSettings(ROOTS, scanFs)).toEqual([])
  })
})
