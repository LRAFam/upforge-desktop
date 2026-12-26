/**
 * The fields that tie every upload of one match together on the server.
 *
 * `recording_uid` = the desktop recording row id: the same value for the analysis upload, the cloud
 * copy, its clips and its replay/demo, so pieces group even before the match id is known.
 * `match_id` = the game's own match id, sent only in a form the API can link. Unknown values are left
 * out, never guessed; an API that doesn't know the fields ignores them.
 */
import type { PendingRecording } from './recordings-store'
import { rowTimelineSummary } from './recordings-store-files'

export interface MatchLinkSource {
  recordingUid?: string | null
  game?: string | null
  matchId?: string | number | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The match id if it fits the game, else null. CS2 keys come from the demo (cs2-match-key.ts); a bare League game id has no region. */
export function linkableMatchId(game: string | null | undefined, matchId: string | number | null | undefined): string | null {
  const id = matchId == null ? '' : String(matchId).trim()
  if (!id) return null
  if (game === 'valorant') return UUID.test(id) ? id : null
  if (game === 'deadlock') return /^[1-9]\d{0,19}$/.test(id) ? id : null
  if (game === 'lol') return /^[A-Z0-9]{2,8}_\d{1,20}$/i.test(id) ? id : null
  if (game === 'cs2') return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(id) ? id : null
  return null
}

export function matchLinkFields(src: MatchLinkSource): { recording_uid?: string; match_id?: string } {
  const uid = src.recordingUid?.trim()
  const matchId = linkableMatchId(src.game, src.matchId)
  return {
    ...(uid && uid.length <= 64 ? { recording_uid: uid } : {}),
    ...(matchId ? { match_id: matchId } : {}),
  }
}

/** The recording of a match: the full recording first, then a clips-only session. Case-insensitive ids. */
export function recordingForMatch<T extends Pick<PendingRecording, 'id' | 'game' | 'matchId' | 'clipsOnly'>>(
  rows: readonly T[],
  game: string | null | undefined,
  matchId: string | null | undefined,
): T | null {
  const wanted = matchId?.trim().toLowerCase()
  if (!wanted) return null
  const mine = rows.filter(r => (!game || r.game === game)
    && (r.matchId ?? rowTimelineSummary(r)?.matchId)?.toLowerCase() === wanted)
  return mine.find(r => !r.clipsOnly) ?? mine[0] ?? null
}
