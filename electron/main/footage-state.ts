/** Where a recording's full video is. Pure rules (no Electron imports), shared by the store and readiness. */
import type { PendingRecording } from './recordings-store'

/** True when a full-match VOD exists on S3 (analysis upload, archive, or completed analysis). */
export function hasCloudRecording(rec: Pick<
  PendingRecording,
  'jobId' | 'analysisId' | 'cloudArchived' | 'archiveId' | 'clipsOnly'
>): boolean {
  if (rec.clipsOnly) return false
  return Boolean(
    rec.jobId
    || rec.analysisId != null
    || (rec.cloudArchived && rec.archiveId != null),
  )
}

/** The video was removed by the warned expiry and there is no other copy: the match row stays. */
export function isFootageExpired(
  rec: Pick<PendingRecording, 'footageExpiredAt' | 'path' | 'jobId' | 'analysisId' | 'cloudArchived' | 'archiveId' | 'clipsOnly'>,
): boolean {
  return rec.footageExpiredAt != null && !rec.path && !hasCloudRecording(rec)
}
