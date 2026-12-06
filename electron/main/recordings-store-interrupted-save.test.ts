import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const runtime = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root } }))
vi.mock('./vod-compressor', () => ({
  recordingPathVariants: (value: string) => [value],
  sourcePathForCompressed: () => null,
  deleteLocalRecordingFiles: vi.fn(),
}))

import { RecordingsStore, type NewRecording } from './recordings-store'

beforeEach(() => { runtime.root = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-save-reset-')) })
afterEach(() => { fs.rmSync(runtime.root, { recursive: true, force: true }) })

function recording(name: string): NewRecording {
  const filePath = path.join(runtime.root, `${name}.mp4`)
  fs.writeFileSync(filePath, 'recording')
  return { path: filePath, game: 'valorant', riotName: '', riotTag: '', map: null, agent: null, gameMode: 'competitive', timeline: null }
}

describe('cloud save cut off by a quit', () => {
  it('clears the saving flag on start so the row offers Save to cloud again', () => {
    const store = new RecordingsStore()
    const cut = store.add(recording('cut'))
    const live = store.add(recording('live'))
    store.setPipelineArchiveOnly(cut.id, true)
    store.setPipelineArchiveOnly(live.id, true)
    const reloaded = new RecordingsStore()
    expect(reloaded.resetInterruptedUploads(new Set([live.id]))).toBe(1)
    expect(reloaded.getById(cut.id)?.pipelineArchiveOnly).toBeUndefined()
    expect(reloaded.getById(live.id)?.pipelineArchiveOnly).toBe(true)
  })
})
