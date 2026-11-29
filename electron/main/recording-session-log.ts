import fs from 'fs'
import path from 'path'
import type { MatchData } from './riot-types'

/**
 * What the app knew about the match while it recorded (map, agent, Riot match id …). Saved as
 * soon as it is known, because the match-end flow keeps it in memory for up to a minute or more
 * (Riot stats wait, file hash, file-ready wait) before the recording row exists. If the app or
 * PC stopped in that window the file came back as an orphan with no map, agent or match id, and
 * stayed "Unknown map" for good.
 */
export interface RecordingMatchContext {
  matchId?: string | null
  map?: string | null
  agent?: string | null
  gameMode?: string | null
  queueId?: string | null
  puuid?: string | null
  region?: string | null
  playerName?: string | null
  playerTag?: string | null
  matchStartTime?: number | null
}

const MATCH_CONTEXT_KEYS = [
  'matchId', 'map', 'agent', 'gameMode', 'queueId', 'puuid', 'region', 'playerName', 'playerTag', 'matchStartTime',
] as const satisfies readonly (keyof RecordingMatchContext)[]

/** Match context carried by a match-end timeline (Riot ids, mode, player). */
export function matchContextFromTimeline(timeline: MatchData | null | undefined): RecordingMatchContext {
  if (!timeline) return {}
  return {
    matchId: timeline.matchId ?? null,
    gameMode: timeline.gameMode ?? null,
    queueId: timeline.queueId != null ? String(timeline.queueId) : null,
    puuid: timeline.puuid ?? null,
    region: timeline.region ?? null,
    playerName: timeline.playerName ?? null,
    playerTag: timeline.playerTag ?? null,
    matchStartTime: timeline.matchStartTime ?? null,
  }
}

/** One OBS recording UpForge owned — persisted so orphan recovery labels files by their real game. */
export interface RecordingSessionEntry {
  game: string
  startedAt: number
  endedAt: number | null
  outputPath: string | null
  match?: RecordingMatchContext
}

const MAX_ENTRIES = 20
/** OBS writes the file shortly after StopRecord; allow a little slack around the session edges. */
const START_SLACK_MS = 60_000
const END_SLACK_MS = 10 * 60_000

function recordingStem(filePath: string): string {
  return filePath.replace(/\\/g, '/').toLowerCase().replace(/(_upforge)?\.[a-z0-9]+$/, '')
}

/** Game of a local recording no detection owned. The library shows it as "Game not recorded". */
export const UNKNOWN_RECORDING_GAME = 'unknown'

/**
 * Game for a local recording that never reached recordings.json. Prefers the session whose
 * stopped output is this file, then the newest session that was recording when it was written.
 * No owning session → unknown. Never the selected game tab: 3.4.x used settings.primaryGame here,
 * so a CS2 file imported while the Valorant tab was open became a Valorant match.
 */
export function resolveOrphanRecordingGame(
  file: { path: string; modifiedAtMs: number | null },
  sessions: readonly RecordingSessionEntry[],
): string {
  return findOrphanRecordingSession(file, sessions)?.session.game ?? UNKNOWN_RECORDING_GAME
}

function findOrphanRecordingSession(
  file: { path: string; modifiedAtMs: number | null },
  sessions: readonly RecordingSessionEntry[],
): { session: RecordingSessionEntry; byPath: boolean } | null {
  const stem = recordingStem(file.path)
  const byPath = sessions.find((s) => s.outputPath && recordingStem(s.outputPath) === stem)
  if (byPath) return { session: byPath, byPath: true }
  const modified = file.modifiedAtMs
  if (modified == null || !Number.isFinite(modified)) return null
  const covering = [...sessions]
    .sort((a, b) => b.startedAt - a.startedAt)
    .find((s) => s.startedAt <= modified + START_SLACK_MS
      && (s.endedAt == null || modified <= s.endedAt + END_SLACK_MS))
  return covering ? { session: covering, byPath: false } : null
}

/**
 * Match context saved for the session that owned this stranded file. Only when the session is
 * surely this file's: its stopped output is this file, or it never recorded an output (the app
 * stopped before the match end saved it). A covering session that stopped into a different file
 * is another match, so its map/agent must not be copied onto this one.
 */
export function orphanRecordingMatchContext(
  file: { path: string; modifiedAtMs: number | null },
  sessions: readonly RecordingSessionEntry[],
): RecordingMatchContext | null {
  const found = findOrphanRecordingSession(file, sessions)
  if (!found?.session.match) return null
  if (!found.byPath && found.session.outputPath) return null
  return { ...found.session.match }
}

/**
 * Orphan import must not race the match-end flow: after OBS stops, the flow spends seconds to
 * minutes (timeline, demo parse, file ready) before it registers the file. A library refresh in
 * that window imported the same file as an orphan with no map/agent and a guessed game, and the
 * flow then added a second row. Only the flow itself may import while it is saving (its file was
 * not where OBS said).
 */
export function canScanForOrphanRecordings(input: {
  recording: boolean
  matchEndInFlight: boolean
  fromMatchEnd?: boolean
}): boolean {
  if (input.recording) return false
  if (input.matchEndInFlight && !input.fromMatchEnd) return false
  return true
}

/** Small JSON-backed log of owned recording sessions (survives a crash or a stuck stop). */
export class RecordingSessionLog {
  private _entries: RecordingSessionEntry[]

  constructor(private readonly _filePath: string) {
    this._entries = this._read()
  }

  private _read(): RecordingSessionEntry[] {
    try {
      const parsed = JSON.parse(fs.readFileSync(this._filePath, 'utf8')) as unknown
      if (!Array.isArray(parsed)) return []
      return parsed.filter((e): e is RecordingSessionEntry =>
        !!e && typeof e === 'object' && typeof (e as RecordingSessionEntry).game === 'string'
        && typeof (e as RecordingSessionEntry).startedAt === 'number')
    } catch {
      return []
    }
  }

  private _write(): void {
    try {
      fs.mkdirSync(path.dirname(this._filePath), { recursive: true })
      fs.writeFileSync(this._filePath, JSON.stringify(this._entries))
    } catch { /* best effort — unowned files are labelled unknown */ }
  }

  begin(game: string, startedAt: number): void {
    const open = this._entries[this._entries.length - 1]
    if (open && open.endedAt == null && open.game === game && open.startedAt === startedAt) return
    if (open && open.endedAt == null) open.endedAt = startedAt
    this._entries.push({ game, startedAt, endedAt: null, outputPath: null })
    if (this._entries.length > MAX_ENTRIES) this._entries.splice(0, this._entries.length - MAX_ENTRIES)
    this._write()
  }

  end(outputPath: string | null, endedAt = Date.now()): void {
    const open = this._entries[this._entries.length - 1]
    if (!open || open.endedAt != null) return
    open.endedAt = endedAt
    open.outputPath = outputPath
    this._write()
  }

  /**
   * Merge what is known about the match into the session begun at `startedAt` for this game
   * (open, or just stopped while the match end is still saving). Keyed by start time so a match
   * that never started recording cannot label the previous match's file. Empty values never
   * erase known ones; writes only when something changed, so the 1 s overlay poll can call it.
   */
  noteMatch(game: string, startedAt: number | null | undefined, context: RecordingMatchContext): void {
    if (startedAt == null || !Number.isFinite(startedAt)) return
    let last: RecordingSessionEntry | undefined
    for (let i = this._entries.length - 1; i >= 0; i--) {
      const e = this._entries[i]!
      if (e.game === game && e.startedAt === startedAt) { last = e; break }
    }
    if (!last) return
    const next: RecordingMatchContext = { ...(last.match ?? {}) }
    let changed = false
    for (const key of MATCH_CONTEXT_KEYS) {
      const value = context[key]
      if (value == null || (typeof value === 'string' && !value.trim())) continue
      const clean = typeof value === 'string' ? value.trim() : value
      if (next[key] === clean) continue
      ;(next as Record<string, unknown>)[key] = clean
      changed = true
    }
    if (!changed) return
    last.match = next
    this._write()
  }

  /** Game of the session still open (recording not confirmed stopped), else null. */
  activeGame(): string | null {
    const open = this._entries[this._entries.length - 1]
    return open && open.endedAt == null ? open.game : null
  }

  list(): RecordingSessionEntry[] {
    return this._entries.map((e) => (e.match ? { ...e, match: { ...e.match } } : { ...e }))
  }
}
