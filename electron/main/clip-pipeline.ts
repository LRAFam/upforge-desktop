import path from 'path'
/**
 * clip-pipeline.ts
 * Highlight clip extraction from match recordings.
 * Extracted from index.ts — encapsulates clutch detection, thumbnail generation,
 * and all clip-extraction entry points.
 *
 * Callers instantiate ClipPipeline with a context object that provides the
 * shared state refs it needs to operate (clipStore, hotkeyBookmarks, etc.).
 */

import fs from 'fs'
import log from 'electron-log'
import { showAppNotification } from './app-notifications'
import { clipsReadyNotice } from './clip-ready-toast'
import { ClipStore } from './clip-store'
import { ClipExtractor } from './clip-extractor'
import type { ExtractOptions, ExtractResult } from './clip-extractor'
import { reportError } from './error-reporter'
import { MISSING_FFMPEG_ACTIVITY, isMissingFfmpegBinary, shouldReportClipProbeFailure } from './ffmpeg-probe'
import type { MatchData, KillEvent } from './riot-types'
import { detectClutchRoundsForGame } from './demo-clutch'
import type { ClipGame } from './clip-game'
import type { ClipCaptureSettings } from './settings-manager'
import { pickDeathClips } from './death-clips'
import { hotkeyClipWindow } from '../../src/lib/clip-length'
import { OBJECTIVE_CLIP_AFTER_MS, OBJECTIVE_CLIP_BEFORE_MS, objectiveClipTitle, pickObjectiveClips } from './objective-clips'
import { buildClipKills } from './kill-clip-grouping'
import {
  DEATH_CLIP_AFTER_MS,
  DEATH_CLIP_BEFORE_MS,
  KILL_CLIP_AFTER_MS,
  KILL_CLIP_BEFORE_MS,
  clutchClipWindow,
  combinedKillClipWindow,
  momentClipWindow,
  timelineHasClipMoments,
} from './clip-timing'
import { buildClipEventsFromKills } from './live-kill-stamps'
import type { ClipRecord, NewClip } from './clip-store'
import { bookmarkMoment, eventMoment } from './clip-moment'
import { isShareableClipTrigger } from './clip-watermark'
import { clipCoverPath, clipGetsStyledThumbnail, planClipThumbnail } from './clip-thumbnail'
import { formatLolClipsSkippedActivity } from './lol-enrich-activity'

function reportClipExtractError(prefix: string, err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err)
  // Per-clip failures are expected (bad seek, one kill off-timeline) — log locally only.
  log.warn(`${prefix}:`, msg)
}

function clipTimingPatch(
  momentOffsetMs: number,
  clipStartMs: number,
  kills: Array<{
    videoOffsetMs: number
    victimAgent?: string | null
    weapon?: string | null
    round?: number | null
  }>,
  durationMs: number,
): Pick<ClipRecord, 'momentOffsetMs' | 'clipStartMs' | 'clipEvents'> {
  return {
    momentOffsetMs,
    clipStartMs,
    clipEvents: buildClipEventsFromKills(kills, clipStartMs, durationMs),
  }
}

function clipMatchMeta(
  timeline: MatchData | null,
  kill?: KillEvent | null,
): {
  matchId: string | null
  gameMode: string | null
  weapon: string | null
  abilitySlot: string | null
} {
  return {
    matchId: timeline?.matchId ?? null,
    gameMode: timeline?.gameMode ?? null,
    weapon: kill?.weapon ?? null,
    abilitySlot: kill?.abilitySlot ?? null,
  }
}

interface TimelineClipArgs {
  videoPath: string
  vodDurationMs: number | null
  timeline: MatchData
  analysisJobId: string | null
  game: ClipGame
  map: string | null
  agent: string | null
  out: string[]
}

// Re-export for callers that imported from clip-pipeline.
export { detectClutchRounds } from './demo-clutch'

// ── Context ───────────────────────────────────────────────────────────────────

export interface ClipPipelineContext {
  clipStore: ClipStore
  clipExtractor: ClipExtractor
  /** Mutable array — pipeline reads and resets this after extracting hotkey clips. */
  hotkeyBookmarks: number[]
  getRecordingStartTime: () => number | null
  /** Row id of the recording being clipped, stored on every clip cut from it. */
  recordingUid?: string | null
  /** User preferences for which highlight clip types to auto-extract. */
  getClipCapture: () => ClipCaptureSettings
  /** Player's clip length (Settings → "Clip length"); hotkey clips use it. Missing → 30 s. */
  getClipLengthSeconds?: () => number
  logActivity: (msg: string) => void
  notifySilent: () => boolean
  /** Send an IPC event to the main window (null when window is not available). */
  notifyMainWindow: (channel: string, data?: unknown) => void
  /** Called after extraction completes to update the diagnostic clip count. */
  onClipsExtracted?: (count: number) => void
  /** Burn the UpForge logo into shareable clips (defaults to on). */
  shouldWatermark?: () => boolean
  /** Show the app on Clips with this clip open; `share` also uploads (if needed) and copies the link. */
  openClip?: (clipId: string | null, opts?: { share?: boolean }) => void
}

// ── ClipPipeline class ────────────────────────────────────────────────────────

export class ClipPipeline {
  constructor(private ctx: ClipPipelineContext) {}

  /** Free: always on. Pro: the "Show UpForge logo on clips" setting (default on). */
  private watermarkOn(): boolean {
    return this.ctx.shouldWatermark?.() ?? true
  }

  /**
   * One clip: draft record → extract → thumbnail → finalise. A failed clip is removed again
   * (record + partial files). Returns false when this clip failed.
   */
  private async saveClip(spec: {
    draft: Omit<NewClip, 'path' | 'thumbPath'>
    videoPath: string
    vodDurationMs: number | null
    startMs: number
    durationMs: number
    /** VOD offset used for the thumbnail (falls back to the clip start). */
    thumbMs: number
    patch: Partial<ClipRecord>
    out: string[]
    errorPrefix: string
  }): Promise<boolean> {
    const { clipStore } = this.ctx
    let rec: ClipRecord | undefined
    try {
      rec = clipStore.add({ recordingUid: this.ctx.recordingUid ?? null, ...spec.draft, path: '', thumbPath: null })
      const clipPath = path.join(clipStore.getClipsMediaDir(), `${rec.id}.mp4`)
      const thumbPath = path.join(clipStore.getClipsMediaDir(), `${rec.id}_thumb.jpg`)
      const watermark = isShareableClipTrigger(spec.draft.trigger) && this.watermarkOn()
      const result = await this.safeExtract({
        sourcePath: spec.videoPath, startOffsetMs: spec.startMs, durationMs: spec.durationMs, outputPath: clipPath,
        watermark, game: spec.draft.game,
      }, spec.vodDurationMs)
      const styled = await this.styledThumbnails(rec, spec, thumbPath)
      const resolvedThumb = styled?.thumbPath ?? await this.safeThumb(spec.videoPath, spec.thumbMs, spec.startMs, thumbPath)
      clipStore.update(rec.id, {
        ...spec.patch, path: clipPath, thumbPath: resolvedThumb, coverPath: styled?.coverPath ?? null,
        watermarked: result?.watermarked === true,
      })
      spec.out.push(rec.id)
      return true
    } catch (err) {
      this.discardDraftClip(rec?.id)
      reportClipExtractError(spec.errorPrefix, err)
      return false
    }
  }

  /**
   * Death clips: the player's own deaths (opening deaths first), capped per match.
   * Clip = DEATH_CLIP_BEFORE_MS before the death to DEATH_CLIP_AFTER_MS after (the post-roll
   * covers the known ±5 s stamp drift). Returns false if any clip failed.
   */
  private async extractDeathClips(args: TimelineClipArgs, logPrefix: string): Promise<boolean> {
    if (!this.ctx.getClipCapture().deaths || args.game !== 'valorant') return true
    let complete = true
    let saved = 0
    for (const { death, opening } of pickDeathClips(args.timeline, { excludeRounds: new Set<number>() })) {
      const offsetMs = death.videoOffsetMs!
      const { startMs, durationMs } = momentClipWindow(offsetMs, DEATH_CLIP_BEFORE_MS, DEATH_CLIP_AFTER_MS)
      const ok = await this.saveClip({
        draft: {
          trigger: 'death', map: args.map, agent: args.agent, durationSeconds: durationMs / 1000,
          round: death.round ?? null, killCount: null, analysisJobId: args.analysisJobId, game: args.game,
          ...clipMatchMeta(args.timeline, death), ...eventMoment(args.game, 'death', death),
        },
        videoPath: args.videoPath, vodDurationMs: args.vodDurationMs, startMs, durationMs, thumbMs: offsetMs,
        patch: {
          momentOffsetMs: offsetMs, clipStartMs: startMs,
          title: `${opening ? 'Opening death' : 'Death'}${typeof death.round === 'number' ? ` · Round ${death.round + 1}` : ''}`,
        },
        out: args.out, errorPrefix: `[${logPrefix}] Death clip failed`,
      })
      if (ok) saved++
      else complete = false
    }
    if (saved) this.ctx.logActivity(`Death clips saved (${args.map ?? 'unknown map'})`)
    return complete
  }

  /**
   * League objective clips (Baron, Dragon, Herald, tower, inhibitor) from Live Client events,
   * capped per match. Clip = 12 s before the take to 6 s after. Returns false if any clip failed.
   */
  private async extractObjectiveClips(args: TimelineClipArgs, logPrefix: string): Promise<boolean> {
    if (!this.ctx.getClipCapture().objectives || args.game !== 'lol') return true
    let complete = true
    let saved = 0
    for (const objective of pickObjectiveClips(args.timeline)) {
      const offsetMs = objective.videoOffsetMs!
      const startMs = Math.max(0, offsetMs - OBJECTIVE_CLIP_BEFORE_MS)
      const durationMs = OBJECTIVE_CLIP_BEFORE_MS + OBJECTIVE_CLIP_AFTER_MS
      const ok = await this.saveClip({
        draft: {
          trigger: 'objective', map: args.map, agent: args.agent, durationSeconds: durationMs / 1000,
          round: null, killCount: null, analysisJobId: args.analysisJobId, game: args.game,
          ...clipMatchMeta(args.timeline, null), ...eventMoment(args.game, 'objective', objective),
        },
        videoPath: args.videoPath, vodDurationMs: args.vodDurationMs, startMs, durationMs, thumbMs: offsetMs,
        patch: { momentOffsetMs: offsetMs, clipStartMs: startMs, title: objectiveClipTitle(objective) },
        out: args.out, errorPrefix: `[${logPrefix}] Objective clip failed`,
      })
      if (ok) saved++
      else complete = false
    }
    if (saved) this.ctx.logActivity(`Objective clips saved (${saved})`)
    return complete
  }

  /**
   * Everything clipped from the match timeline: single kills, deaths, objectives, 3K/4K/ace
   * and clutch rounds. Shared by the match-end path and the late retry. Deaths and objectives
   * do not depend on kills, so a 0-kill match still gets them. Returns false if any clip failed.
   */
  private async extractTimelineClips(args: TimelineClipArgs, late: boolean): Promise<boolean> {
    const { logActivity } = this.ctx
    const capture = this.ctx.getClipCapture()
    const { timeline, map } = args
    const logPrefix = late ? 'LateClipExtract' : 'ClipExtract'
    const suffix = late ? ' (late extract)' : ''
    let complete = true

    // Player kills prepared for grouping (spree rounds for round-less games) —
    // a COPY so the stored timeline stays round-free for a continuous match view.
    const clipKills = buildClipKills(timeline)

    const killsByRound = new Map<number, KillEvent[]>()
    for (const kill of clipKills) {
      const r = kill.round ?? -1
      if (!killsByRound.has(r)) killsByRound.set(r, [])
      killsByRound.get(r)!.push(kill)
    }

    const clutchRounds = clipKills.length > 0 ? detectClutchRoundsForGame(timeline) : new Set<number>()

    const combinedRounds = new Map<number, { kills: KillEvent[]; trigger: 'ace' | 'multikill'; killCount: number }>()
    for (const [round, kills] of killsByRound.entries()) {
      if (clutchRounds.has(round)) continue
      if (kills.length >= 5) combinedRounds.set(round, { kills, trigger: 'ace', killCount: kills.length })
      else if (kills.length >= 3) combinedRounds.set(round, { kills, trigger: 'multikill', killCount: kills.length })
    }

    const topKills = capture.singleKills
      ? clipKills
          .filter(k => {
            const r = k.round ?? -1
            return !clutchRounds.has(r) && !combinedRounds.has(r) && k.videoOffsetMs != null
          })
          .slice(0, 6)
      : []

    for (const kill of topKills) {
      const offsetMs = kill.videoOffsetMs!
      const { startMs, durationMs } = momentClipWindow(offsetMs, KILL_CLIP_BEFORE_MS, KILL_CLIP_AFTER_MS)
      const ok = await this.saveClip({
        draft: {
          trigger: 'kill', map, agent: args.agent, durationSeconds: durationMs / 1000,
          round: kill.round ?? null, killCount: null, analysisJobId: args.analysisJobId, game: args.game,
          ...clipMatchMeta(timeline, kill), ...eventMoment(args.game, 'kill', kill),
        },
        videoPath: args.videoPath, vodDurationMs: args.vodDurationMs, startMs, durationMs, thumbMs: offsetMs,
        patch: clipTimingPatch(offsetMs, startMs, [{ ...kill, videoOffsetMs: offsetMs }], durationMs),
        out: args.out, errorPrefix: `[${logPrefix}] Kill clip failed`,
      })
      if (!ok) complete = false
      else if (late) logActivity(`Kill clip saved${suffix} — Round ${(kill.round ?? -1) + 1} (${map ?? 'unknown'})`)
    }

    if (!await this.extractDeathClips(args, logPrefix)) complete = false
    if (!await this.extractObjectiveClips(args, logPrefix)) complete = false

    for (const [round, { kills: roundKills, trigger, killCount }] of combinedRounds.entries()) {
      if (trigger === 'ace' ? !capture.aces : !capture.multiKills) continue
      const validKills = roundKills.filter((k): k is KillEvent & { videoOffsetMs: number } => k.videoOffsetMs != null)
      if (validKills.length === 0) continue
      const first = validKills.reduce((a, b) => a.videoOffsetMs < b.videoOffsetMs ? a : b)
      const { startMs, durationMs } = combinedKillClipWindow(validKills.map(k => k.videoOffsetMs), trigger)!
      const ok = await this.saveClip({
        draft: {
          trigger, map, agent: args.agent, durationSeconds: durationMs / 1000, round, killCount,
          analysisJobId: args.analysisJobId, game: args.game, ...clipMatchMeta(timeline, first),
          ...eventMoment(args.game, 'kill', first),
        },
        videoPath: args.videoPath, vodDurationMs: args.vodDurationMs, startMs, durationMs, thumbMs: first.videoOffsetMs,
        patch: clipTimingPatch(first.videoOffsetMs, startMs, validKills, durationMs),
        out: args.out, errorPrefix: `[${logPrefix}] ${trigger} clip failed`,
      })
      if (!ok) complete = false
      else logActivity(`${trigger === 'ace' ? 'Ace' : `${killCount}K`} clip saved${suffix} — Round ${round + 1} (${map ?? 'unknown'})`)
    }

    for (const round of capture.clutches ? clutchRounds : []) {
      const clutchKills = clipKills.filter((k): k is KillEvent & { videoOffsetMs: number } => (k.round ?? -1) === round && k.videoOffsetMs != null)
      if (clutchKills.length === 0) continue
      const first = clutchKills.reduce((a, b) => a.videoOffsetMs < b.videoOffsetMs ? a : b)
      const last = clutchKills.reduce((a, b) => a.videoOffsetMs > b.videoOffsetMs ? a : b)
      const { startMs, durationMs } = clutchClipWindow(first.videoOffsetMs, last.videoOffsetMs)
      const ok = await this.saveClip({
        draft: {
          trigger: 'clutch', map, agent: args.agent, durationSeconds: durationMs / 1000, round,
          killCount: clutchKills.length, analysisJobId: args.analysisJobId, game: args.game, ...clipMatchMeta(timeline, first),
          ...eventMoment(args.game, 'kill', first),
        },
        videoPath: args.videoPath, vodDurationMs: args.vodDurationMs, startMs, durationMs, thumbMs: first.videoOffsetMs,
        patch: clipTimingPatch(first.videoOffsetMs, startMs, clutchKills, durationMs),
        out: args.out, errorPrefix: `[${logPrefix}] Clutch clip failed`,
      })
      if (!ok) complete = false
      else logActivity(`Clutch clip saved${suffix} — Round ${round + 1} (${map ?? 'unknown'})`)
    }

    return complete
  }

  /** A clip whose extraction failed must not stay in the library as an empty record. */
  private discardDraftClip(id: string | undefined): void {
    if (!id) return
    this.ctx.clipStore.remove(id)
    const dir = this.ctx.clipStore.getClipsMediaDir()
    for (const file of [`${id}.mp4`, `${id}_thumb.jpg`, `${id}_cover.jpg`]) {
      try { fs.rmSync(path.join(dir, file), { force: true }) } catch { /* partial output only */ }
    }
  }

  /** Extract a clip, clamping to VOD length; falls back to keyframe seek if accurate seek fails. */
  private async safeExtract(
    opts: ExtractOptions,
    vodDurationMs: number | null,
  ): Promise<ExtractResult | void> {
    const startMs = opts.startOffsetMs
    let durationMs = opts.durationMs
    if (vodDurationMs != null) {
      const remaining = vodDurationMs - startMs
      if (remaining <= 500) {
        throw new Error('Clip window is past end of recording')
      }
      durationMs = Math.min(durationMs, remaining)
    }

    const base = { ...opts, startOffsetMs: startMs, durationMs, accurateSeek: opts.accurateSeek ?? true }
    try {
      return await this.ctx.clipExtractor.extract(base)
    } catch (firstErr) {
      // Rare: accurate seek failed (corrupt GOP) — try keyframe seek as last resort.
      if (base.accurateSeek === false) throw firstErr
      log.info('[ClipExtract] Accurate seek failed — retrying with keyframe seek')
      return await this.ctx.clipExtractor.extract({ ...base, accurateSeek: false })
    }
  }

  /**
   * Style C share thumbnail + vertical cover for shareable clips, cut from the source
   * recording (so the burned-in clip logo is not doubled) at the same per-kill offsets the clip
   * window was built from. Never fails the clip: returns null and the caller falls back to a
   * plain frame.
   */
  private async styledThumbnails(
    rec: ClipRecord,
    spec: { draft: Omit<NewClip, 'path' | 'thumbPath'>; videoPath: string; vodDurationMs: number | null; thumbMs: number; patch: Partial<ClipRecord> },
    thumbPath: string,
  ): Promise<{ thumbPath: string; coverPath: string } | null> {
    if (!clipGetsStyledThumbnail(spec.draft.trigger)) return null
    const coverPath = clipCoverPath(path.dirname(thumbPath), rec.id)
    try {
      const plan = planClipThumbnail({
        trigger: spec.draft.trigger,
        killCount: spec.draft.killCount,
        agent: spec.draft.agent,
        map: spec.draft.map,
        game: spec.draft.game,
        clipEvents: spec.patch.clipEvents ?? null,
        momentOffsetMs: spec.patch.momentOffsetMs ?? null,
      }, spec.thumbMs, spec.vodDurationMs)
      await this.ctx.clipExtractor.renderClipThumbnails({ sourcePath: spec.videoPath, plan, widePath: thumbPath, coverPath })
      return { thumbPath, coverPath }
    } catch (err) {
      log.warn('[ClipExtract] Styled thumbnail failed — using a plain frame:', err instanceof Error ? err.message : String(err))
      return null
    }
  }

  /** Extract a thumbnail, falling back to an alternative offset on failure. */
  private async safeThumb(
    sourcePath: string,
    offsetMs: number,
    fallbackMs: number,
    outputPath: string,
  ): Promise<string | null> {
    for (const ms of [offsetMs, fallbackMs]) {
      try {
        await this.ctx.clipExtractor.thumbnail({ sourcePath, offsetMs: ms, outputPath })
        return outputPath
      } catch {
        // try next offset
      }
    }
    log.warn('[ClipExtract] Thumbnail skipped — all seek offsets failed:', outputPath)
    return null
  }

  /** Probe the recording before cutting; logs + reports why it cannot be used. */
  private async probeSource(videoPath: string, logPrefix: string, label: string): Promise<boolean> {
    const { clipExtractor, logActivity } = this.ctx
    if (!fs.existsSync(videoPath)) {
      log.warn(`[${logPrefix}] Source video not found — skipping:`, videoPath)
      logActivity(`${label} skipped — recording file not found`)
      return false
    }

    const probe = await clipExtractor.probeWithRetry(videoPath)
    if (!probe.ok && isMissingFfmpegBinary(probe.reason)) {
      log.warn(`[${logPrefix}] ffmpeg could not be started — skipping clip extraction:`, probe.reason)
      logActivity(MISSING_FFMPEG_ACTIVITY)
      reportError({
        message: `[${logPrefix}] ffmpeg binary missing: ${probe.reason}`,
        component: 'desktop:ClipExtract',
      })
      return false
    }
    if (!probe.ok) {
      log.warn(`[${logPrefix}] Recording is unreadable — skipping all clip extraction:`, probe.reason)
      logActivity(`${label} skipped — recording file could not be read (interrupted or still finalising)`)
      if (shouldReportClipProbeFailure(probe.reason)) {
        reportError({
          message: `[${logPrefix}] Recording unreadable, skipping extraction: ${probe.reason}`,
          component: 'desktop:ClipExtract',
        })
      }
      return false
    }
    return true
  }

  /**
   * Extract all highlight clips from a completed match recording.
   * Handles: hotkey bookmarks, individual kills, 3K/4K/ace combined clips, clutch clips,
   * deaths and objectives.
   */
  async extractMatchClips(
    videoPath: string,
    timeline: MatchData | null,
    analysisJobId: string | null,
    game: ClipGame = 'valorant',
  ): Promise<boolean> {
    const { clipExtractor, hotkeyBookmarks, logActivity, notifySilent } = this.ctx
    let complete = true

    if (!await this.probeSource(videoPath, 'ClipExtract', 'Clip extraction')) return false

    const vodDurationMs = await clipExtractor.probeDurationMs(videoPath)

    const clipKills = buildClipKills(timeline)
    const map = timeline?.map ?? null
    const agent = timeline?.agent ?? null
    const baseMeta = clipMatchMeta(timeline)
    const extractedClipIds: string[] = []

    if (clipKills.length > 0) {
      const sample = clipKills.slice(0, 5).map(k =>
        `R${(k.round ?? -1) + 1}@${k.videoOffsetMs != null ? `${(k.videoOffsetMs / 1000).toFixed(1)}s` : 'null'}`
      ).join(', ')
      log.info(`[ClipExtract] kills=${clipKills.length} first5_offsets=[${sample}] videoPath=${videoPath}`)
    }

    // ── Hotkey bookmarks → manual clips of the player's clip length ───────
    // Bookmarks are wall-clock times; without the recording start they cannot be placed
    // in the file (`?? 0` used to turn them into epoch offsets that failed as "past end").
    const recordingStart = this.ctx.getRecordingStartTime()
    if (hotkeyBookmarks.length > 0 && recordingStart == null) {
      log.warn(`[ClipExtract] ${hotkeyBookmarks.length} hotkey bookmark(s) skipped — recording start time unknown`)
      logActivity(`Hotkey clip${hotkeyBookmarks.length === 1 ? '' : 's'} skipped — recording start time unknown`)
    }
    for (const bookmarkedAt of recordingStart == null ? [] : hotkeyBookmarks) {
      const offsetMs = bookmarkedAt - recordingStart!
      const { startMs, durationMs } = hotkeyClipWindow(offsetMs, this.ctx.getClipLengthSeconds?.())
      const ok = await this.saveClip({
        draft: { trigger: 'hotkey', map, agent, durationSeconds: durationMs / 1000, killCount: null, analysisJobId, game, ...baseMeta, ...bookmarkMoment(timeline, offsetMs) },
        videoPath, vodDurationMs, startMs, durationMs, thumbMs: offsetMs,
        patch: { momentOffsetMs: offsetMs, clipStartMs: startMs },
        out: extractedClipIds, errorPrefix: '[ClipExtract] Hotkey clip failed',
      })
      if (ok) logActivity(`Saved hotkey clip (${map ?? 'unknown map'})`)
      else complete = false
    }

    // ── Timeline clips (kills, deaths, objectives) ─────────────────────────
    if (timeline) {
      if (!await this.extractTimelineClips({
        videoPath, vodDurationMs, timeline, analysisJobId, game, map, agent, out: extractedClipIds,
      }, false)) complete = false
    }

    this._finalizeExtraction(extractedClipIds, timeline, map, notifySilent)

    hotkeyBookmarks.length = 0
    this.ctx.onClipsExtracted?.(extractedClipIds.length)
    return complete
  }

  /**
   * Timeline clips (kills, 3K/4K/ace/clutch, deaths, objectives) — used by the late-retry path
   * when match details weren't available at match end. A 0-kill match still gets its deaths.
   */
  async extractKillClipsOnly(
    videoPath: string,
    timeline: MatchData,
    analysisJobId: string | null,
    game: ClipGame = 'valorant',
  ): Promise<void> {
    const { clipExtractor, logActivity, notifySilent } = this.ctx

    if (!await this.probeSource(videoPath, 'LateClipExtract', 'Late clip extraction')) return

    if (!timelineHasClipMoments(timeline)) {
      log.warn('[LateClipExtract] No kills, deaths or objectives in timeline — nothing to clip')
      return
    }

    const vodDurationMs = await clipExtractor.probeDurationMs(videoPath)
    const extractedClipIds: string[] = []

    await this.extractTimelineClips({
      videoPath, vodDurationMs, timeline, analysisJobId, game,
      map: timeline.map ?? null, agent: timeline.agent ?? null, out: extractedClipIds,
    }, true)

    if (extractedClipIds.length > 0) {
      logActivity(`${extractedClipIds.length} late-extracted clip${extractedClipIds.length === 1 ? '' : 's'} saved`)
      this.ctx.notifyMainWindow('clips:new', extractedClipIds)
      this.ctx.onClipsExtracted?.(extractedClipIds.length)
      this.showClipsReady(extractedClipIds, notifySilent, true)
    }
  }


  /** "Clips Ready" toast that leads with the best play: click opens it, Share copies its link. */
  private showClipsReady(extractedClipIds: string[], notifySilent: () => boolean, late: boolean): void {
    const records = extractedClipIds
      .map(id => this.ctx.clipStore.getById(id))
      .filter((c): c is ClipRecord => !!c)
    const notice = clipsReadyNotice(records, extractedClipIds.length, late)
    const openClip = this.ctx.openClip
    showAppNotification({
      title: notice.title,
      body: notice.body,
      silent: notifySilent(),
      ...(openClip ? {
        onClick: () => openClip(notice.bestClipId),
        ...(notice.bestClipId ? {
          actions: notice.actions,
          onAction: () => openClip(notice.bestClipId, { share: true }),
        } : {}),
      } : {}),
    })
  }

  private _finalizeExtraction(
    extractedClipIds: string[],
    timeline: MatchData | null,
    map: string | null,
    notifySilent: () => boolean,
  ): void {
    if (extractedClipIds.length > 0) {
      this.ctx.logActivity(`${extractedClipIds.length} clip${extractedClipIds.length === 1 ? '' : 's'} saved from match`)
      this.ctx.notifyMainWindow('clips:new', extractedClipIds)
      this.showClipsReady(extractedClipIds, notifySilent, false)
    } else {
      const killCount  = timeline?.playerKills?.length ?? 0
      const hotkeyCount = this.ctx.hotkeyBookmarks.length
      if (killCount === 0 && hotkeyCount === 0) {
        this.ctx.logActivity('No clips extracted — no kills in timeline (MatchDetails may not be ready yet) and no hotkey bookmarks')
      } else if (killCount === 0) {
        this.ctx.logActivity('No kill clips extracted — no kills in timeline; hotkey clips may have been saved')
      } else if (timeline?.game === 'lol') {
        this.ctx.logActivity(formatLolClipsSkippedActivity(killCount))
      } else {
        this.ctx.logActivity('No clips extracted — all kills lacked video timestamps')
      }
      log.info(`[ClipExtract] 0 clips produced — kills=${killCount} hotkeys=${hotkeyCount} timeline=${!!timeline}`)
    }
  }
}
