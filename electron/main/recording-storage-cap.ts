/**
 * Numeric cap on local match recordings (owner rules: storage always has a numeric cap,
 * nothing is deleted silently).
 *
 * Over the cap, the oldest recordings that already have a working cloud copy (uploaded /
 * analysed) are removed first — the player is told how much was cleared. Recordings that
 * only exist on this PC are never removed here: the player gets a "folder is full" notice
 * instead (local-only recordings still follow the warned retention expiry).
 */
import log from 'electron-log'
import type { PendingRecording } from './recordings-store'

export const DEFAULT_RECORDING_STORAGE_CAP_GB = 40
export const MIN_RECORDING_STORAGE_CAP_GB = 10
export const MAX_RECORDING_STORAGE_CAP_GB = 200

const GB = 1024 ** 3

/** Any saved or typed value → whole GB inside [10, 200]; junk → 40. */
export function normalizeRecordingStorageCapGb(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN
  if (!Number.isFinite(n)) return DEFAULT_RECORDING_STORAGE_CAP_GB
  return Math.min(MAX_RECORDING_STORAGE_CAP_GB, Math.max(MIN_RECORDING_STORAGE_CAP_GB, Math.round(n)))
}

export type CapCandidate = Pick<PendingRecording, 'id' | 'path' | 'recordedAt' | 'savedOffline' | 'productionFixture' | 'pipelineStatus'>

export interface RecordingStorageCapDeps<T extends CapCandidate = CapCandidate> {
  capBytes: number
  /** Bytes used by local match recordings right now. */
  usedBytes: () => number
  /** Recordings with a cloud copy whose local file still exists. */
  cloudBacked: () => T[]
  /** True only when the cloud copy is confirmed playable. */
  hasCloudCopy: (rec: T) => Promise<boolean>
  /** Deletes the local file (and variants); returns bytes freed. */
  deleteLocal: (filePath: string) => number
}

export interface RecordingStorageCapResult {
  capBytes: number
  usedBytesBefore: number
  usedBytesAfter: number
  removed: number
  freedBytes: number
  /** Still over the cap after clearing what was safe to clear — tell the player. */
  overCap: boolean
}

export async function enforceRecordingStorageCap<T extends CapCandidate>(deps: RecordingStorageCapDeps<T>): Promise<RecordingStorageCapResult> {
  const usedBytesBefore = deps.usedBytes()
  let used = usedBytesBefore
  let removed = 0
  let freedBytes = 0
  if (used > deps.capBytes) {
    const candidates = deps.cloudBacked()
      .filter(rec => !rec.savedOffline && !rec.productionFixture
        && rec.pipelineStatus !== 'uploading' && rec.pipelineStatus !== 'analysing')
      .sort((a, b) => a.recordedAt - b.recordedAt)
    for (const rec of candidates) {
      if (used <= deps.capBytes) break
      try {
        if (!(await deps.hasCloudCopy(rec))) continue
        const freed = deps.deleteLocal(rec.path)
        if (freed <= 0) continue
        used -= freed
        freedBytes += freed
        removed++
        log.info(`[StorageCap] Removed local copy of cloud-saved recording ${rec.id} (${(freed / GB).toFixed(2)} GB)`)
      } catch (err) {
        log.warn(`[StorageCap] Could not clear ${rec.id}:`, err instanceof Error ? err.message : err)
      }
    }
  }
  return {
    capBytes: deps.capBytes,
    usedBytesBefore,
    usedBytesAfter: Math.max(0, used),
    removed,
    freedBytes,
    overCap: used > deps.capBytes,
  }
}

function gbLabel(bytes: number): string {
  return `${(bytes / GB).toFixed(1)} GB`
}

/** Plain notice for the player, or null when nothing needs saying. */
export function storageCapNotice(result: RecordingStorageCapResult): { title: string; body: string } | null {
  if (result.removed > 0 && !result.overCap) {
    return {
      title: 'UpForge — Recordings folder was full',
      body: `Recordings folder is full — the oldest analysed matches were cleared from this PC (${gbLabel(result.freedBytes)}). They are still in the cloud.`,
    }
  }
  if (result.overCap) {
    const cleared = result.removed > 0 ? ` Cleared ${gbLabel(result.freedBytes)} of analysed matches already in the cloud.` : ''
    return {
      title: 'UpForge — Recordings folder is full',
      body: `Recordings use ${gbLabel(result.usedBytesAfter)} of your ${gbLabel(result.capBytes)} limit.${cleared} Free up space or raise the limit in Settings → Recording. Nothing that is only on this PC was deleted.`,
    }
  }
  return null
}
