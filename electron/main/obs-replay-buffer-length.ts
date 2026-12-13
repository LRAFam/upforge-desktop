import type OBSWebSocket from 'obs-websocket-js'
import log from 'electron-log'
import { normalizeClipLengthSeconds } from '../../src/lib/clip-length'
import { isUpForgeProfileActive } from './obs-player-settings-guard'

/**
 * Set the replay buffer length (the player's clip length) just before a clips-only session starts
 * the buffer, so a changed "Clip length" applies to the next match without reconnecting OBS.
 * Only writes UpForge's own OBS profile; a failure keeps OBS's current length.
 */
export async function applyReplayBufferLength(obs: Pick<OBSWebSocket, 'call'>, seconds: unknown): Promise<boolean> {
  try {
    if (!await isUpForgeProfileActive(obs)) return false
    await obs.call('SetProfileParameter', {
      parameterCategory: 'SimpleOutput',
      parameterName: 'RecRBTime',
      parameterValue: String(normalizeClipLengthSeconds(seconds)),
    })
    return true
  } catch (err) {
    log.warn('[OBSRecorder] Could not set replay buffer length (non-fatal):', err)
    return false
  }
}
