import fs from 'fs'
import path from 'path'
import log from 'electron-log'
import { randomUUID } from 'crypto'
import { localMediaRoot } from './user-data-paths'
import type { ClipGame } from './clip-game'
import { clipMatchesGame } from './clip-game'
import type { ClipEventKind } from './clip-moment'
import { clipRetentionScore } from '../../src/lib/clip-priority'

export const MAX_CLIPS = 200

export type ClipTrigger = 'manual' | 'kill' | 'death' | 'objective' | 'ace' | 'multikill' | 'clutch' | 'hotkey'
export type ClipUploadStatus = 'local' | 'uploading' | 'uploaded' | 'failed'
export type ClipAnalysisStatus = 'none' | 'queued' | 'processing' | 'completed' | 'failed'

export type { ClipGame } from './clip-game'
export { resolveClipGame, clipMatchesGame } from './clip-game'

export interface ClipRecord {
  id: string
  /** Path to the extracted clip MP4 on disk */
  path: string
  /** Path to thumbnail JPG on disk, if generated */
  thumbPath: string | null
  /** What triggered this clip */
  trigger: ClipTrigger
  map: string | null
  agent: string | null
  /** Duration in seconds */
  durationSeconds: number
  /** Which round the key moment occurred in */
  round: number | null
  /** Video offset (ms) of the key moment — used for scout timeline sync */
  momentOffsetMs: number | null
  /** Match timeline ms where this clip file begins (ffmpeg extract start). */
  clipStartMs: number | null
  /**
   * Kill events stamped relative to this clip file at extract time.
   * Preferred by coached-video over recomputing from full match_data.
   */
  clipEvents: Array<{
    event_type: 'kill'
    clip_offset_ms: number
    vod_offset_ms: number
    victim_agent?: string | null
    weapon?: string | null
    round?: number | null
  }> | null
  /** For multi-kill and clutch clips: number of kills in the round (3=3k, 4=4k, 5=ace etc.) */
  killCount: number | null
  /** Title set by user */
  title: string | null
  savedAt: number
  /** ID of the analysis job this clip came from (for linking to match) */
  analysisJobId: string | null
  /** Riot match UUID when clip was extracted from a tracked match */
  matchId: string | null
  /** Which game this clip belongs to (valorant / cs2 / deadlock). */
  game: ClipGame | null
  /** Queue/mode at extraction time */
  gameMode: string | null
  /** Weapon used on the highlighted kill, when known */
  weapon: string | null
  /** Ability slot on the highlighted kill (grenade, ability1, etc.) */
  abilitySlot: string | null
  uploadStatus: ClipUploadStatus
  /** API clip ID once uploaded */
  apiClipId: number | null
  /** Public share token returned by API */
  shareToken: string | null
  /** Public share URL returned by the API with the token (may include referral params). */
  shareUrl?: string | null
  /** apiClipId the share token was created for (a re-upload needs a new link). */
  shareApiClipId?: number | null
  analysisStatus: ClipAnalysisStatus
  /** AI coaching verdict e.g. "Good positioning" */
  verdict: string | null
  /** 1-2 sentence coaching suggestion */
  suggestion: string | null
  /** Tags e.g. ["positioning", "util_usage"] */
  coachingTags: string[]
  /** 1-10 score */
  overallScore: number | null
  /** Whether the clip has been published to the community feed */
  published: boolean
  /** Whether the user has starred/favourited this clip */
  favorited: boolean
  /** True when the UpForge logo is burned into the file (absent on older clips). */
  watermarked?: boolean
  /** Vertical 1080x1920 cover JPG next to the clip (shareable clips only; absent on older clips). */
  coverPath?: string | null
  /** Row id of the recording it was cut from (absent on older clips). */
  recordingUid?: string | null
  /** The moment in ms since the match started / since its round started; null when not measured. */
  gameTimeMs?: number | null
  roundTimeMs?: number | null
  /** What the clip shows, and the id of that event in the match data (e.g. `kill:12`). */
  eventKind?: ClipEventKind | null
  eventRef?: string | null
  /** True once `thumbPath` has been sent to the API as the clip's preview image. */
  thumbnailUploaded?: boolean
}

/**
 * What stays when a clip's file is removed automatically (clip limit or age): enough to find the
 * moment again in the match. Clips the player deletes themselves leave nothing behind.
 */
export type ExpiredClip = Pick<ClipRecord,
  | 'id' | 'trigger' | 'game' | 'gameMode' | 'map' | 'agent' | 'matchId' | 'round' | 'momentOffsetMs' | 'clipStartMs'
  | 'durationSeconds' | 'killCount' | 'weapon' | 'title' | 'savedAt' | 'analysisJobId' | 'apiClipId'
  | 'recordingUid' | 'gameTimeMs' | 'roundTimeMs' | 'eventKind' | 'eventRef'
> & { expiredAt: number }

function expiredStub(clip: ClipRecord, expiredAt: number): ExpiredClip {
  return {
    id: clip.id, trigger: clip.trigger, game: clip.game, gameMode: clip.gameMode, map: clip.map, agent: clip.agent,
    matchId: clip.matchId, round: clip.round, momentOffsetMs: clip.momentOffsetMs, clipStartMs: clip.clipStartMs,
    durationSeconds: clip.durationSeconds, killCount: clip.killCount, weapon: clip.weapon, title: clip.title,
    savedAt: clip.savedAt, analysisJobId: clip.analysisJobId, apiClipId: clip.apiClipId, expiredAt,
    recordingUid: clip.recordingUid, gameTimeMs: clip.gameTimeMs, roundTimeMs: clip.roundTimeMs,
    eventKind: clip.eventKind, eventRef: clip.eventRef,
  }
}

export type NewClip = Pick<ClipRecord,
  | 'path'
  | 'thumbPath'
  | 'trigger'
  | 'map'
  | 'agent'
  | 'durationSeconds'
  | 'round'
  | 'analysisJobId'
  | 'killCount'
  | 'matchId'
  | 'gameMode'
  | 'game'
  | 'weapon'
  | 'abilitySlot'
  | 'recordingUid'
  | 'gameTimeMs'
  | 'roundTimeMs'
  | 'eventKind'
  | 'eventRef'
> & {
  momentOffsetMs?: number | null
  clipStartMs?: number | null
  clipEvents?: ClipRecord['clipEvents']
}

export class ClipStore {
  onAdded?: (clip: ClipRecord, ownerId: number) => void
  private libraries = new Map<number | null, ClipRecord[]>()
  private userId: number | null = null

  private get clips(): ClipRecord[] { return this.libraries.get(this.userId)! }
  private set clips(items: ClipRecord[]) { this.libraries.set(this.userId, items) }
  private get filePath(): string { return path.join(localMediaRoot(this.userId), 'clips.json') }

  constructor() {
    this.clips = this._load()
  }

  getClipsMediaDir(): string {
    return path.join(localMediaRoot(this.userId), 'clips')
  }

  setUserScope(userId: number | null): void {
    this.userId = userId
    if (!this.libraries.has(userId)) this.clips = this._load()
  }

  /** Pin local work to its capture owner, even if the visible account changes. */
  forUser(userId: number | null): ClipStore {
    const scoped = Object.create(this) as ClipStore
    scoped.setUserScope(userId)
    return scoped
  }

  /** Persist the destination before releasing the guest catalogue. Media stays in place. */
  claimGuest(userId: number): number {
    const guest = this.forUser(null)
    const target = this.forUser(userId)
    const ids = new Set(target.clips.map(item => item.id))
    const incoming = guest.clips.filter(item => !ids.has(item.id))
    target.clips = [...incoming, ...target.clips]
    target._persist()
    guest.clips = []
    guest._persist()
    return incoming.length
  }

  private _load(): ClipRecord[] {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8')
      const all: ClipRecord[] = JSON.parse(raw)
      // Prune clips whose file no longer exists (unless uploaded to API)
      return all.filter(c => c.apiClipId != null || fs.existsSync(c.path)).map(c => (
        c.uploadStatus === 'uploading' ? { ...c, uploadStatus: 'failed' as const } : c
      ))
    } catch {
      return []
    }
  }

  private _persist(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    fs.writeFileSync(`${this.filePath}.tmp`, JSON.stringify(this.clips, null, 2))
    fs.renameSync(`${this.filePath}.tmp`, this.filePath)
  }

  private get expiredPath(): string { return path.join(localMediaRoot(this.userId), 'clips-expired.json') }

  /** Moment data of clips removed automatically, newest first; for one match when given. */
  getExpired(matchId: string | null = null): ExpiredClip[] {
    try {
      const all = JSON.parse(fs.readFileSync(this.expiredPath, 'utf-8')) as ExpiredClip[]
      return Array.isArray(all) ? all.filter(c => matchId == null || c.matchId === matchId) : []
    } catch {
      return []
    }
  }

  /** Save the stubs first, then delete the files: if the stub can't be written the clips stay. */
  private _expireClips(clips: ClipRecord[]): boolean {
    if (!clips.length) return true
    try {
      // Unreadable (not just missing) stubs must not be overwritten with a shorter list.
      const known = fs.existsSync(this.expiredPath) ? JSON.parse(fs.readFileSync(this.expiredPath, 'utf-8')) as ExpiredClip[] : []
      const ids = new Set(clips.map(c => c.id))
      const now = Date.now()
      const next = [...clips.map(c => expiredStub(c, now)), ...known.filter(c => !ids.has(c.id))]
      fs.mkdirSync(path.dirname(this.expiredPath), { recursive: true })
      fs.writeFileSync(`${this.expiredPath}.tmp`, JSON.stringify(next))
      fs.renameSync(`${this.expiredPath}.tmp`, this.expiredPath)
    } catch (err) {
      log.warn('[ClipStore] Keeping clips because their moment data could not be saved:', err)
      return false
    }
    for (const clip of clips) this._deleteClipFiles(clip)
    return true
  }

  add(data: NewClip): ClipRecord {
    const clip: ClipRecord = {
      id: randomUUID(),
      path: data.path,
      thumbPath: data.thumbPath,
      trigger: data.trigger,
      map: data.map,
      agent: data.agent,
      durationSeconds: data.durationSeconds,
      round: data.round ?? null,
      momentOffsetMs: data.momentOffsetMs ?? null,
      clipStartMs: data.clipStartMs ?? null,
      clipEvents: data.clipEvents ?? null,
      title: null,
      savedAt: Date.now(),
      analysisJobId: data.analysisJobId,
      killCount: data.killCount ?? null,
      matchId: data.matchId ?? null,
      gameMode: data.gameMode ?? null,
      game: data.game ?? null,
      weapon: data.weapon ?? null,
      abilitySlot: data.abilitySlot ?? null,
      recordingUid: data.recordingUid ?? null,
      gameTimeMs: data.gameTimeMs ?? null,
      roundTimeMs: data.roundTimeMs ?? null,
      eventKind: data.eventKind ?? null,
      eventRef: data.eventRef ?? null,
      uploadStatus: 'local',
      apiClipId: null,
      analysisStatus: 'none',
      verdict: null,
      suggestion: null,
      coachingTags: [],
      overallScore: null,
      published: false,
      shareToken: null,
      favorited: false,
    }
    this.clips.unshift(clip)
    if (this.userId != null) this._enforceCap(clip.id)
    this._persist()
    if (this.userId !== null) this.onAdded?.(clip, this.userId)
    return clip
  }

  private _deleteClipFiles(clip: ClipRecord): void {
    for (const p of [clip.path, clip.thumbPath, clip.coverPath]) {
      if (p) try { if (fs.existsSync(p)) fs.unlinkSync(p) } catch { /* ignore */ }
    }
  }

  /**
   * Over the limit, clips with a cloud copy leave this PC first, then local-only ones, least
   * important first. Favourites are never removed: a list of only favourites may pass the limit.
   */
  private _enforceCap(protectedId: string): void {
    const evicted: ClipRecord[] = []
    const before = this.clips.slice()
    while (this.clips.length > MAX_CLIPS) {
      let lowestIdx = -1
      let lowestScore = Infinity
      for (let i = 0; i < this.clips.length; i++) {
        // Extraction writes the file after add() returns. Retiring an in-flight record
        // here would leave its eventual file orphaned; enforce again when it finishes.
        if (this.clips[i].id === protectedId || (this.clips[i].apiClipId == null && !fs.existsSync(this.clips[i].path))) continue
        if (this.clips[i].favorited) continue
        const inCloud = this.clips[i].apiClipId != null && this.clips[i].uploadStatus === 'uploaded'
        const score = inCloud ? 0 : clipRetentionScore(this.clips[i])
        if (lowestIdx < 0 || score < lowestScore || (score === lowestScore && this.clips[i].savedAt < this.clips[lowestIdx].savedAt)) {
          lowestIdx = i
          lowestScore = score
        }
      }
      if (lowestIdx < 0) break
      evicted.push(...this.clips.splice(lowestIdx, 1))
    }
    if (!this._expireClips(evicted)) this.clips = before
  }

  update(id: string, patch: Partial<ClipRecord>): void {
    const clip = this.clips.find(c => c.id === id)
    if (clip) {
      Object.assign(clip, patch)
      if (this.userId != null && patch.path && fs.existsSync(patch.path)) this._enforceCap(id)
      this._persist()
    }
  }

  remove(id: string): ClipRecord | null {
    const idx = this.clips.findIndex(c => c.id === id)
    if (idx === -1) return null
    const [removed] = this.clips.splice(idx, 1)
    this._persist()
    return removed
  }

  removeMany(ids: string[]): ClipRecord[] {
    const idSet = new Set(ids)
    const removed: ClipRecord[] = []
    this.clips = this.clips.filter(c => {
      if (!idSet.has(c.id)) return true
      removed.push(c)
      return false
    })
    if (removed.length > 0) this._persist()
    return removed
  }

  getById(id: string): ClipRecord | undefined {
    return this.clips.find(c => c.id === id)
  }

  getAll(): ClipRecord[] {
    return this.clips.slice()
  }

  /** Return clips matching optional filters */
  query(opts: { map?: string; agent?: string; trigger?: ClipTrigger; game?: ClipGame } = {}): ClipRecord[] {
    return this.clips.filter(c => {
      if (opts.game && !clipMatchesGame(c, opts.game)) return false
      if (opts.map && c.map !== opts.map) return false
      if (opts.agent && c.agent !== opts.agent) return false
      if (opts.trigger && c.trigger !== opts.trigger) return false
      return true
    })
  }

  /** Delete local-only clips older than `days` days and persist (moment data stays). Favorites are kept. */
  pruneByAge(days: number): number {
    return this._pruneOlderThan(days, () => true)
  }

  /** Delete local-only routine kill clips older than `days`. Favorites and high-value triggers kept. */
  pruneKillClipsByAge(days: number): number {
    return this._pruneOlderThan(days, c => c.trigger === 'kill')
  }

  private _pruneOlderThan(days: number, applies: (clip: ClipRecord) => boolean): number {
    if (this.userId == null || days <= 0) return 0
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
    const old = new Set(this.clips.filter(c => applies(c) && !c.favorited && c.apiClipId == null && c.savedAt < cutoff))
    if (!old.size || !this._expireClips([...old])) return 0
    this.clips = this.clips.filter(c => !old.has(c))
    this._persist()
    return old.size
  }

  /** Remove thumbnail files that have no matching clip record. */
  pruneOrphanedThumbnails(): void {
    // Claimed media can remain here; its catalogue now belongs to an account.
    if (this.userId == null) return
    const clipsDir = path.join(path.dirname(this.filePath), 'clips')
    if (!fs.existsSync(clipsDir)) return
    const knownThumbs = new Set(this.clips.flatMap(c => [c.thumbPath, c.coverPath]).filter(Boolean))
    try {
      for (const file of fs.readdirSync(clipsDir)) {
        if (!file.endsWith('_thumb.jpg') && !file.endsWith('_cover.jpg')) continue
        const full = path.join(clipsDir, file)
        if (!knownThumbs.has(full)) {
          try { fs.unlinkSync(full) } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }
  }
}
