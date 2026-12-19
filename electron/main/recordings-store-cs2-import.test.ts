import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const runtime = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root, getAppPath: () => runtime.root, isPackaged: false } }))
vi.mock('./vod-compressor', () => ({
  recordingPathVariants: (value: string) => [value],
  sourcePathForCompressed: () => null,
  deleteLocalRecordingFiles: vi.fn(),
}))

import { RecordingsStore, type NewRecording } from './recordings-store'
import { cs2ImportNeeded, planCs2DemoImport } from './cs2-recent-demo-import'
import { cs2StartingReportMatches } from './cs2-starting-report'

beforeEach(() => { runtime.root = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-cs2-import-')) })
afterEach(() => { fs.rmSync(runtime.root, { recursive: true, force: true }) })

const timeline = (matchId: string) => ({
  game: 'cs2',
  matchId,
  map: 'de_mirage',
  gameMode: 'COMPETITIVE',
  match_stats: { player_stats: { kills: 18, deaths: 14 } },
  finalStats: { won: true },
}) as never

/** Same shape main-startup.ts saves for a match read from Steam (no file, stats only). */
function importSteamMatch(store: RecordingsStore, matchId: string, atSec: number) {
  const saved = store.add({
    path: '', clipsOnly: true, clipOnlyReason: 'demo_import', clipCount: 0,
    riotName: 'SamplePlayer', riotTag: '', game: 'cs2', map: 'de_mirage', agent: null,
    gameMode: 'COMPETITIVE', matchId, timeline: null, captureRecordingStartTime: atSec * 1000,
  } as NewRecording, atSec * 1000)
  store.clearAnalysisPipeline(saved.id)
  store.updateTimeline(saved.id, timeline(matchId))
  return saved
}

describe('RecordingsStore.getCs2Matches', () => {
  it('counts matches read from Steam, which getAll() hides', () => {
    const store = new RecordingsStore()
    importSteamMatch(store, '3001', 1_700_000_000)
    importSteamMatch(store, '3002', 1_700_010_000)
    importSteamMatch(store, '3003', 1_700_020_000)

    expect(store.getAll()).toHaveLength(0)
    expect(store.getCs2Matches().map(r => r.matchId)).toEqual(['3003', '3002', '3001'])
    // Three imported matches build the starting report and stop further imports.
    expect(cs2StartingReportMatches(store.getCs2Matches())).toHaveLength(3)
    expect(cs2ImportNeeded(store.getCs2Matches())).toBe(false)
  })

  it('lets the next import skip matches it already read', () => {
    const store = new RecordingsStore()
    importSteamMatch(store, '3001', 1_700_000_000)
    const listed = [
      { matchId: '3001', matchTimeSec: 1_700_000_000, mapName: 'de_mirage', gameMode: 'COMPETITIVE' },
      { matchId: '3004', matchTimeSec: 1_700_500_000, mapName: 'de_inferno', gameMode: 'COMPETITIVE' },
    ] as never[]
    expect(planCs2DemoImport(listed, store.getCs2Matches()).map(m => (m as { matchId: string }).matchId)).toEqual(['3004'])
  })

  it('keeps recorded CS2 matches and leaves other games out', () => {
    const store = new RecordingsStore()
    const file = path.join(runtime.root, 'cs2.mp4')
    fs.writeFileSync(file, 'recording')
    store.add({ path: file, game: 'cs2', riotName: 'SamplePlayer', riotTag: '', map: 'de_nuke', agent: null, gameMode: 'COMPETITIVE', timeline: null } as NewRecording)
    const val = path.join(runtime.root, 'val.mp4')
    fs.writeFileSync(val, 'recording')
    store.add({ path: val, game: 'valorant', riotName: 'SamplePlayer', riotTag: '0001', map: 'Bind', agent: 'Jett', gameMode: 'competitive', timeline: null } as NewRecording)
    importSteamMatch(store, '3001', 1_600_000_000)

    expect(store.getCs2Matches().map(r => r.map)).toEqual(['de_nuke', 'de_mirage'])
  })
})
