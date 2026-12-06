import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { aiAnalysedLabel, gamesCheckedLabel, localStorageBytes, recordingsWaiting } from './count-defs'

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

describe('count definitions', () => {
  it('names checked games and AI-analysed matches differently', () => {
    expect(gamesCheckedLabel(1)).toBe('1 game checked')
    expect(gamesCheckedLabel(276)).toBe('276 games checked')
    expect(aiAnalysedLabel(1)).toBe('1 AI-analysed')
    expect(aiAnalysedLabel(3, true)).toBe('3 AI-analysed matches')
  })
  it('counts recordings waiting for one game only', () => {
    const recs = [{ game: 'valorant', act: true }, { game: 'valorant', act: false }, { game: 'cs2', act: true }]
    expect(recordingsWaiting(recs, 'valorant', r => r.act)).toHaveLength(1)
    expect(recordingsWaiting(recs, 'all', r => r.act)).toHaveLength(2)
  })
  it('uses the full on-this-PC total (videos + clips), as Settings does', () => {
    expect(localStorageBytes({ bytes: 118, recordingsBytes: 86 } as { bytes: number })).toBe(118)
    expect(localStorageBytes(null)).toBe(0)
  })
})

describe('every surface reads the same definition', () => {
  it('local storage: Matches and Settings', () => {
    expect(src('components/v3/matches/useFootageLibrary.ts')).toMatch(/recordingsBytes\.value = localStorageBytes\(usage\)/)
    expect(src('composables/useSettings.ts')).toMatch(/storageBytes\.value = localStorageBytes\(usage\)/)
  })
  it('recordings waiting: Home uses the game-scoped count and opens Matches → Action required', () => {
    const home = src('views/v3/HomeV3.vue')
    expect(home).toMatch(/recordingsWaiting\(d\.pendingRecordings\.value, d\.primaryGame\.value\)/)
    expect(home).toContain("status: 'action_required'")
    expect(src('lib/recording-library.ts')).toMatch(/chip === 'action_required'\) return recordingNeedsUserAction/)
  })
  it('checked / analysed: Progress header and Playstyle use the shared labels', () => {
    expect(src('components/v3/progress/progress-counts.ts')).toMatch(/gamesCheckedLabel\(checkedGames\)/)
    expect(src('components/v3/progress/playstyle.ts')).toMatch(/gamesCheckedLabel\(total\)/)
    expect(src('views/v3/SquadV3.vue')).toContain('AI analyses (all games, all time)')
  })
})
