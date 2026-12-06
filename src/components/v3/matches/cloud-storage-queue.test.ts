import { describe, expect, it } from 'vitest'
import { uploadQueueRows } from './cloud-storage-v3'
import { mergeFootage, footageUnavailable } from '../../../lib/footage-library'
import type { PendingRecording } from '../../../env.d.ts'

describe('uploadQueueRows (Cloud storage → Uploading now)', () => {
  it('lists a running cloud save with its stage, before analysis uploads and failures', () => {
    const rows = uploadQueueRows([
      { id: 'a', map: 'bind', lastAnalysisError: 'x' },
      { id: 'b', map: 'corrode', pipelineArchiveOnly: true, archiveStage: 'preparing', archiveProgress: 40 },
      { id: 'c', map: null, pipelineStatus: 'uploading', uploadProgress: 12.4 },
    ], [{ id: '9', title: null, uploadStatus: 'failed' }], { b: { stage: 'uploading', percent: 7 } })
    expect(rows.map(r => [r.id, r.status, r.progress])).toEqual([
      ['s:b', 'Saving to cloud · uploading', 7],
      ['r:c', 'Uploading for AI coaching', 12],
      ['r:a', 'Needs attention', null],
      ['c:9', 'Upload failed', null],
    ])
  })
  it('falls back to the stage carried on the recording', () => {
    const [row] = uploadQueueRows([{ id: 'b', map: 'bind', pipelineArchiveOnly: true, archiveStage: 'preparing', archiveProgress: 40 }], [])
    expect(row).toMatchObject({ status: 'Saving to cloud · compressing first', progress: 40 })
  })
})

describe('Matches → In cloud includes analysis videos', () => {
  const video = { id: '55', kind: 'analysis_video' as const, title: null, map: 'abyss', status: 'stored' as const, bytes: 1.49e9, expires_at: null, created_at: '2026-11-24T20:00:00Z', analysis_id: 55 }
  it('adds a row for an analysis video no other row shows, opening as the analysed match', () => {
    const rows = mergeFootage([], [video])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ analysisId: 55, cloudUploaded: true, hasLocalFile: false })
    expect(rows[0].archiveId).toBeUndefined()
    expect(rows[0].cloudOnly).toBeUndefined()
    expect(footageUnavailable(rows[0])).toBeNull()
  })
  it('does not duplicate a match already shown by a local row', () => {
    const local = [{ id: 'r1', path: '/x.mp4', game: 'valorant', map: 'abyss', agent: null, gameMode: '', recordedAt: 1, analysed: true, analysisId: 55 } as PendingRecording]
    expect(mergeFootage(local, [video]).map(r => r.id)).toEqual(['r1'])
  })
})
