import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getVersion: () => '0.0.0', isPackaged: false },
  BrowserWindow: class {},
  shell: { openExternal: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => false },
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), info: vi.fn() } }))

import { listFreeUpCandidates } from './storage-cleanup'
import type { PendingRecording } from './recordings-store'

const GB = 1024 ** 3
function rec(id: string, over: Partial<PendingRecording> = {}): PendingRecording {
  return { id, path: `/v/${id}.mp4`, game: 'valorant', map: 'ascent', agent: 'jett', gameMode: 'competitive', recordedAt: 1000, analysed: false, ...over } as PendingRecording
}

describe('listFreeUpCandidates', () => {
  const sizes: Record<string, number> = { '/v/big.mp4': 5 * GB, '/v/old.mp4': 2 * GB, '/v/new.mp4': 2 * GB, '/v/done.mp4': 9 * GB, '/v/busy.mp4': 9 * GB, '/v/saving.mp4': 9 * GB, '/v/gone.mp4': 0, '/v/cloud.mp4': 1 * GB }
  const store = {
    getAll: () => [
      rec('new', { recordedAt: 300 }),
      rec('old', { recordedAt: 100 }),
      rec('big'),
      rec('done', { analysed: true, analysisId: 4 }),
      rec('busy', { pipelineStatus: 'uploading' }),
      rec('saving', { pipelineArchiveOnly: true }),
      rec('gone'),
      rec('cloud', { archiveId: 'a1', cloudArchived: true }),
    ],
  }

  it('lists unanalysed local videos biggest first, oldest first on a tie, skipping busy and missing ones', () => {
    const out = listFreeUpCandidates(store as never, null, 8, p => sizes[p] ?? 0)
    expect(out.map(c => c.id)).toEqual(['big', 'old', 'new', 'cloud'])
    expect(out.find(c => c.id === 'cloud')?.inCloud).toBe(true)
    expect(out.find(c => c.id === 'big')?.inCloud).toBe(false)
  })

  it('respects the limit', () => {
    expect(listFreeUpCandidates(store as never, null, 2, p => sizes[p] ?? 0)).toHaveLength(2)
  })
})
