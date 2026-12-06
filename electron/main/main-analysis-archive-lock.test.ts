import { beforeEach, describe, expect, it, vi } from 'vitest'

const prep = vi.hoisted(() => ({ calls: 0, release: null as null | (() => void) }))
vi.mock('electron', () => ({ BrowserWindow: class {}, app: { getPath: () => '/tmp', getAppPath: () => '/tmp', getVersion: () => '0.0.0', isPackaged: false }, shell: {}, Notification: class {}, ipcMain: { handle: vi.fn(), on: vi.fn() } }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('./vod-compressor', () => ({
  RecordingPreparationError: class extends Error {},
  deleteCompressedSibling: vi.fn(),
  resolveUploadVideoPath: vi.fn(async (p: string) => {
    prep.calls++
    await new Promise<void>(r => { prep.release = r })
    return { path: p, sizeBytes: 10, compressed: false }
  }),
}))
vi.mock('./match-priority-guard', () => ({ waitUntilBackgroundWorkAllowed: vi.fn(async () => {}), shouldDeferHeavyBackgroundWork: () => false }))
vi.mock('./post-game-session', () => ({ sendPostGameEvent: vi.fn(), sendPostGameEventForRecording: vi.fn() }))
vi.mock('./funnel-events', () => ({
  trackUploadStarted: vi.fn(), trackQuotaReached: vi.fn(), trackUpgradePromptShown: vi.fn(),
  trackFirstAnalysis: vi.fn(), trackSecondAnalysis: vi.fn(), trackAnalysisDegraded: vi.fn(),
}))
vi.mock('./user-session', () => ({ getActiveUserId: () => 7 }))

import { createMainAnalysis, type MainAnalysisContext } from './main-analysis'

const sent: unknown[][] = []
function harness() {
  sent.length = 0
  const rec: Record<string, unknown> = { id: 'r1', path: '/v/r1.mp4' }
  const store = {
    getById: (id: string) => (id === 'r1' ? rec : undefined),
    setPipelineArchiveOnly: vi.fn((_id: string, v: boolean) => { rec.pipelineArchiveOnly = v }),
    clearPipelineDeferReason: vi.fn(),
    setArchiveProgress: vi.fn((_id: string, stage: string, pct: number | null) => { rec.archiveStage = stage; rec.archiveProgress = pct }),
    updatePath: vi.fn(),
    markArchived: vi.fn(),
  }
  const archiveUpload = vi.fn(async () => ({ archive_id: 'a1' }))
  const ctx = {
    activeUploadRecordingIds: new Set<string>(),
    recordingsStore: store,
    notifyRecordingsUpdated: vi.fn(),
    logActivity: vi.fn(),
    matchPriorityDeps: () => ({}),
    uploadManager: { archiveUpload },
    mainWindow: { webContents: { send: (...a: unknown[]) => sent.push(a) } },
    obsRecorder: { deleteRecording: vi.fn() },
    sendUploadFailure: vi.fn((msg: string) => ({ message: msg })),
    prepareTimelineForCoaching: vi.fn(async () => ({ extras: undefined })),
  } as unknown as MainAnalysisContext
  return { ctx, rec, store, archiveUpload, analysis: createMainAnalysis(ctx) }
}

const args = (id: string) => [id, '/v/r1.mp4', 'n', 't', 'valorant', null, null, null, {} as never, false] as const

describe('cloud save job lock', () => {
  beforeEach(() => { prep.calls = 0; prep.release = null })

  it('a second save of the same recording returns the running job instead of starting another', async () => {
    const { ctx, rec, analysis, archiveUpload } = harness()
    const first = analysis.doUploadArchiveOnly(...args('r1'))
    // Row state comes from the main process, so it survives leaving the page.
    expect(rec.pipelineArchiveOnly).toBe(true)
    const second = analysis.doUploadArchiveOnly(...args('r1'))
    expect(second).toBe(first)
    await vi.waitFor(() => expect(prep.release).not.toBeNull())
    prep.release!()
    await expect(first).resolves.toEqual({ archiveId: 'a1', lastError: null })
    expect(prep.calls).toBe(1)
    expect(archiveUpload).toHaveBeenCalledTimes(1)
    expect(rec.pipelineArchiveOnly).toBe(false)
    expect(ctx.activeUploadRecordingIds.has('r1')).toBe(false)
    // The Matches row hears the stage, not only the post-game window.
    expect(sent).toContainEqual(['recordings:archive-progress', { recordingId: 'r1', stage: 'uploading', percent: 0 }])
  })

  it('does not start a cloud save while an analysis upload of the same match runs', async () => {
    const { ctx, analysis } = harness()
    ctx.activeUploadRecordingIds.add('r1')
    const res = await analysis.doUploadArchiveOnly(...args('r1'))
    expect(res.archiveId).toBeNull()
    expect(res.lastError?.message).toMatch(/already uploading/i)
    expect(prep.calls).toBe(0)
  })
})
