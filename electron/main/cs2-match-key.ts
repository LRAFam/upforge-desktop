/**
 * Which CS2 match a demo is. Valve's own match id when Steam gave us the demo, else a fingerprint of the
 * file: the same demo gives the same key on any PC. A recording without a demo has no key; its pieces are
 * held together by the recording id.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'

const VALVE_ID = /^[1-9]\d{0,19}$/
const FILE_KEY_PREFIX = 'demo-'

/** Demos fetched from Steam this session: file → Valve match id. */
const valveIds = new Map<string, string>()

export function rememberValveDemo(demoPath: string, matchId: string | null | undefined): void {
  if (matchId && VALVE_ID.test(matchId)) valveIds.set(demoPath, matchId)
}

export async function cs2MatchKeyForDemo(demoPath: string): Promise<string | null> {
  const known = valveIds.get(demoPath)
  if (known) return known
  try {
    const hash = createHash('sha256')
    for await (const chunk of fs.createReadStream(demoPath)) hash.update(chunk as Buffer)
    return `${FILE_KEY_PREFIX}${hash.digest('hex').slice(0, 32)}`
  } catch {
    return null
  }
}

/** Reading the same match again from a file must not swap Valve's id for a fingerprint. */
export function keepCs2MatchKey(current: string | null | undefined, next: string | null | undefined): string | null {
  if (current && VALVE_ID.test(current) && (!next || next.startsWith(FILE_KEY_PREFIX))) return current
  return next || current || null
}

interface MatchClips<T> { getAll: () => readonly T[]; update: (id: string, patch: { matchId: string }) => void }

/** Clips cut before the demo was read get their recording's match. Returns how many changed. */
export function linkRecordingClips<T extends { id: string; matchId: string | null; recordingUid?: string | null }>(
  clips: MatchClips<T>,
  recordingId: string,
  matchId: string | null | undefined,
): number {
  if (!matchId) return 0
  const mine = clips.getAll().filter(c => c.recordingUid === recordingId && c.matchId !== matchId)
  for (const clip of mine) clips.update(clip.id, { matchId })
  return mine.length
}
