/** Copy helpers for the v3 Cloud storage screen: say each storage fact once, and only the ones that exist. */
import type { CloudStorageUsage } from '../../../lib/account-usage'
import { cloudBytes, type CloudKind } from '../../../lib/cloud-storage'

/** The sentence above the used-bytes number. Never repeats the number shown right below it. */
export function capacitySentence(c: CloudStorageUsage): string {
  if (c.remaining_bytes === null) return 'No storage cap on your account.'
  if (c.remaining_bytes === 0) return 'Your cloud space is full. Add capacity or remove cloud copies to upload more.'
  return `${cloudBytes(c.remaining_bytes)} free for clips and recordings.`
}

/**
 * The small facts under the meter. Unknown or zero values are left out, so there is never
 * "Size unavailable included" or "0.0 MB extra storage".
 */
export function capacityFacts(c: CloudStorageUsage): string[] {
  const facts: string[] = []
  if (c.included_bytes !== null) facts.push(`${cloudBytes(c.included_bytes)} included`)
  if (c.addon_bytes > 0) facts.push(`${cloudBytes(c.addon_bytes)} extra storage`)
  if (c.reserved_bytes > 0) facts.push(`${cloudBytes(c.reserved_bytes)} reserved for uploads`)
  return facts
}

/**
 * The library count, named so it can't be mistaken for the Matches or Clips counts:
 * cloud storage holds recordings AND clips from every game on the account.
 */
export function libraryCountLabel(total: number, kind: CloudKind, gameLabel: string | null): string {
  const noun = kind === 'clip' ? (total === 1 ? 'cloud clip' : 'cloud clips')
    : kind === 'recording' ? (total === 1 ? 'cloud recording' : 'cloud recordings')
      : (total === 1 ? 'file' : 'files')
  const scope = gameLabel ? ` · ${gameLabel}` : ' · every game'
  return `${total} ${noun}${kind === 'all' ? ' (recordings and clips)' : ''}${scope}`
}

/**
 * "Played 12 Nov · Uploaded 14 Nov": labelled dates, so copies of the same map can be told apart.
 * Only the upload date when the API doesn't know when the match was played.
 */
export function cloudFileDates(file: { created_at: string; played_at?: string | null }, format: (ms: number) => string): string {
  const uploaded = Date.parse(file.created_at)
  const played = file.played_at ? Date.parse(file.played_at) : NaN
  const up = Number.isFinite(uploaded) ? `Uploaded ${format(uploaded)}` : ''
  if (!Number.isFinite(played)) return up
  return up ? `Played ${format(played)} · ${up}` : `Played ${format(played)}`
}

export interface UploadQueueRow { id: string; title: string; status: string; progress: number | null; path: string }

type QueueRecording = {
  id: string; game?: string; map: string | null; pipelineStatus?: string; uploadProgress?: number; lastAnalysisError?: string | null
  pipelineArchiveOnly?: boolean; archiveStage?: 'preparing' | 'uploading'; archiveProgress?: number | null
}
type QueueClip = { id: string; title?: string | null; uploadStatus?: string }

/**
 * "Uploading now" on Cloud storage: cloud saves (compressing, then uploading), analysis uploads,
 * then anything that failed. `live` is the per-recording stage from the main-process event.
 */
export function uploadQueueRows(
  recordings: readonly QueueRecording[],
  clips: readonly QueueClip[],
  live: Readonly<Record<string, { stage: 'preparing' | 'uploading'; percent: number | null }>> = {},
  mapLabel: (game: string | undefined, map: string) => string = (_g, m) => m,
): UploadQueueRow[] {
  const pct = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : null)
  const title = (r: QueueRecording) => (r.map ? mapLabel(r.game, r.map) : 'Recording')
  const saving = recordings.filter(r => r.pipelineArchiveOnly && r.pipelineStatus !== 'uploading').map((r) => {
    const stage = live[r.id] ?? (r.archiveStage ? { stage: r.archiveStage, percent: r.archiveProgress ?? null } : null)
    return {
      id: `s:${r.id}`, title: title(r),
      status: stage?.stage === 'uploading' ? 'Saving to cloud · uploading' : stage?.stage === 'preparing' ? 'Saving to cloud · compressing first' : 'Saving to cloud',
      progress: pct(stage?.percent), path: '/recordings',
    }
  })
  const analysing = recordings.filter(r => r.pipelineStatus === 'uploading').map(r => ({
    id: `r:${r.id}`, title: title(r), status: 'Uploading for AI coaching', progress: pct(r.uploadProgress), path: '/recordings',
  }))
  const clipRows = clips.filter(c => c.uploadStatus === 'uploading').map(c => ({ id: `c:${c.id}`, title: c.title || 'Clip', status: 'Uploading', progress: null, path: '/clips' }))
  const failed = [
    ...recordings.filter(r => !!r.lastAnalysisError && r.pipelineStatus !== 'uploading' && !r.pipelineArchiveOnly)
      .map(r => ({ id: `r:${r.id}`, title: title(r), status: 'Needs attention', progress: null, path: '/recordings' })),
    ...clips.filter(c => c.uploadStatus === 'failed').map(c => ({ id: `c:${c.id}`, title: c.title || 'Clip', status: 'Upload failed', progress: null, path: '/clips' })),
  ]
  return [...saving, ...analysing, ...clipRows, ...failed]
}
