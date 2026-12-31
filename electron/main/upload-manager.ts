import { clientVersionHeaders, noteAnalysisJob } from './analysis-trace'
import { backgroundWork } from './background-work'
import { parseRetryAfter, UploadRateLimitError, uploadRateLimitScope } from './upload-rate-limit'
import fs from 'fs'
import { createHash } from 'crypto'
import http from 'http'
import https from 'https'
import type { ClientRequest } from 'http'
import { Readable } from 'stream'
import path from 'path'
import { app } from 'electron'
import { AuthManager } from './auth-manager'
import { MatchData } from './riot-local-api'
import { ActivationPipelineError, UpgradeRequiredError, activationPipelineMessage } from './errors'
import { prepareMatchDataForUpload, submissionContextFromTimeline, gameModeForApi } from './match-data-payload'
import type { CoachingSubmissionExtras } from './match-coaching-context'
import type { DuelMomentManifest } from './moment-picker'
import { reportPipelineError } from './pipeline-errors'
import {
  clearMultipartState,
  multipartStatePath,
  serverCompletedParts,
  withCompletedPart,
  writeMultipartState,
  type MultipartResumeState,
} from './multipart-upload-state'
import { getApiBaseUrl } from './api-base'
import { matchLinkFields } from './match-link-fields'
import { submissionFocusAreas } from '../../src/lib/submission-focus'
import { UploadRequestError, annotateTlsFailure, apiRequestStage, apiRequestTimeout, isAmbiguousApiPostError } from './upload-request-errors'

export interface UploadOptions {
  videoPath: string
  riotName: string
  riotTag: string
  game: string
  map: string | null
  agent: string | null
  timeline: MatchData | null
  onProgress: (pct: number) => void
  /** Awaited after S3 upload, before complete() — e.g. wait for Riot enrich. */
  beforeComplete?: () => Promise<void>
  /** Opt-in for anonymised training use of archived VODs (storage is separate). */
  /** Supported rank and client-version context for coaching. */
  coachingExtras?: CoachingSubmissionExtras
  /** Explicit request for this recording, optional for automatic submissions. */
  focusAreas?: string[]
  /** Skip heavy match_data on presign — sent at complete() instead. */
  deferMatchDataOnPresign?: boolean
  /** Latest coaching extras (e.g. after parallel Riot enrich). Used at complete(). */
  getCoachingExtras?: () => CoachingSubmissionExtras | undefined
  /** Duel windows for coaching — may gain clip_s3_key after prepareDuelClips. */
  duelMoments?: DuelMomentManifest[]
  /** Runs after VOD multipart completes (serialized). */
  prepareDuelClips?: (jobId: string, videoPath: string) => Promise<DuelMomentManifest[]>
  /** Local recording id — enables multipart resume state on disk, and ties the upload to its recording. */
  recordingId?: string | null
  /** The recording's match id, used while the timeline has none. */
  matchId?: string | null
  /** Claim the one-time server onboarding entitlement for this exact recording. */
  onboardingBonus?: boolean
  onboardingAdminTest?: boolean
}

export interface DuelClipPresign {
  moment_id: string
  s3_key: string
  upload_url: string
}

/** Larger read buffer for S3 PUT streaming (default fs stream is 64 KB). */
const S3_UPLOAD_READ_HIGH_WATER_MARK = 1024 * 1024

/** Parallel part uploads — lower concurrency is more reliable on home WiFi. */
const S3_MULTIPART_CONCURRENCY = 2

/**
 * Keep-alive while one long S3 upload runs. The API cleans uploads with no activity for 3 h,
 * and a single multipart/PUT upload sends it nothing else, so ping it every 10 min.
 */
const UPLOAD_HEARTBEAT_INTERVAL_MS = 10 * 60_000

/** Shared HTTPS agent — keep-alive reduces TLS handshakes on multipart retries. */
const s3UploadAgent = new https.Agent({ keepAlive: true, maxSockets: 4 })

interface PresignMultipartPart {
  part_number: number
  upload_url: string
}

interface PresignResponse {
  job_id: string
  multipart?: boolean
  upload_url?: string
  upload_id?: string
  part_size?: number
  parts?: PresignMultipartPart[]
  uploaded_parts?: unknown
}

interface MultipartScope {
  signal: AbortSignal
  requests: Set<ClientRequest>
  onProgress?: () => void
}

interface UploadedPart {
  part_number: number
  etag: string
}

function isPresignPart(value: unknown): value is PresignMultipartPart {
  if (typeof value !== 'object' || value === null) return false
  const part = value as Partial<PresignMultipartPart>
  return typeof part.part_number === 'number' && typeof part.upload_url === 'string'
}

function parsePresignResponse(raw: Record<string, unknown>): PresignResponse {
  return {
    job_id: raw.job_id == null ? '' : String(raw.job_id),
    multipart: raw.multipart === true,
    upload_url: typeof raw.upload_url === 'string' ? raw.upload_url : undefined,
    upload_id: typeof raw.upload_id === 'string' ? raw.upload_id : undefined,
    part_size: typeof raw.part_size === 'number' ? raw.part_size : undefined,
    parts: Array.isArray(raw.parts) ? raw.parts.filter(isPresignPart) : undefined,
    uploaded_parts: raw.uploaded_parts,
  }
}

export interface UploadResult {
  job_id: string
  duel_moments?: DuelMomentManifest[]
}

/** Ties this upload to its recording and match; read at call time, the match id can arrive mid-upload. */
function uploadLinkFields(opts: Pick<UploadOptions, 'recordingId' | 'game' | 'matchId' | 'timeline'>) {
  return matchLinkFields({ recordingUid: opts.recordingId, game: opts.game, matchId: opts.timeline?.matchId ?? opts.matchId })
}

export function buildArchivePresignBody(opts: UploadOptions, totalBytes: number, uploadKey: string): Record<string, unknown> {
  const submissionCtx = submissionContextFromTimeline(opts.timeline ?? null, opts.coachingExtras)
  return {
    file_size_bytes: totalBytes,
    upload_key: uploadKey,
    ...uploadLinkFields(opts),
    riot_name:  opts.riotName,
    riot_tag:   opts.riotTag,
    game:       opts.game,
    map:        submissionCtx.map ?? opts.map,
    agent:      submissionCtx.agent ?? opts.agent,
    game_mode:  submissionCtx.game_mode,
    match_data: submissionCtx.match_data,
    ally_agents: submissionCtx.ally_agents,
    enemy_agents: submissionCtx.enemy_agents,
    rank_snapshot: submissionCtx.rank_snapshot,
  }
}

export function buildDesktopPresignBody(
  opts: UploadOptions,
  totalBytes: number,
): Record<string, unknown> {
  const submissionCtx = submissionContextFromTimeline(opts.timeline ?? null, opts.coachingExtras)
  return {
    riot_name: opts.riotName,
    riot_tag: opts.riotTag,
    game: opts.game,
    map: submissionCtx.map ?? opts.map,
    agent: submissionCtx.agent ?? opts.agent,
    game_mode: submissionCtx.game_mode,
    file_size_bytes: totalBytes,
    focus_areas: submissionFocusAreas(opts.focusAreas),
    ...(opts.recordingId ? { client_recording_id: opts.recordingId } : {}),
    ...uploadLinkFields(opts),
    ...(opts.onboardingBonus ? { onboarding_bonus: true } : {}),
    ...(opts.onboardingAdminTest ? { onboarding_admin_test: true } : {}),
    ...(opts.deferMatchDataOnPresign ? {} : {
      match_data: submissionCtx.match_data,
      duel_moments: submissionCtx.duel_moments,
      ally_agents: submissionCtx.ally_agents,
      enemy_agents: submissionCtx.enemy_agents,
      rank_snapshot: submissionCtx.rank_snapshot,
    }),
  }
}

/** Only the analysis presign, and only with a recording id: see _apiPost. */
function isReplaySafePresign(url: string, body: string): boolean {
  if (new URL(url).pathname !== '/api/desktop-submissions/presign') return false
  const id = (JSON.parse(body) as { client_recording_id?: unknown }).client_recording_id
  return typeof id === 'string' && id.length > 0
}

/** No answer came back at all. An error answer (5xx) is not repeated: the request did run and failed. */
function isLostReply(error: unknown): boolean {
  if (!isAmbiguousApiPostError(error) || (error as { statusCode?: number }).statusCode !== undefined) return false
  return !/HTTP \d{3}/.test(error instanceof Error ? error.message : String(error))
}

/** 409 while the first, slow presign for this recording is still running on the server. */
function isUploadInProgressReply(error: unknown): boolean {
  return error instanceof Error && error.message === 'upload_in_progress'
    && (error as { statusCode?: number }).statusCode === 409
}

export interface ArchiveUploadResult {
  archive_id: string
  playback_url?: string
}

import { userPendingJobPath } from './user-data-paths'
import { readPendingJobRegistry, savePendingJobEntry, removePendingJobEntry, type PendingJob } from './pending-job-registry'

let pendingJobUserId: number | null = null

export function setPendingJobUserScope(userId: number | null): void { pendingJobUserId = userId }
export function getPendingJobUserScope(): number | null { return pendingJobUserId }

function pendingJobPath(userId: number | null): string {
  return userId != null ? userPendingJobPath(userId) : path.join(app.getPath('userData'), 'pending-job.json')
}

/** Save every presigned job under the owner captured before its request began. */
export function savePendingJob(jobId: string, context?: { agent?: string | null; map?: string | null; game?: string }, userId = pendingJobUserId): void {
  try {
    savePendingJobEntry(pendingJobPath(userId), userId, {
      job_id: jobId, savedAt: Date.now(),
      agent: context?.agent ?? undefined, map: context?.map ?? undefined, game: context?.game,
    })
  } catch (error) { console.warn('[PendingJobs] Could not persist recovery job:', error) }
}

export function clearPendingJob(jobId: string, userId = pendingJobUserId): void {
  clearPendingJobForUser(userId, jobId)
}

export function clearPendingJobForUser(userId: number | null, jobId: string): void {
  try { removePendingJobEntry(pendingJobPath(userId), userId, jobId) }
  catch (error) { console.warn('[PendingJobs] Could not clear recovery job:', error) }
}

export function readPendingJobsForUser(userId: number | null): PendingJob[] {
  try { return readPendingJobRegistry(pendingJobPath(userId), userId) }
  catch (error) { console.warn('[PendingJobs] Could not read recovery jobs:', error); return [] }
}

/** Single-row view retained for diagnostics; recovery consumes readPendingJobsForUser. */
export function readPendingJobForUser(userId: number | null): PendingJob | null {
  return readPendingJobsForUser(userId)[0] ?? null
}
export function readPendingJob(): PendingJob | null { return readPendingJobForUser(pendingJobUserId) }

export class UploadManager {
  private static readonly S3_UPLOAD_MAX_ATTEMPTS = 5
  private static readonly S3_UPLOAD_RETRY_BASE_MS = 2_000
  /** Full presign → S3 → complete cycles when the connection keeps dropping. */
  private static readonly FULL_UPLOAD_MAX_ATTEMPTS = 4

  private _s3Requests = new Set<ClientRequest>()
  private _abortGeneration = 0
  private _s3PartRequests = new Set<ClientRequest>()
  private _uploadAborted = false
  /** Analysis submissions are protected only while their transfer is running. */
  private _activeUploads = new Set<string>()
  /** Recently completed cloud saves. */
  private _recentUploads = new Set<string>()
  private _apiCooldowns = new Map<string, number>()

  constructor(private auth: AuthManager) {}

  /** Abort any in-progress S3 upload immediately (user cancel, logout, app quit). */
  abort(): void {
    this._abortGeneration++
    this._uploadAborted = true
    const err = new ActivationPipelineError(
      'upload_aborted_by_user',
      activationPipelineMessage('upload_aborted_by_user', 'Upload cancelled'),
    )
    this._destroyActiveUploads(err)
  }

  private _destroyActiveUploads(err: Error): void {
    for (const req of this._s3Requests) req.destroy(err)
    this._s3Requests.clear()
    for (const req of this._s3PartRequests) {
      req.destroy(err)
    }
    this._s3PartRequests.clear()
  }

  private _stallUploadError(): ActivationPipelineError {
    return new ActivationPipelineError(
      'upload_stalled',
      activationPipelineMessage('upload_stalled', 'S3 upload stalled — no progress for 120 seconds'),
    )
  }

  private _normalizeUploadError(err: unknown): Error {
    if (err instanceof ActivationPipelineError) return err
    if (this._uploadAborted) {
      return new ActivationPipelineError(
        'upload_aborted_by_user',
        activationPipelineMessage('upload_aborted_by_user', 'Upload cancelled'),
      )
    }
    if (err instanceof UploadRequestError) return err
    const msg = err instanceof Error ? err.message : String(err)
    const lower = msg.toLowerCase()
    if (/upload_stalled|upload stalled/i.test(lower)) {
      return new ActivationPipelineError('upload_stalled', msg)
    }
    if (
      /socket hang up|econnreset|epipe|enetunreach|ehostunreach|econnaborted|etimedout|enotfound|eai_again|network/i.test(
        lower,
      )
    ) {
      return new ActivationPipelineError(
        'upload_network_interrupted',
        activationPipelineMessage('upload_network_interrupted', msg),
      )
    }
    return err instanceof Error ? err : new Error(msg)
  }

  /**
   * Upload a recording using the two-step direct-S3 flow:
   *   1. POST /presign  → get a presigned S3 PUT URL (tiny JSON request)
   *   2. PUT <s3-url>   → stream the file directly to S3 (bypasses nginx)
   *   3. POST /complete → confirm upload and queue analysis (tiny JSON request)
   */
  async upload(opts: UploadOptions): Promise<UploadResult> {
    if (this._activeUploads.has(opts.videoPath)) {
      throw new ActivationPipelineError(
        'upload_already_in_progress',
        activationPipelineMessage('upload_already_in_progress', 'This recording is already uploading'),
      )
    }
    this._activeUploads.add(opts.videoPath)
    try {
      return await this._doUpload(opts)
    } finally {
      // A completed upload may later be refunded/failed by analysis. The persisted
      // recording/job state governs retries; a process-lifetime path cache must not.
      this._activeUploads.delete(opts.videoPath)
    }
  }

  /** Save a recording to cloud without queuing analysis (archive quota, not analysis quota). */
  async archiveUpload(opts: UploadOptions): Promise<ArchiveUploadResult> {
    if (this._recentUploads.has(`archive:${opts.videoPath}`)) {
      throw new Error('This recording was already archived recently')
    }
    const generation = this._abortGeneration
    this._uploadAborted = false
    let result: ArchiveUploadResult | undefined
    for (let attempt = 0; attempt < UploadManager.FULL_UPLOAD_MAX_ATTEMPTS; attempt++) {
      this._checkCancelled(generation)
      try {
        result = await this._doArchiveUpload(opts)
        break
      } catch (err) {
        this._checkCancelled(generation)
        // Long matches can outlive a presigned URL. Obtain a new archive session.
        if ((!this._isExpiredUploadSessionError(err) && !this._isRetryableUploadError(err)) || attempt === UploadManager.FULL_UPLOAD_MAX_ATTEMPTS - 1) throw err
      }
    }
    if (!result) throw new Error('Cloud save failed')
    this._recentUploads.add(`archive:${opts.videoPath}`)
    if (this._recentUploads.size > 20) {
      const [first] = this._recentUploads
      this._recentUploads.delete(first)
    }
    return result
  }

  /** Queue analysis for a recording already saved to cloud. */
  async analyseArchive(
    archiveId: string,
    game: string,
    timeline?: MatchData | null,
    coachingExtras?: CoachingSubmissionExtras,
    focusAreas?: string[],
  ): Promise<UploadResult> {
    const apiUrl = getApiBaseUrl()
    const token = this.auth.getToken()
    if (!token) throw new Error('Not authenticated')

    const ctx = submissionContextFromTimeline(timeline ?? null, coachingExtras)
    const body = JSON.stringify({
      game,
      focus_areas: submissionFocusAreas(focusAreas),
      map: ctx.map,
      agent: ctx.agent,
      game_mode: ctx.game_mode,
      match_data: ctx.match_data,
      duel_moments: ctx.duel_moments,
      ally_agents: ctx.ally_agents,
      enemy_agents: ctx.enemy_agents,
      rank_snapshot: ctx.rank_snapshot,
    })

    const response = await this._apiPost(
      `${apiUrl}/api/recordings/archive/${archiveId}/analyse`,
      body,
      token,
    )
    return { job_id: String(response.job_id) }
  }

  /** Re-queue analysis for a failed desktop submission (VOD already on S3). */
  async retrySubmission(jobId: string, focusAreas?: string[]): Promise<void> {
    const apiUrl = getApiBaseUrl()
    const token = this.auth.getToken()
    if (!token) throw new Error('Not authenticated')

    await this._apiPost(
      `${apiUrl}/api/desktop-submissions/${jobId}/retry`,
      JSON.stringify({ focus_areas: submissionFocusAreas(focusAreas) }),
      token,
    )
  }

  private async _doUpload(opts: UploadOptions): Promise<UploadResult> {
    let lastErr: unknown
    const generation = this._abortGeneration
    this._uploadAborted = false
    for (let fullAttempt = 1; fullAttempt <= UploadManager.FULL_UPLOAD_MAX_ATTEMPTS; fullAttempt++) {
      this._checkCancelled(generation)
      try {
        return await this._doUploadOnce(opts, fullAttempt)
      } catch (err) {
        lastErr = err
        const retryable = this._isRetryableUploadError(err) || this._isExpiredUploadSessionError(err)
        if (!retryable || fullAttempt >= UploadManager.FULL_UPLOAD_MAX_ATTEMPTS) {
          throw this._normalizeUploadError(err)
        }
        const delay = UploadManager.S3_UPLOAD_RETRY_BASE_MS * fullAttempt * 3
        const msg = err instanceof Error ? err.message : String(err)
        console.warn(
          `[UploadManager] Full upload failed (cycle ${fullAttempt}/${UploadManager.FULL_UPLOAD_MAX_ATTEMPTS}): ${msg} — fresh presign in ${delay}ms`,
        )
        opts.onProgress(Math.max(3, 8 - fullAttempt))
        await new Promise((resolve) => setTimeout(resolve, delay))
      }
    }
    throw this._normalizeUploadError(lastErr)
  }

  private async _doUploadOnce(opts: UploadOptions, fullAttempt: number): Promise<UploadResult> {
    const generation = this._abortGeneration
    await backgroundWork.wait(() => this._checkCancelled(generation))
    const apiUrl = getApiBaseUrl()
    const token = this.auth.getToken()
    if (!token) throw new Error('Not authenticated')

    if (!fs.existsSync(opts.videoPath)) {
      throw new Error(`Recording file not found: ${opts.videoPath}`)
    }
    const totalBytes = fs.statSync(opts.videoPath).size

    const ownerUserId = pendingJobUserId

    // ── Step 1: get presigned URL ──────────────────────────────────────────
    opts.onProgress(3)
    const presignBody = JSON.stringify(buildDesktopPresignBody(opts, totalBytes))
    const presign = parsePresignResponse(await this._apiPost(
      `${apiUrl}/api/desktop-submissions/presign`,
      presignBody,
      token,
    ))
    const job_id = presign.job_id
    if (!job_id) throw new Error('Presign response missing job_id')

    // Persist job_id immediately — if the app crashes during upload or
    // analysis, the user can resume polling from the next launch.
    savePendingJob(job_id, { agent: opts.agent ?? undefined, map: opts.map ?? undefined, game: opts.game }, ownerUserId)
    noteAnalysisJob({ jobId: job_id, game: opts.game, clientRecordingId: opts.recordingId ?? null })
    this._checkCancelled(generation)

    const stopHeartbeat = this._startUploadHeartbeat(job_id, token, generation)
    try {
      return await this._finishUploadOnce(opts, fullAttempt, presign, job_id, token, generation, apiUrl, totalBytes, stopHeartbeat, ownerUserId)
    } finally {
      stopHeartbeat.stop()
    }
  }

  /**
   * Ping /heartbeat every 10 min until stopped or the upload is cancelled. Heartbeat
   * failures are logged and ignored — they must never fail the upload.
   */
  private _startUploadHeartbeat(jobId: string, token: string, generation: number): {
    stop: () => void
    setProgress: (pct: number) => void
  } {
    let progress = 0
    let stopped = false
    const timer = setInterval(() => {
      if (stopped) return
      if (this._uploadAborted || generation !== this._abortGeneration) {
        stopped = true
        clearInterval(timer)
        return
      }
      this._apiPostOnce(
        `${getApiBaseUrl()}/api/desktop-submissions/${jobId}/heartbeat`,
        JSON.stringify({ progress }),
        token,
      ).catch((err) => {
        console.warn('[UploadManager] Upload heartbeat failed (ignored):', err instanceof Error ? err.message : err)
      })
    }, UPLOAD_HEARTBEAT_INTERVAL_MS)
    timer.unref?.()
    return {
      stop: () => { stopped = true; clearInterval(timer) },
      setProgress: (pct) => { progress = Math.max(0, Math.min(100, Math.round(pct))) },
    }
  }

  private async _finishUploadOnce(
    opts: UploadOptions,
    fullAttempt: number,
    presign: ReturnType<typeof parsePresignResponse>,
    job_id: string,
    token: string,
    generation: number,
    apiUrl: string,
    totalBytes: number,
    heartbeat: { setProgress: (pct: number) => void },
    ownerUserId: number | null,
  ): Promise<UploadResult> {
    const onProgress = (pct: number) => { heartbeat.setProgress(pct); opts.onProgress(pct) }

    const completeExtras = () => opts.getCoachingExtras?.() ?? opts.coachingExtras
    const resolveDuelMoments = async (): Promise<DuelMomentManifest[] | undefined> => {
      const completeCtx = submissionContextFromTimeline(opts.timeline ?? null, completeExtras())
      if (!opts.prepareDuelClips) {
        return opts.duelMoments ?? completeCtx.duel_moments
      }

      try {
        let payload = await opts.prepareDuelClips(job_id, opts.videoPath)
        const uploaded = payload.filter((m) => m.clip_s3_key?.trim()).length
        if (payload.length > 0 && uploaded === 0) {
          console.warn('[UploadManager] Duel clip upload returned 0 keys — retrying once')
          payload = await opts.prepareDuelClips(job_id, opts.videoPath)
        }
        return payload
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error('[UploadManager] Duel clip upload failed:', err)
        reportPipelineError('duel-clips', `Duel clip upload failed during complete(): ${msg}`, {
          jobId: job_id,
          videoFile: path.basename(opts.videoPath),
          stack: err instanceof Error ? err.stack?.slice(0, 2000) : undefined,
        })
        try {
          const retry = await opts.prepareDuelClips!(job_id, opts.videoPath)
          return retry
        } catch (retryErr) {
          console.error('[UploadManager] Duel clip retry failed:', retryErr)
          return completeCtx.duel_moments ?? opts.duelMoments
        }
      }
    }

    // ── Step 2: stream file directly to S3 ────────────────────────────────
    // Remux already finished before upload(). Run VOD multipart first, then duel
    // extract/upload — avoids dual disk reads saturating the drive during post-match.
    opts.onProgress(8)
    this._checkCancelled(generation)
    let uploadParts: UploadedPart[] | undefined
    if (presign.multipart && presign.parts?.length && presign.part_size) {
      const concurrency = fullAttempt >= 2 ? 1 : S3_MULTIPART_CONCURRENCY
      uploadParts = await this._putToS3Multipart(
        opts.videoPath,
        totalBytes,
        presign.parts,
        presign.part_size,
        onProgress,
        concurrency,
        {
          recordingId: opts.recordingId ?? null,
          jobId: job_id,
          uploadId: presign.upload_id ?? null,
          ownerUserId,
          uploadedParts: presign.uploaded_parts,
        },
      )
    } else if (presign.upload_url) {
      await this._putToS3(presign.upload_url, opts.videoPath, totalBytes, onProgress)
    } else {
      throw new Error('Presign response missing upload_url or multipart parts')
    }

    if (opts.beforeComplete) {
      await opts.beforeComplete()
    }

    // ── Step 3: confirm and queue analysis ────────────────────────────────
    // Re-send match context at complete() time so it can override/supplement
    // presign-time data (e.g. if Riot MatchDetails arrived late).
    const duelMomentsPayload = await resolveDuelMoments()
    this._checkCancelled(generation)
    // Clip preparation adds the measured file duration; serialize it after preparation.
    const completeCtx = submissionContextFromTimeline(opts.timeline ?? null, completeExtras())
    // An empty selection is authoritative for a partial recording with no eligible events.
    const duelMomentsForComplete = duelMomentsPayload ?? completeCtx.duel_moments ?? opts.duelMoments
    await this._apiPost(
      `${apiUrl}/api/desktop-submissions/complete`,
      JSON.stringify({
        job_id,
        ...uploadLinkFields(opts),
        focus_areas: submissionFocusAreas(opts.focusAreas),
        agent:      completeCtx.agent ?? opts.agent ?? undefined,
        map:        completeCtx.map ?? opts.map ?? undefined,
        game_mode:  completeCtx.game_mode ?? gameModeForApi(opts.timeline?.gameMode) ?? undefined,
        match_data: completeCtx.match_data ?? prepareMatchDataForUpload(opts.timeline ?? null, completeExtras()),
        duel_moments: duelMomentsForComplete,
        ally_agents: completeCtx.ally_agents,
        enemy_agents: completeCtx.enemy_agents,
        rank_snapshot: completeCtx.rank_snapshot,
        ...(uploadParts ? { upload_parts: uploadParts } : {}),
      }),
      token
    )
    opts.onProgress(100)
    if (opts.recordingId) {
      clearMultipartState(multipartStatePath(app.getPath('userData'), opts.recordingId, ownerUserId))
    }

    return { job_id, duel_moments: duelMomentsPayload }
  }

  private async _doArchiveUpload(opts: UploadOptions): Promise<ArchiveUploadResult> {
    const generation = this._abortGeneration
    await backgroundWork.wait(() => this._checkCancelled(generation))
    const apiUrl = getApiBaseUrl()
    const token = this.auth.getToken()
    if (!token) throw new Error('Not authenticated')

    if (!fs.existsSync(opts.videoPath)) {
      throw new Error(`Recording file not found: ${opts.videoPath}`)
    }
    const totalBytes = fs.statSync(opts.videoPath).size

    opts.onProgress(3)
    const file = fs.statSync(opts.videoPath)
    const uploadKey = createHash('sha256').update(JSON.stringify([path.resolve(opts.videoPath), file.size, file.mtimeMs, opts.game])).digest('hex')
    const presignBody = JSON.stringify(buildArchivePresignBody(opts, totalBytes, uploadKey))
    const archivePresign = await this._apiPost(
      `${apiUrl}/api/recordings/archive/presign`,
      presignBody,
      token,
    )
    this._checkCancelled(generation)
    const archive_id = String(archivePresign.archive_id ?? '')
    if (archive_id && archivePresign.status === 'archived') { opts.onProgress(100); return { archive_id } }
    const upload_url = String(archivePresign.upload_url ?? '')
    if (!archive_id || !upload_url) {
      throw new Error('Archive presign response missing archive_id or upload_url')
    }

    opts.onProgress(8)
    await this._putToS3(upload_url, opts.videoPath, totalBytes, opts.onProgress)

    this._checkCancelled(generation)
    const completeCtx = submissionContextFromTimeline(opts.timeline ?? null, opts.coachingExtras)
    const complete = await this._apiPost(
      `${apiUrl}/api/recordings/archive/complete`,
      JSON.stringify({
        archive_id:      archive_id,
        ...uploadLinkFields(opts),
        agent:           completeCtx.agent ?? opts.agent ?? undefined,
        map:             completeCtx.map ?? opts.map ?? undefined,
        game_mode:       completeCtx.game_mode ?? gameModeForApi(opts.timeline?.gameMode) ?? undefined,
        match_data:      completeCtx.match_data ?? prepareMatchDataForUpload(opts.timeline ?? null, opts.coachingExtras),
        ally_agents:     completeCtx.ally_agents,
        enemy_agents:    completeCtx.enemy_agents,
        rank_snapshot:   completeCtx.rank_snapshot,
        file_size_bytes: totalBytes,
      }),
      token,
    )
    opts.onProgress(100)

    return {
      archive_id,
      playback_url: typeof complete.playback_url === 'string' ? complete.playback_url : undefined,
    }
  }

  /** Backfill match_data on a queued/processing job when Riot stats arrive after upload started. */
  async patchMatchData(
    jobId: string,
    timeline: MatchData | null,
    coachingExtras?: CoachingSubmissionExtras,
  ): Promise<void> {
    const token = this.auth.getToken()
    if (!token || !timeline) return
    const match_data = prepareMatchDataForUpload(timeline, coachingExtras)
    if (!shouldPatchMatchData(match_data)) return

    const apiUrl = getApiBaseUrl()
    const ctx = submissionContextFromTimeline(timeline, coachingExtras)
    await this._apiPost(
      `${apiUrl}/api/desktop-submissions/${jobId}/match-data`,
      JSON.stringify({
        ...matchLinkFields({ game: timeline.game ?? 'valorant', matchId: timeline.matchId }),
        match_data,
        duel_moments: ctx.duel_moments,
        ally_agents: ctx.ally_agents,
        enemy_agents: ctx.enemy_agents,
          rank_snapshot: ctx.rank_snapshot,
      }),
      token,
    )
  }

  /** Presigned PUT URLs for pre-extracted duel clip MP4s. */
  async presignDuelClips(jobId: string, momentIds: string[]): Promise<DuelClipPresign[]> {
    const token = this.auth.getToken()
    if (!token) throw new Error('Not authenticated')
    const apiUrl = getApiBaseUrl()
    const response = await this._apiPost(
      `${apiUrl}/api/desktop-submissions/${jobId}/duel-clips/presign`,
      JSON.stringify({ moments: momentIds.map((moment_id) => ({ moment_id })) }),
      token,
    )
    const clips = response.clips
    if (!Array.isArray(clips) || clips.length === 0) {
      throw new Error('Duel clip presign returned no clips')
    }
    return clips as DuelClipPresign[]
  }

  /** PUT a small file (duel clip) to a presigned S3 URL. */
  putFileToS3(uploadUrl: string, filePath: string): Promise<void> {
    const totalBytes = fs.statSync(filePath).size
    return this._putToS3(uploadUrl, filePath, totalBytes, () => {})
  }

  /** Upload pre-extracted scout moment thumbnails for fast Smart Review. */
  async uploadScoutMoments(
    jobId: string,
    moments: Array<{
      timestamp_sec: number
      trigger: string
      round: number | null
      image_base64: string
    }>,
  ): Promise<void> {
    const token = this.auth.getToken()
    if (!token || moments.length === 0) return

    const apiUrl = getApiBaseUrl()
    await this._apiPost(
      `${apiUrl}/api/desktop-submissions/${jobId}/scout-moments`,
      JSON.stringify({ moments }),
      token,
    )
  }

  /** POST JSON to an API endpoint with Bearer auth. Returns parsed response body. */
  /** Waits before a lost presign reply is asked for again. */
  static readonly PRESIGN_REPLAY_DELAYS_MS: readonly number[] = [5_000, 20_000]

  private async _apiPost(url: string, body: string, token: string): Promise<Record<string, unknown>> {
    if (new URL(url).pathname === '/api/desktop-submissions/complete') {
      return this._completeApiPost(url, body, token)
    }
    // Presign and archive analyse can create jobs before a response is lost, so they are not
    // replayed. The one exception is a presign that names its recording: the API locks on that id
    // and hands back the job it already made instead of starting (and charging for) another.
    const generation = this._abortGeneration
    const replayDelays = isReplaySafePresign(url, body) ? UploadManager.PRESIGN_REPLAY_DELAYS_MS : []
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          return await this._apiPostOnce(url, body, token)
        } catch (error) {
          const delay = replayDelays[attempt]
          const stillPreparing = attempt > 0 && isUploadInProgressReply(error)
          if (delay === undefined || (!stillPreparing && !isLostReply(error))) throw error
          console.warn(`[UploadManager] Presign reply was lost — asking again in ${delay / 1000}s`)
          await new Promise((resolve) => setTimeout(resolve, delay))
          this._checkCancelled(generation)
          if (this.auth.getToken() !== token) throw error
        }
      }
    } catch (error) {
      if (!isAmbiguousApiPostError(error)) throw error
      const detail = error instanceof UploadRequestError ? error.diagnostics.detail
        : error instanceof Error ? error.message : String(error)
      const code = (error as NodeJS.ErrnoException | null)?.code || 'API_OUTCOME_UNCONFIRMED'
      const stage = apiRequestStage(url)
      throw new UploadRequestError(
        `upload_request_unconfirmed: The ${stage} request outcome could not be confirmed. Your recording is still saved. ${detail}`,
        url, stage, code, detail,
      )
    }
  }

  /** Completion is not replay-idempotent: a lost success must be resolved with a read. */
  private async _completeApiPost(url: string, body: string, token: string): Promise<Record<string, unknown>> {
    const generation = this._abortGeneration
    const jobId = JSON.parse(body).job_id as unknown
    const accepted = (result: unknown): result is Record<string, unknown> => {
      if (!result || typeof result !== 'object' || typeof jobId !== 'string') return false
      const value = result as Record<string, unknown>
      return value.job_id === jobId && typeof value.status === 'string'
        && ['queued', 'processing', 'completed'].includes(value.status)
    }
    try {
      const result = await this._apiPostOnce(url, body, token)
      this._checkCancelled(generation)
      if (!accepted(result)) {
        throw new UploadRequestError('Unexpected completion response shape', url, 'complete', 'INVALID_COMPLETION_RESPONSE', 'Response did not identify the requested job in an accepted state')
      }
      return result
    } catch (error) {
      if (!isAmbiguousApiPostError(error)) throw error
      this._checkCancelled(generation)
      if (typeof jobId === 'string' && this.auth.getToken() === token) {
        try {
          const status = await this.pollStatus(jobId)
          this._checkCancelled(generation)
          if (this.auth.getToken() === token && accepted(status)) {
            return { job_id: jobId, status: status.status }
          }
        } catch { /* Keep the original failure when the read cannot confirm acceptance. */ }
      }
      this._checkCancelled(generation)
      const detail = error instanceof Error ? error.message : String(error)
      throw new UploadRequestError(
        `upload_completion_unconfirmed: Upload completion could not be confirmed. Your recording is still saved. ${detail}`,
        url, 'complete', 'COMPLETION_UNCONFIRMED', detail,
      )
    }
  }

  private _apiPostOnce(url: string, body: string, token: string): Promise<Record<string, unknown>> {
    const cooldownKey = `${token}|${uploadRateLimitScope(url)}`
    const retryAt = this._apiCooldowns.get(cooldownKey)
    if (retryAt != null && retryAt > Date.now()) {
      return Promise.reject(new UploadRateLimitError(retryAt))
    }
    this._apiCooldowns.delete(cooldownKey)
    return new Promise((resolve, reject) => {
      const parsed = new URL(url)
      const proto = parsed.protocol === 'https:' ? https : http
      const req = proto.request({
        method: 'POST',
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname,
        headers: {
          'Content-Type':  'application/json',
          'Content-Length': Buffer.byteLength(body),
          'Authorization': `Bearer ${token}`,
          'Accept':        'application/json',
          ...clientVersionHeaders(),
        },
      }, (res) => {
        let data = ''
        res.on('data', (c) => data += c)
        res.on('error', (err) => reject(annotateTlsFailure(err, url, apiRequestStage(url))))
        res.on('end', () => {
          const status = res.statusCode ?? 0
          if (status === 401) this.auth.handleSessionRejection(token, status, undefined, url)
          if (status === 429) {
            const retryAt = parseRetryAfter(res.headers['retry-after'])
            if (retryAt !== null) this._apiCooldowns.set(cooldownKey, retryAt)
            reject(new UploadRateLimitError(retryAt))
            return
          }
          try {
            const json = JSON.parse(data)
            if (status === 403) this.auth.handleSessionRejection(token, status, json, url)
            if (status === 402) reject(new UpgradeRequiredError(
              json.message || 'Quota limit reached. Upgrade to continue.',
              json.error || 'analysis_limit_reached',
              json.upgrade_url || 'https://upforge.gg/pricing',
              json.ppa_url || 'https://upforge.gg/valorant/analyze',
            ))
            else if (status >= 400) {
              const code = typeof json.code === 'string' ? json.code : ''
              const apiMessage =
                (typeof json.error === 'string' && json.error) ||
                (typeof json.message === 'string' && json.message) ||
                ''
              if (status === 409 && code === 'upload_session_expired') {
                reject(new Error('upload_session_expired: multipart upload no longer valid on S3'))
              } else {
                reject(Object.assign(new Error(apiMessage || `Request failed (${status})`), { statusCode: status }))
              }
            }
            else resolve(json)
          } catch {
            const preview = data.slice(0, 200).replace(/\n/g, ' ').trim()
            console.error(`[UploadManager] Non-JSON HTTP ${status}: ${preview}`)
            if (status === 402) reject(new UpgradeRequiredError('Analysis limit reached. Upgrade to continue.'))
            else reject(new Error(`Unexpected server response (HTTP ${status})`))
          }
        })
      })
      req.on('error', (err) => reject(annotateTlsFailure(err, url, apiRequestStage(url))))
      req.setTimeout(30_000, () => req.destroy(apiRequestTimeout(url)))
      req.write(body)
      req.end()
    })
  }

  private _isRetryableUploadError(err: unknown): boolean {
    if (err instanceof UploadRequestError) return false
    const msg = err instanceof Error ? err.message : String(err)
    return /upload_stalled|upload stalled|socket hang up|ECONNRESET|ECONNABORTED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|network/i.test(msg)
      || /S3 upload failed \(HTTP 5\d\d\)|S3 part upload failed \(HTTP 5\d\d\)|Request failed \(5\d\d\)/i.test(msg)
      || /temporarily unavailable|service unavailable|slowdown|please reduce your request rate/i.test(msg)
  }

  /** S3 multipart session or presigned URL is no longer valid — need a fresh presign, not part-level retry. */
  private _isExpiredUploadSessionError(err: unknown): boolean {
    if (err instanceof UploadRequestError) return false
    const msg = err instanceof Error ? err.message : String(err)
    return /NoSuchUpload|upload session expired|upload_session_expired|Request has expired|ExpiredToken|Signature has expired|AuthorizationQueryParametersError/i.test(msg)
  }

  private async _withUploadRetry<T>(label: string, fn: () => Promise<T>, checkCancelled: () => void = () => {}): Promise<T> {
    let lastErr: unknown
    for (let attempt = 1; attempt <= UploadManager.S3_UPLOAD_MAX_ATTEMPTS; attempt++) {
      checkCancelled()
      if (this._uploadAborted) {
        throw new ActivationPipelineError(
          'upload_aborted_by_user',
          activationPipelineMessage('upload_aborted_by_user', 'Upload cancelled'),
        )
      }
      try {
        return await fn()
      } catch (err) {
        checkCancelled()
        lastErr = err
        if (this._isExpiredUploadSessionError(err)) {
          throw this._normalizeUploadError(err)
        }
        const retryable = this._isRetryableUploadError(err)
        if (!retryable || attempt >= UploadManager.S3_UPLOAD_MAX_ATTEMPTS) {
          throw this._normalizeUploadError(err)
        }
        const delay = UploadManager.S3_UPLOAD_RETRY_BASE_MS * attempt
        const msg = err instanceof Error ? err.message : String(err)
        console.warn(
          `[UploadManager] ${label} failed (attempt ${attempt}/${UploadManager.S3_UPLOAD_MAX_ATTEMPTS}): ${msg} — retrying in ${delay}ms`,
        )
        await new Promise((resolve) => setTimeout(resolve, delay))
      }
    }
    throw this._normalizeUploadError(lastErr)
  }

  /** Stream a local file via HTTP PUT to a presigned S3 URL. */
  private _putToS3(
    uploadUrl: string,
    filePath: string,
    totalBytes: number,
    onProgress: (pct: number) => void
  ): Promise<void> {
    const generation = this._abortGeneration
    return this._withUploadRetry('S3 upload', () =>
      backgroundWork.run(
        (signal) => this._putToS3Once(uploadUrl, filePath, totalBytes, onProgress, signal),
        () => this._checkCancelled(generation),
      ),
    )
  }

  private _checkCancelled(generation: number): void {
    if (this._uploadAborted || generation !== this._abortGeneration) {
      throw new ActivationPipelineError('upload_aborted_by_user', 'Upload cancelled')
    }
  }

  private _putToS3Once(
    uploadUrl: string,
    filePath: string,
    totalBytes: number,
    onProgress: (pct: number) => void,
    signal: AbortSignal,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const parsed = new URL(uploadUrl)
      const proto = parsed.protocol === 'https:' ? https : http
      const req = proto.request({
        method:   'PUT',
        hostname: parsed.hostname,
        port:     parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path:     parsed.pathname + parsed.search,
        agent:    parsed.protocol === 'https:' ? s3UploadAgent : undefined,
        headers: {
          'Content-Type':   'video/mp4',
          'Content-Length': totalBytes,
        },
      }, (res) => {
        let body = ''
        res.on('data', (c) => body += c)
        res.on('error', (err) => {
          req.destroy(err)
          reject(annotateTlsFailure(err, uploadUrl, 's3_upload'))
        })
        res.on('end', () => {
          clearInterval(stallCheck)
          this._s3Requests.delete(req)
          const status = res.statusCode ?? 0
          if (status >= 200 && status < 300) resolve()
          else reject(new Error(`S3 upload failed (HTTP ${status}): ${body.slice(0, 200)}`))
        })
      })

      req.on('error', (err) => reject(annotateTlsFailure(err, uploadUrl, 's3_upload')))
      // 60-minute cap — ~2.5 GB files at the fixed 720p preset
      req.setTimeout(60 * 60 * 1000, () => req.destroy(new Error('S3 upload timed out after 60 minutes')))

      this._s3Requests.add(req)

      let uploaded = 0
      let lastProgressAt = Date.now()
      const STALL_TIMEOUT_MS = 120_000
      const stallCheck = setInterval(() => {
        if (Date.now() - lastProgressAt > STALL_TIMEOUT_MS) {
          clearInterval(stallCheck)
          req.destroy(this._stallUploadError())
        }
      }, 5_000)

      if (!fs.existsSync(filePath)) {
        clearInterval(stallCheck)
        req.destroy(new Error(`Recording file not found: ${filePath}`))
        return
      }

      const stream = fs.createReadStream(filePath, { highWaterMark: S3_UPLOAD_READ_HIGH_WATER_MARK })
      stream.on('data', (chunk: Buffer | string) => {
        uploaded += typeof chunk === 'string' ? chunk.length : chunk.length
        lastProgressAt = Date.now()
        onProgress(Math.min(8 + Math.round((uploaded / totalBytes) * 91), 99))
      })
      const pause = () => req.destroy(signal.reason)
      signal.addEventListener('abort', pause, { once: true })
      req.on('close', () => {
        clearInterval(stallCheck)
        stream.destroy()
        this._s3Requests.delete(req)
        signal.removeEventListener('abort', pause)
      })
      stream.on('error', (err) => req.destroy(err))
      stream.pipe(req)
    })
  }

  private async _readFileSlice(filePath: string, start: number, length: number): Promise<Buffer> {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Recording file not found: ${filePath}`)
    }
    const fd = await fs.promises.open(filePath, 'r')
    try {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await fd.read(buffer, 0, length, start)
      return bytesRead === length ? buffer : buffer.subarray(0, bytesRead)
    } finally {
      await fd.close()
    }
  }

  private _putPartToS3(uploadUrl: string, body: Buffer, scope?: MultipartScope): Promise<string> {
    if (this._uploadAborted) {
      return Promise.reject(
        new ActivationPipelineError(
          'upload_aborted_by_user',
          activationPipelineMessage('upload_aborted_by_user', 'Upload cancelled'),
        ),
      )
    }

    const generation = this._abortGeneration
    const checkCancelled = () => {
      this._checkCancelled(generation)
      scope?.signal.throwIfAborted()
    }
    return this._withUploadRetry('S3 part upload', () => backgroundWork.run(
      (signal) => this._putPartToS3Once(uploadUrl, body, signal, scope),
      checkCancelled,
    ), checkCancelled)
  }

  private _putPartToS3Once(uploadUrl: string, body: Buffer, signal: AbortSignal, scope?: MultipartScope): Promise<string> {
    scope?.signal.throwIfAborted()
    if (this._uploadAborted) {
      return Promise.reject(
        new ActivationPipelineError(
          'upload_aborted_by_user',
          activationPipelineMessage('upload_aborted_by_user', 'Upload cancelled'),
        ),
      )
    }

    return new Promise((resolve, reject) => {
      const parsed = new URL(uploadUrl)
      const proto = parsed.protocol === 'https:' ? https : http
      const req = proto.request({
        method:   'PUT',
        hostname: parsed.hostname,
        port:     parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path:     parsed.pathname + parsed.search,
        agent:    parsed.protocol === 'https:' ? s3UploadAgent : undefined,
        headers:  { 'Content-Length': body.length },
      }, (res) => {
        let responseBody = ''
        res.on('data', (c) => { responseBody += c })
        res.on('error', (err) => {
          req.destroy(err)
          reject(annotateTlsFailure(err, uploadUrl, 's3_part'))
        })
        res.on('end', () => {
          this._s3PartRequests.delete(req)
          const status = res.statusCode ?? 0
          const etag = res.headers.etag
          if (status >= 200 && status < 300 && etag) {
            resolve(String(etag).replace(/"/g, ''))
          } else {
            reject(new Error(`S3 part upload failed (HTTP ${status}): ${responseBody.slice(0, 200)}`))
          }
        })
      })

      req.on('error', (err) => {
        this._s3PartRequests.delete(req)
        reject(annotateTlsFailure(err, uploadUrl, 's3_part'))
      })
      req.setTimeout(30 * 60 * 1000, () => {
        req.destroy(new Error('S3 part upload timed out after 30 minutes'))
      })

      const pause = () => req.destroy(signal.reason)
      const cancelPool = () => req.destroy(scope!.signal.reason)
      signal.addEventListener('abort', pause, { once: true })
      scope?.signal.addEventListener('abort', cancelPool, { once: true })
      req.on('close', () => {
        this._s3PartRequests.delete(req)
        scope?.requests.delete(req)
        signal.removeEventListener('abort', pause)
        scope?.signal.removeEventListener('abort', cancelPool)
      })
      this._s3PartRequests.add(req)
      scope?.requests.add(req)
      // Respect backpressure and report progress while a part is being sent,
      // not only after S3 acknowledges the entire part.
      const stream = Readable.from((function* () {
        for (let offset = 0; offset < body.length; offset += 64 * 1024) {
          yield body.subarray(offset, offset + 64 * 1024)
        }
      })(), { objectMode: false, highWaterMark: 64 * 1024 })
      stream.on('data', () => scope?.onProgress?.())
      stream.on('error', (err) => req.destroy(err))
      req.on('close', () => stream.destroy())
      stream.pipe(req)
    })
  }

  private async _putToS3Multipart(
    filePath: string,
    totalBytes: number,
    parts: PresignMultipartPart[],
    partSize: number,
    onProgress: (pct: number) => void,
    concurrency = S3_MULTIPART_CONCURRENCY,
    resume?: { recordingId: string | null; jobId: string; uploadId: string | null; ownerUserId: number | null; uploadedParts?: unknown },
  ): Promise<UploadedPart[]> {
    const generation = this._abortGeneration
    const pool = new AbortController()
    const scope: MultipartScope = { signal: pool.signal, requests: new Set() }
    const checkCancelled = () => {
      this._checkCancelled(generation)
      pool.signal.throwIfAborted()
    }
    const sortedParts = [...parts].sort((a, b) => a.part_number - b.part_number)
    if (!Number.isSafeInteger(partSize) || partSize <= 0 || !Number.isSafeInteger(totalBytes) || totalBytes <= 0
      || sortedParts.length !== Math.ceil(totalBytes / partSize)
      || sortedParts.some((part, index) => part.part_number !== index + 1 || !part.upload_url)) {
      throw new Error('Invalid multipart upload plan')
    }
    const results: UploadedPart[] = new Array(sortedParts.length)
    let uploaded = 0
    let nextIndex = 0
    let lastProgressAt = Date.now()

    scope.onProgress = () => { lastProgressAt = Date.now() }

    const stateFile = resume?.recordingId
      ? multipartStatePath(app.getPath('userData'), resume.recordingId, resume.ownerUserId)
      : null
    let resumeState: MultipartResumeState | null = null
    const completedParts = serverCompletedParts(resume?.uploadedParts, sortedParts.length)
    for (const done of completedParts) {
      results[done.part_number - 1] = done
      uploaded += Math.min(partSize, totalBytes - (done.part_number - 1) * partSize)
    }

    if (stateFile && resume?.uploadId && resume.recordingId) {
      resumeState = {
        version: 1,
        recordingId: resume.recordingId,
        jobId: resume.jobId,
        uploadId: resume.uploadId,
        partSize,
        totalBytes,
        completedParts,
        updatedAt: Date.now(),
      }
      writeMultipartState(stateFile, resumeState)
    }

    const STALL_TIMEOUT_MS = 120_000
    const stallCheck = setInterval(() => {
      if (backgroundWork.blocked) { lastProgressAt = Date.now(); return }
      if (Date.now() - lastProgressAt > STALL_TIMEOUT_MS) {
        clearInterval(stallCheck)
        pool.abort(this._stallUploadError())
      }
    }, 5_000)

    const uploadOne = async (index: number): Promise<void> => {
      if (results[index]) return
      const part = sortedParts[index]!
      const offset = (part.part_number - 1) * partSize
      const length = Math.min(partSize, totalBytes - offset)
      await backgroundWork.wait(checkCancelled)
      const buffer = await this._readFileSlice(filePath, offset, length)
      checkCancelled()
      const etag = await this._putPartToS3(part.upload_url, buffer, scope)
      checkCancelled()
      results[index] = { part_number: part.part_number, etag }
      uploaded += length
      lastProgressAt = Date.now()
      onProgress(Math.min(8 + Math.round((uploaded / totalBytes) * 91), 99))
      if (stateFile && resumeState) {
        resumeState = withCompletedPart(resumeState, { part_number: part.part_number, etag })
        writeMultipartState(stateFile, resumeState)
      }
    }

    try {
      const workers = Array.from(
        { length: Math.min(concurrency, sortedParts.length) },
        async () => {
          try {
            while (nextIndex < sortedParts.length) {
              checkCancelled()
              const index = nextIndex++
              await uploadOne(index)
            }
          } catch (err) {
            // First failure owns the error and cancels only this upload's requests.
            if (!pool.signal.aborted) pool.abort(err)
            throw err
          }
        },
      )
      // Do not return to the outer retry while sibling workers are still running.
      await Promise.allSettled(workers)
      checkCancelled()
      return results as UploadedPart[]
    } catch (err) {
      if (this._isExpiredUploadSessionError(err) && stateFile) {
        clearMultipartState(stateFile)
      }
      throw this._normalizeUploadError(err)
    } finally {
      clearInterval(stallCheck)
      for (const req of scope.requests) {
        req.destroy()
        this._s3PartRequests.delete(req)
      }
      scope.requests.clear()
    }
  }

  async pollStatus(jobId: string): Promise<{
    status: string
    progress?: number
    current_step?: string | null
    result?: Record<string, unknown>
    error?: string | null
    job_id?: string
    failure_diagnostics?: Record<string, unknown> | null
  }> {
    const apiUrl = getApiBaseUrl()
    const token = this.auth.getToken()
    if (!token) throw new Error('Not authenticated')

    return new Promise((resolve, reject) => {
      const url = new URL(`${apiUrl}/api/desktop-submissions/${jobId}/status`)
      const proto = url.protocol === 'https:' ? https : http
      const req = proto.get({
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname,
        headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json' }
      }, (res) => {
        let body = ''
        res.on('data', (chunk) => body += chunk)
        res.on('error', reject)
        res.on('end', () => {
          const httpStatus = res.statusCode ?? 0
          if (httpStatus === 401) this.auth.handleSessionRejection(token, httpStatus, undefined, url.pathname)
          try {
            const json = JSON.parse(body) as Record<string, unknown>
            if (httpStatus === 403) this.auth.handleSessionRejection(token, httpStatus, json, url.pathname)
            if (httpStatus === 404) {
              reject(new Error('Job not found'))
              return
            }
            if (httpStatus >= 400) {
              let msg = (json.error as string) || (json.message as string) || `Request failed (${httpStatus})`
              if (httpStatus >= 500 || /sqlstate|connection refused|queryexception/i.test(msg)) {
                msg = `Request failed (${httpStatus})`
              }
              reject(new Error(msg))
              return
            }
            resolve(json as {
              status: string
              progress?: number
              current_step?: string | null
              result?: Record<string, unknown>
              error?: string | null
              job_id?: string
              analysis_id?: number | null
              analysis_log_id?: number | null
              failure_diagnostics?: Record<string, unknown> | null
            })
          } catch {
            reject(new Error(httpStatus >= 400 ? `Request failed (${httpStatus})` : 'Invalid JSON'))
          }
        })
      }).on('error', reject)
      const timeout = setTimeout(() => req.destroy(new Error('Upload status request timed out')), 30_000)
      req.on('close', () => clearTimeout(timeout))
    })
  }
}

/**
 * A blocked quality check empties the match facts (scoreboard, spikes, score). Sending that would
 * overwrite whatever the server rebuilt for this job, so a backfill only goes out with real facts.
 */
export function shouldPatchMatchData(matchData: { dataQuality?: { status?: string } } | null | undefined): boolean {
  return !!matchData && matchData.dataQuality?.status !== 'blocked'
}
