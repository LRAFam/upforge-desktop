import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import type OBSWebSocket from 'obs-websocket-js'
import path from 'path'

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn() } }))
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), isPackaged: false } }))

import {
  GAME_AUDIO_TRACK,
  REC_TRACKS_DEFAULT,
  REC_TRACKS_GAME_ONLY,
  applyObsAudioRouting,
  buildObsAudioRoutingPlan,
  readAudioRestoreList,
  readObsAudioInputs,
  needsGameOnlyUndo,
  resolveRecordingAudioMode,
  restoreObsAudioRouting,
  writeAudioRestoreList,
  type ObsAudioInput,
} from './obs-audio-routing'

const ALL = { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true }
const inputs: ObsAudioInput[] = [
  { inputName: 'Desktop Audio', tracks: { ...ALL } },
  { inputName: 'Mic/Aux', tracks: { ...ALL } },
  { inputName: 'Discord', tracks: { ...ALL, 6: false } },
  { inputName: 'Webcam', tracks: null },
  { inputName: 'UpForge Capture', tracks: { ...ALL } },
]

function plan(mode: 'game' | 'voice' | 'off', platform: NodeJS.Platform = 'win32', obsStudioVersion = '30.2.3') {
  return buildObsAudioRoutingPlan({ mode, platform, obsStudioVersion, inputs })
}

describe('resolveRecordingAudioMode', () => {
  it('is off by default: no audio routing at all, OBS sound stays as it was', () => {
    expect(resolveRecordingAudioMode({})).toBeNull()
    expect(resolveRecordingAudioMode({ gameSoundOnly: false })).toBeNull()
  })
  it('records game sound only when the player opts in', () => {
    expect(resolveRecordingAudioMode({ gameSoundOnly: true })).toBe('game')
  })
})

describe('needsGameOnlyUndo', () => {
  it('only when UpForge\'s profile still records the game-only track', () => {
    expect(needsGameOnlyUndo('32')).toBe(true)
    expect(needsGameOnlyUndo('1')).toBe(false)
    expect(needsGameOnlyUndo(null)).toBe(false)
    expect(needsGameOnlyUndo(undefined)).toBe(false)
  })
})

describe('buildObsAudioRoutingPlan', () => {
  it('game mode: record track 6 only, UpForge capture alone on it with Capture Audio on', () => {
    const p = plan('game')
    expect(GAME_AUDIO_TRACK).toBe(6)
    expect(p.recTracks).toBe(REC_TRACKS_GAME_ONLY)
    expect(REC_TRACKS_GAME_ONLY).toBe('32')
    expect(p.gameOnly).toBe(true)
    expect(p.captureChanges).toEqual([{
      inputName: 'UpForge Capture',
      captureAudio: true,
      tracks: { 1: false, 2: false, 3: false, 4: false, 5: false, 6: true },
    }])
    // Only player sources that are on track 6 are touched; sources without sound are skipped.
    expect(p.clearGameTrack).toEqual(['Desktop Audio', 'Mic/Aux'])
  })

  it('never puts UpForge capture sound on track 1 (no doubled game sound in streams)', () => {
    for (const mode of ['game', 'voice', 'off'] as const) {
      for (const change of plan(mode).captureChanges) expect(change.tracks['1']).toBe(false)
    }
  })

  it('voice mode: old behaviour, track 1 mix, nothing of the player changed', () => {
    const p = plan('voice')
    expect(p.recTracks).toBe(REC_TRACKS_DEFAULT)
    expect(p.clearGameTrack).toEqual([])
    expect(p.captureChanges[0]).toMatchObject({ captureAudio: false })
    expect(p.gameOnly).toBe(false)
  })

  it('off mode: records an empty track 6', () => {
    const p = plan('off')
    expect(p.recTracks).toBe(REC_TRACKS_GAME_ONLY)
    expect(p.captureChanges[0]).toMatchObject({ captureAudio: false })
    expect(Object.values(p.captureChanges[0]!.tracks).every(v => v === false)).toBe(true)
    expect(p.clearGameTrack).toEqual(['Desktop Audio', 'Mic/Aux'])
  })

  it('macOS: game-only is not possible, so nothing changes', () => {
    const p = plan('game', 'darwin')
    expect(p).toMatchObject({ recTracks: null, captureChanges: [], clearGameTrack: [], reason: 'unsupported_platform', gameOnly: false })
    // The audio switch still works on macOS.
    expect(plan('off', 'darwin').recTracks).toBe(REC_TRACKS_GAME_ONLY)
  })

  it('OBS older than 28 (no RecTracks / Capture Audio): nothing changes', () => {
    for (const version of ['27.2.4', '', 'garbage']) {
      const p = plan('game', 'win32', version)
      expect(p).toMatchObject({ recTracks: null, captureChanges: [], clearGameTrack: [], reason: 'old_obs' })
    }
  })
})

type Call = [string, Record<string, unknown> | undefined]
function fakeObs(handlers: Record<string, (data?: Record<string, unknown>) => unknown> = {}) {
  const calls: Call[] = []
  return {
    calls,
    call: vi.fn(async (type: string, data?: Record<string, unknown>) => {
      calls.push([type, data])
      const h = handlers[type]
      return h ? h(data) : {}
    }),
  } as unknown as Pick<OBSWebSocket, 'call'> & { calls: Call[] }
}

describe('applyObsAudioRouting', () => {
  it('takes player sources off track 6 before the profile records track 6', async () => {
    const obs = fakeObs()
    const res = await applyObsAudioRouting(obs, plan('game'))
    expect(res.cleared).toEqual(['Desktop Audio', 'Mic/Aux'])
    expect(res.mayIncludeVoice).toBe(false)
    expect(obs.calls).toEqual([
      ['SetInputAudioTracks', { inputName: 'Desktop Audio', inputAudioTracks: { 6: false } }],
      ['SetInputAudioTracks', { inputName: 'Mic/Aux', inputAudioTracks: { 6: false } }],
      ['SetInputSettings', { inputName: 'UpForge Capture', inputSettings: { capture_audio: true }, overlay: true }],
      ['SetInputAudioTracks', { inputName: 'UpForge Capture', inputAudioTracks: { 1: false, 2: false, 3: false, 4: false, 5: false, 6: true } }],
      ['SetProfileParameter', { parameterCategory: 'SimpleOutput', parameterName: 'RecTracks', parameterValue: '32' }],
    ])
    // Track 1 of a player source is never written.
    for (const [, data] of obs.calls) {
      const tracks = data?.inputAudioTracks as Record<string, boolean> | undefined
      if (tracks && data?.inputName !== 'UpForge Capture') expect(Object.keys(tracks)).toEqual(['6'])
    }
  })

  it('falls back to track 1 when a source refuses to leave track 6 (game sound kept, flagged)', async () => {
    const obs = fakeObs({
      SetInputAudioTracks: (d) => { if (d?.inputName === 'Mic/Aux') throw new Error('nope') },
    })
    const res = await applyObsAudioRouting(obs, plan('game'))
    expect(res.cleared).toEqual(['Desktop Audio'])
    expect(res.mayIncludeVoice).toBe(true)
    expect(obs.calls.at(-1)).toEqual(['SetProfileParameter', { parameterCategory: 'SimpleOutput', parameterName: 'RecTracks', parameterValue: '1' }])
  })

  it('leaves OBS alone when the plan changes nothing', async () => {
    const obs = fakeObs()
    const res = await applyObsAudioRouting(obs, plan('game', 'darwin'))
    expect(obs.calls).toEqual([])
    expect(res.mayIncludeVoice).toBe(true)
  })
})

describe('readObsAudioInputs', () => {
  it('lists every input and marks sources without sound', async () => {
    const obs = fakeObs({
      GetInputList: () => ({ inputs: [{ inputName: 'Mic/Aux' }, { inputName: 'Image' }] }),
      GetInputAudioTracks: (d) => {
        if (d?.inputName === 'Image') throw Object.assign(new Error('no audio'), { code: 604 })
        return { inputAudioTracks: ALL }
      },
    })
    expect(await readObsAudioInputs(obs)).toEqual([
      { inputName: 'Mic/Aux', tracks: ALL },
      { inputName: 'Image', tracks: null },
    ])
  })
})

describe('restore', () => {
  let dir: string
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-audio-restore-')) })
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

  it('puts track 6 back and keeps only what OBS refused; deleted sources count as done', async () => {
    const obs = fakeObs({
      SetInputAudioTracks: (d) => {
        if (d?.inputName === 'Gone') throw Object.assign(new Error('missing'), { code: 600 })
        if (d?.inputName === 'Stuck') throw new Error('busy')
      },
    })
    const remaining = await restoreObsAudioRouting(obs, ['Mic/Aux', 'Gone', 'Stuck'])
    expect(remaining).toEqual(['Stuck'])
    expect(obs.calls[0]).toEqual(['SetInputAudioTracks', { inputName: 'Mic/Aux', inputAudioTracks: { 6: true } }])
  })

  it('persists the restore list across restarts and removes it when empty', () => {
    const file = path.join(dir, 'obs-audio-restore.json')
    expect(readAudioRestoreList(file)).toEqual([])
    writeAudioRestoreList(file, ['Mic/Aux', 'Desktop Audio', 'Mic/Aux'])
    expect(readAudioRestoreList(file)).toEqual(['Mic/Aux', 'Desktop Audio'])
    writeAudioRestoreList(file, [])
    expect(fs.existsSync(file)).toBe(false)
  })
})
