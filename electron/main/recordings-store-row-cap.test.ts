/** The catalogue row cap must never delete a video, or lose track of one that is still on this PC. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const runtime = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root } }))
vi.mock('./vod-compressor', async () => {
  const { rmSync } = await import('fs')
  return {
    recordingPathVariants: (v: string) => [v],
    sourcePathForCompressed: () => null,
    deleteLocalRecordingFiles: (p: string) => { rmSync(p, { force: true }); return 0 },
  }
})

import { RecordingsStore, type NewRecording } from './recordings-store'
import { catalogueWriter } from './recordings-store-files'

const USER = 7
const indexPath = (): string => path.join(runtime.root, 'users', String(USER), 'recordings.json')

function row(i: number, extra: Partial<NewRecording> = {}): NewRecording {
  const file = path.join(runtime.root, `m${i}.mp4`)
  fs.writeFileSync(file, 'video')
  return {
    path: file, riotName: 'P', riotTag: 'EU', game: 'valorant', map: 'Ascent', agent: 'Sage',
    gameMode: 'COMPETITIVE', timeline: null, matchId: `match-${i}`, ...extra,
  }
}

function openStore(): RecordingsStore {
  const store = new RecordingsStore()
  store.setUserScope(USER)
  return store
}

beforeEach(() => { runtime.root = fs.mkdtempSync(path.join(os.tmpdir(), 'uf-row-cap-')) })
afterEach(async () => {
  await catalogueWriter(indexPath()).flush()
  fs.rmSync(runtime.root, { recursive: true, force: true })
})

describe('recordings catalogue past 50 rows', () => {
  it('keeps every local-only recording: 60 files on disk, 60 rows with their match, also after a restart', async () => {
    const store = openStore()
    const added = Array.from({ length: 60 }, (_, i) => store.add(row(i), 1000 + i))

    expect(added.filter(rec => !fs.existsSync(rec.path))).toEqual([])
    expect(store.getAll()).toHaveLength(60)
    expect(store.getPending()).toHaveLength(60)
    expect(store.getById(added[0]!.id)?.matchId).toBe('match-0')

    await store.flush()
    expect(openStore().getAll().map(rec => rec.matchId)).toContain('match-0')
  })

  it('keeps a cloud-backed row while its video is still on this PC', () => {
    const store = openStore()
    const first = store.add(row(0), 1000)
    store.markArchived(first.id, 'archive-1')
    for (let i = 1; i < 60; i++) store.add(row(i), 1000 + i)

    expect(fs.existsSync(first.path)).toBe(true)
    expect(store.getById(first.id)?.archiveId).toBe('archive-1')
  })

  it('still drops old rows whose video lives only in the cloud', () => {
    const store = openStore()
    const first = store.add(row(0), 1000)
    store.markArchived(first.id, 'archive-1')
    fs.rmSync(first.path)
    store.clearLocalPath(first.id)
    for (let i = 1; i < 60; i++) store.add(row(i), 1000 + i)

    expect(store.getById(first.id)).toBeUndefined()
    expect(store.getAll()).toHaveLength(59)
  })
})

it('stores the match id on the first save, and keeps a row id chosen by the match flow', () => {
  const store = openStore()
  const rec = store.add(row(1, { id: 'chosen-id', matchId: undefined, timeline: { matchId: 'from-timeline' } as NewRecording['timeline'] }))
  expect(rec).toMatchObject({ id: 'chosen-id', matchId: 'from-timeline' })
  expect(store.getByMatch('valorant', 'FROM-TIMELINE')?.id).toBe('chosen-id')
  // Never two rows with one id.
  expect(store.add(row(2, { id: 'chosen-id' })).id).not.toBe('chosen-id')
})
