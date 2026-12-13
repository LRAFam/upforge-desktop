/**
 * Which sound goes into UpForge's own OBS recordings (and so into clips made from them).
 *
 * OBS puts every audio source (Desktop Audio, Mic/Aux, Discord capture, ...) on all six
 * audio tracks by default, and Simple Output records track 1 only. So by default a recording
 * holds game sound, the player's microphone and any voice chat mixed together.
 *
 * Opt-in setting `gameSoundOnly` (off by default; off = OBS sound is left exactly as before,
 * UpForge sends no audio requests). When on ("game"): on Windows with OBS 28+, UpForge's own capture source captures the game
 * window's sound ("Capture Audio") on track 6 only, and the UpForge profile records track 6
 * only. Other sources are taken off track 6 for the match and put back afterwards, so track 1
 * (streams, the player's own recordings) never changes.
 *
 * What cannot be separated: anything the game itself plays. VALORANT's built-in voice chat is
 * played by the game, so teammates' in-game voice is part of the game sound. The player's own
 * microphone and Discord (a separate app) are not.
 *
 * Only UpForge's own profile is changed (RecTracks), and only UpForge's own capture source
 * gets new settings. The one change to the player's sources is the track 6 tick, which is
 * remembered on disk and restored when the match ends (or on the next connect after a crash).
 */

import fs from 'fs'
import path from 'path'
import log from 'electron-log'
import type OBSWebSocket from 'obs-websocket-js'
import { isUpForgeCaptureName } from './obs-setup'
import { parseObsStudioVersion } from './obs-rec-format'

/** The OBS audio track (1-based) UpForge keeps for game-only sound. Rarely used by players. */
export const GAME_AUDIO_TRACK = 6
const GAME_TRACK_KEY = String(GAME_AUDIO_TRACK)
/** SimpleOutput/RecTracks bitmask: track 1 = 1, track 6 = 32. */
export const REC_TRACKS_GAME_ONLY = String(1 << (GAME_AUDIO_TRACK - 1))
export const REC_TRACKS_DEFAULT = '1'

/**
 * - game: game sound only (opt-in `gameSoundOnly`)
 * - voice: everything OBS hears, including the microphone and voice chat (the normal mix).
 *   Used only to undo an earlier opt-in on UpForge's own profile.
 * - off: no sound (plan builder only; not chosen from settings today)
 */
export type RecordingAudioMode = 'game' | 'voice' | 'off'

/**
 * null = the player has not opted in: send no audio requests at all, so OBS records exactly
 * what it did before (unless an earlier opt-in must be undone, see obs-recorder).
 */
export function resolveRecordingAudioMode(config: {
  gameSoundOnly?: boolean
}): RecordingAudioMode | null {
  return config.gameSoundOnly === true ? 'game' : null
}

/** True when UpForge's own profile still records the game-only track from an earlier opt-in. */
export function needsGameOnlyUndo(recTracks: unknown): boolean {
  return recTracks === REC_TRACKS_GAME_ONLY
}

/** SimpleOutput/RecTracks and per-source "Capture Audio" both arrived in OBS 28. */
export function obsSupportsRecTracks(obsStudioVersion: string | null | undefined): boolean {
  const parsed = parseObsStudioVersion(obsStudioVersion)
  return parsed !== null && parsed.major >= 28
}

export interface ObsAudioInput {
  inputName: string
  /** null when the source has no audio (GetInputAudioTracks failed). */
  tracks: Record<string, boolean> | null
}

export interface ObsCaptureAudioChange {
  inputName: string
  captureAudio: boolean
  /** Track ticks to apply to the UpForge capture source (all six keys). */
  tracks: Record<string, boolean>
}

export interface ObsAudioRoutingPlan {
  mode: RecordingAudioMode
  /** True when the recording will hold game sound and nothing else. */
  gameOnly: boolean
  /** Why the requested mode could not be applied (null when it was). */
  reason: 'unsupported_platform' | 'old_obs' | null
  /** SimpleOutput/RecTracks value for the UpForge profile; null = leave it as it is. */
  recTracks: string | null
  captureChanges: ObsCaptureAudioChange[]
  /** Player sources currently on the game track: untick track 6 for the match. */
  clearGameTrack: string[]
}

function onlyTrack(track: number | null): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (let i = 1; i <= 6; i++) out[String(i)] = i === track
  return out
}

/** Pure: decide every OBS request for the chosen audio mode. */
export function buildObsAudioRoutingPlan(input: {
  mode: RecordingAudioMode
  platform: NodeJS.Platform
  obsStudioVersion: string | null | undefined
  inputs: ObsAudioInput[]
}): ObsAudioRoutingPlan {
  const { mode, platform, inputs } = input
  const captureNames = inputs.filter(i => isUpForgeCaptureName(i.inputName)).map(i => i.inputName)
  const playerOnGameTrack = inputs
    .filter(i => !isUpForgeCaptureName(i.inputName) && i.tracks?.[GAME_TRACK_KEY] === true)
    .map(i => i.inputName)

  const unchanged = (reason: ObsAudioRoutingPlan['reason']): ObsAudioRoutingPlan => ({
    mode, gameOnly: false, reason, recTracks: null, captureChanges: [], clearGameTrack: [],
  })

  if (!obsSupportsRecTracks(input.obsStudioVersion)) return unchanged('old_obs')

  if (mode === 'voice') {
    // Old behaviour: record the normal mix on track 1. UpForge's capture adds no sound of its
    // own (Desktop Audio already has the game), so nothing is doubled.
    return {
      mode, gameOnly: false, reason: null, recTracks: REC_TRACKS_DEFAULT,
      captureChanges: captureNames.map(inputName => ({ inputName, captureAudio: false, tracks: onlyTrack(null) })),
      clearGameTrack: [],
    }
  }

  if (mode === 'game' && platform !== 'win32') {
    // macOS window capture cannot capture one app's sound, so game-only is not possible there.
    return unchanged('unsupported_platform')
  }

  // game or off: record track 6 only, with nothing but (for game) UpForge's capture on it.
  const captureAudio = mode === 'game'
  return {
    mode,
    gameOnly: captureAudio,
    reason: null,
    recTracks: REC_TRACKS_GAME_ONLY,
    captureChanges: captureNames.map(inputName => ({
      inputName,
      captureAudio,
      tracks: onlyTrack(captureAudio ? GAME_AUDIO_TRACK : null),
    })),
    clearGameTrack: playerOnGameTrack,
  }
}

type ObsCaller = Pick<OBSWebSocket, 'call'>

/** Every OBS input with its audio track ticks (null for sources without sound). */
export async function readObsAudioInputs(obs: ObsCaller): Promise<ObsAudioInput[]> {
  const list = await obs.call('GetInputList') as { inputs?: Array<{ inputName?: string }> }
  const out: ObsAudioInput[] = []
  for (const item of list.inputs ?? []) {
    const inputName = item.inputName
    if (!inputName) continue
    try {
      const res = await obs.call('GetInputAudioTracks', { inputName }) as { inputAudioTracks?: Record<string, boolean> }
      out.push({ inputName, tracks: res.inputAudioTracks ?? null })
    } catch {
      out.push({ inputName, tracks: null })
    }
  }
  return out
}

export interface ObsAudioApplyResult {
  plan: ObsAudioRoutingPlan
  /** Player sources UpForge took off the game track; restore these after the match. */
  cleared: string[]
  /** True when the recording may still hold microphone / voice chat sound. */
  mayIncludeVoice: boolean
}

/**
 * Send the plan to OBS. Sources are taken off the game track before the profile records that
 * track; if any of them refuses, the profile falls back to track 1 so the game is still heard.
 */
export async function applyObsAudioRouting(
  obs: ObsCaller,
  plan: ObsAudioRoutingPlan,
): Promise<ObsAudioApplyResult> {
  const cleared: string[] = []
  let clearFailed = false
  for (const inputName of plan.clearGameTrack) {
    try {
      await obs.call('SetInputAudioTracks', { inputName, inputAudioTracks: { [GAME_TRACK_KEY]: false } })
      cleared.push(inputName)
    } catch (err) {
      clearFailed = true
      log.warn('[OBS Audio] Could not take a source off the game track:', inputName, err instanceof Error ? err.message : err)
    }
  }

  for (const change of plan.captureChanges) {
    try {
      await obs.call('SetInputSettings', {
        inputName: change.inputName,
        inputSettings: { capture_audio: change.captureAudio },
        overlay: true,
      })
      await obs.call('SetInputAudioTracks', { inputName: change.inputName, inputAudioTracks: change.tracks })
    } catch (err) {
      log.warn('[OBS Audio] Could not set UpForge capture sound:', change.inputName, err instanceof Error ? err.message : err)
    }
  }

  let recTracks = plan.recTracks
  if (clearFailed && plan.mode === 'game') recTracks = REC_TRACKS_DEFAULT
  if (recTracks !== null) {
    try {
      await obs.call('SetProfileParameter', {
        parameterCategory: 'SimpleOutput',
        parameterName: 'RecTracks',
        parameterValue: recTracks,
      })
    } catch (err) {
      log.warn('[OBS Audio] Could not set recording tracks:', err instanceof Error ? err.message : err)
      recTracks = null
    }
  }

  const mayIncludeVoice = plan.mode === 'voice'
    || recTracks === null
    || recTracks === REC_TRACKS_DEFAULT
  log.info(
    `[OBS Audio] mode=${plan.mode} recTracks=${recTracks ?? 'unchanged'} gameOnly=${plan.gameOnly && !mayIncludeVoice}` +
    ` cleared=${cleared.length}${plan.reason ? ` reason=${plan.reason}` : ''}`,
  )
  return { plan, cleared, mayIncludeVoice }
}

/**
 * Put the game track tick back on player sources. Returns the names that still need restoring
 * (OBS refused); a source the player deleted counts as restored.
 */
export async function restoreObsAudioRouting(obs: ObsCaller, names: string[]): Promise<string[]> {
  const remaining: string[] = []
  for (const inputName of names) {
    try {
      await obs.call('SetInputAudioTracks', { inputName, inputAudioTracks: { [GAME_TRACK_KEY]: true } })
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code
      // 600 = ResourceNotFound: the player removed that source meanwhile.
      if (code === 600) continue
      remaining.push(inputName)
    }
  }
  if (names.length) log.info(`[OBS Audio] Restored track ${GAME_AUDIO_TRACK} on ${names.length - remaining.length}/${names.length} source(s)`)
  return remaining
}

/* ---------------- crash-safe restore list ---------------- */

export function readAudioRestoreList(filePath: string): string[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown
    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === 'string' && n.length > 0) : []
  } catch {
    return []
  }
}

/** Write the list (deduped); an empty list removes the file. Best effort, never throws. */
export function writeAudioRestoreList(filePath: string, names: string[]): void {
  try {
    const unique = [...new Set(names)]
    if (unique.length === 0) {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
      return
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, JSON.stringify(unique))
  } catch (err) {
    log.warn('[OBS Audio] Could not save the restore list:', err instanceof Error ? err.message : err)
  }
}
