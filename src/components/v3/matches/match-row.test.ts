import { describe, expect, it } from 'vitest'
import { matchRowSummary, relativeTime, rowCloudAction, rowOpenAction, rowStateLine, rowStateParts, rowTodoLine, storageSummary, cloudSaveConfirmText, cloudSavingText } from './match-row'

describe('matchRowSummary', () => {
  it('uses the final score and stats when present', () => {
    const s = matchRowSummary({ timeline: { finalScore: { allyScore: 9, enemyScore: 13 }, finalStats: { kills: 11, deaths: 18, assists: 3, score: null, headshotPct: null, won: false } } })
    expect(s).toEqual({ result: 'loss', score: '9–13', kda: '11/18/3' })
  })
  it('derives the result from the score only when the stats do not say', () => {
    expect(matchRowSummary({ timeline: { finalScore: { allyScore: 13, enemyScore: 8 } } }).result).toBe('win')
    expect(matchRowSummary({ timeline: { finalScore: { allyScore: 12, enemyScore: 12 } } }).result).toBeNull()
  })
  it('never invents data when the timeline is missing', () => {
    expect(matchRowSummary({ timeline: null })).toEqual({ result: null, score: null, kda: null })
  })
})

describe('relativeTime', () => {
  const now = Date.UTC(2026, 9, 30, 12, 0)
  it('formats recent times compactly', () => {
    expect(relativeTime(now - 20_000, now)).toBe('Just now')
    expect(relativeTime(now - 12 * 60_000, now)).toBe('12m ago')
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3h ago')
    expect(relativeTime(now - 2 * 86_400_000, now)).toBe('2d ago')
    expect(relativeTime(0, now)).toBe('')
  })
})

describe('cloud-only rows (round 7)', () => {
  it('show the score the cloud inventory carries', async () => {
    const { mergeFootage } = await import('../../../lib/footage-library')
    const rows = mergeFootage([], [{ id: 'a1', kind: 'recording', title: null, map: 'Summit', status: 'archived', bytes: 1, expires_at: null, created_at: '2026-10-30T10:00:00Z', analysis_id: 7, analysis: { won: true, rounds_won: 13, rounds_lost: 10, kills: 29, deaths: 15, assists: 8 } }])
    expect(rows[0]).toMatchObject({ cloudOnly: true, analysisId: 7 })
    const { matchRowSummary } = await import('./match-row')
    expect(matchRowSummary(rows[0], rows[0].cloudFile?.analysis)).toEqual({ result: 'win', score: '13–10', kda: '29/15/8' })
  })
  it('leave older inventories without analysis untouched', async () => {
    const { mergeFootage } = await import('../../../lib/footage-library')
    const rows = mergeFootage([], [{ id: 'a2', kind: 'recording', title: null, map: null, status: 'archived', bytes: 1, expires_at: null, created_at: '2026-10-30T10:00:00Z' }])
    expect(rows[0].analysisId).toBeUndefined()
  })
})

describe('storageSummary', () => {
  it('merges the count, local size and cloud usage into one line', () => {
    expect(storageSummary({ count: 30, noun: ['recording', 'recordings'], localBytes: null, cloudUsed: '36.10 GB' })).toBe('30 recordings · 36.10 GB cloud storage used')
    expect(storageSummary({ count: 1, noun: ['clip', 'clips'], localBytes: '1.2 GB', cloudUsed: '2.0 GB', cloudCapacity: '50.00 GB' })).toBe('1 clip · 1.2 GB on this PC · 2.0 GB of 50.00 GB cloud storage used')
    expect(storageSummary({ count: 0, noun: ['clip', 'clips'], full: true, cloudUsed: '50 GB' })).toBe('0 clips · cloud storage full')
  })
})

describe('rowCloudAction', () => {
  const line = (over: Partial<import('../../../lib/cloud-retention').RetentionLine>) => ({ text: 'Removed from cloud in 3 days', detail: null, tone: 'warn' as const, countdown: true, keepTime: false, removed: false, ...over })
  it('a countdown opens keep options', () => {
    expect(rowCloudAction({ archiveId: 'a', hasLocalFile: false }, line({}))).toEqual({ kind: 'keep', text: 'Removed from cloud in 3 days', warn: true, detail: null })
  })
  it('offers Save to cloud only for idle matches that are only on this PC', () => {
    expect(rowCloudAction({ hasLocalFile: true }, null)).toEqual({ kind: 'save', text: 'Save to cloud' })
    expect(rowCloudAction({ hasLocalFile: true, archiveId: 'a' }, null)).toBeNull()
    expect(rowCloudAction({ hasLocalFile: true, cloudUploaded: true }, null)).toBeNull()
    expect(rowCloudAction({ hasLocalFile: true, pipelineStatus: 'uploading' }, null)).toBeNull()
    expect(rowCloudAction({ hasLocalFile: false }, null)).toBeNull()
  })
  it('a cloud save running in the app shows as saving, not as a fresh Save to cloud', () => {
    expect(rowCloudAction({ hasLocalFile: true, pipelineArchiveOnly: true }, null)).toEqual({ kind: 'saving', text: 'Saving to cloud…' })
    expect(rowCloudAction({ hasLocalFile: true, pipelineArchiveOnly: true, archiveId: 'a' }, null)).toBeNull()
  })
  it('the saving row names the stage and percent', () => {
    expect(cloudSavingText(null)).toBe('Saving to cloud…')
    expect(cloudSavingText({ stage: 'preparing', percent: 34 })).toBe('Compressing for cloud 34%')
    expect(cloudSavingText({ stage: 'uploading', percent: null })).toBe('Uploading to cloud…')
  })
  it('the save confirmation gives the size and says compression comes first', () => {
    const fmt = (n: number) => `${n} B`
    expect(cloudSaveConfirmText({ sizeBytes: 9, step: 'compress', uploadBytes: null }, fmt)).toMatch(/^This recording is 9 B\. UpForge compresses it first/)
    expect(cloudSaveConfirmText({ sizeBytes: 9, step: 'remux', uploadBytes: null }, fmt)).toMatch(/converts it to MP4 first/)
    expect(cloudSaveConfirmText({ sizeBytes: 9, step: 'none', uploadBytes: 5 }, fmt)).toBe('UpForge uploads 5 B to your cloud storage.')
  })
  it('removed: says so unless the PC copy still plays', () => {
    const removed = line({ text: 'Full video no longer stored', countdown: false, removed: true, tone: 'gone' })
    expect(rowCloudAction({ archiveId: 'a', hasLocalFile: false }, removed)).toEqual({ kind: 'removed', text: 'Full video no longer stored' })
    expect(rowCloudAction({ archiveId: 'a', hasLocalFile: true }, removed)).toBeNull()
  })
  it('a keep time (no date) is soft and carries the keep action', () => {
    expect(rowCloudAction({ archiveId: 'a', hasLocalFile: false }, line({ text: 'Kept for 14 days on Free', tone: 'quiet', keepTime: true })))
      .toEqual({ kind: 'keep', text: 'Kept for 14 days on Free · Keep it in the cloud', warn: false, detail: null })
  })
})

describe('rowOpenAction', () => {
  it('labels coached matches as AI coaching', () => {
    expect(rowOpenAction({ analysisId: 5 }, { unavailable: false, timeline: true })).toMatchObject({ label: 'Open AI coaching', ai: true, icon: 'notes' })
  })
  it('names what the button opens for recordings without coaching', () => {
    expect(rowOpenAction({ analysisId: null }, { unavailable: false, timeline: true }).label).toBe('Open timeline')
    expect(rowOpenAction({ analysisId: null }, { unavailable: false, timeline: false }).label).toBe('Watch video')
    expect(rowOpenAction({ analysisId: null, cloudOnly: true }, { unavailable: false, timeline: false }).label).toBe('Open timeline')
  })
  it('does not promise coaching when the match cannot open', () => {
    expect(rowOpenAction({ analysisId: 5 }, { unavailable: true, timeline: true }).ai).toBe(false)
  })
})

describe('rowStateLine', () => {
  it('always says where the video is and the analysis state, in that order', () => {
    expect(rowStateLine('Local', true, false)).toBe('Video on this PC · Not analysed')
    expect(rowStateLine('Analysed', false, true)).toBe('Video in cloud · Analysed')
    expect(rowStateLine('Analysed', false, false)).toBe('No video · Analysed')
    expect(rowStateLine('Failed', true, true)).toBe('Video on this PC and in cloud · Analysis failed')
    expect(rowStateLine('Cloud', false, true)).toBe('Video in cloud · Not analysed')
  })
})

describe('storageSummary with unrecorded matches', () => {
  it('counts every match shown and says how many were recorded', () => {
    expect(storageSummary({ count: 79, noun: ['match', 'matches'], recorded: 61 })).toBe('79 matches · 61 recorded')
    expect(storageSummary({ count: 3, noun: ['recording', 'recordings'] })).toBe('3 recordings')
  })
})

describe('row status lines', () => {
  it('splits the state into two short lines so it never truncates', () => {
    expect(rowStateParts(rowStateLine('Ready', true, false))).toEqual(['Video on this PC', 'Not analysed'])
  })
  it('says what a row needs', () => {
    expect(rowTodoLine('Run AI coaching')).toBe('To do: Run AI coaching')
    expect(rowTodoLine(null)).toBeNull()
  })
})

describe('Stats report is the main button for a match without AI coaching', () => {
  it('row template puts Stats report in the primary button when not coached', async () => {
    const { readFileSync } = await import('node:fs')
    const row = readFileSync(new URL('./MatchRowV3.vue', import.meta.url), 'utf8')
    expect(row).toMatch(/const reportPrimary = computed\(\(\) => !!reportPath\.value && !openAction\.value\.ai\)/)
    expect(row).toMatch(/class="uf-btn-secondary uf-open uf-open--report"[^>]*>\s*<UfIcon name="progress" :size="15" \/>Stats report/)
  })
})
