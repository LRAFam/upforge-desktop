import { describe, expect, it, vi } from 'vitest'

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn() } }))

import {
  enforceRecordingStorageCap,
  normalizeRecordingStorageCapGb,
  storageCapNotice,
  type CapCandidate,
} from './recording-storage-cap'

const GB = 1024 ** 3

function rec(id: string, recordedAt: number, extra: Partial<CapCandidate> = {}): CapCandidate {
  return { id, path: `/r/${id}.mp4`, recordedAt, ...extra }
}

function setup(opts: { usedGb: number; capGb: number; cloud: CapCandidate[]; sizes?: Record<string, number>; noCloud?: string[] }) {
  let used = opts.usedGb * GB
  const deleted: string[] = []
  const deps = {
    capBytes: opts.capGb * GB,
    usedBytes: () => used,
    cloudBacked: () => opts.cloud,
    hasCloudCopy: async (r: CapCandidate) => !(opts.noCloud ?? []).includes(r.id),
    deleteLocal: (p: string) => {
      deleted.push(p)
      const id = p.slice(3, -4)
      return (opts.sizes?.[id] ?? 4) * GB
    },
  }
  return { deps, deleted, setUsed: (gb: number) => { used = gb * GB } }
}

describe('normalizeRecordingStorageCapGb', () => {
  it('defaults to 40 GB and stays within 10–200 GB', () => {
    expect(normalizeRecordingStorageCapGb(undefined)).toBe(40)
    expect(normalizeRecordingStorageCapGb('junk')).toBe(40)
    expect(normalizeRecordingStorageCapGb(2)).toBe(10)
    expect(normalizeRecordingStorageCapGb(999)).toBe(200)
    expect(normalizeRecordingStorageCapGb('80')).toBe(80)
  })
})

describe('enforceRecordingStorageCap', () => {
  it('does nothing under the cap', async () => {
    const { deps, deleted } = setup({ usedGb: 30, capGb: 40, cloud: [rec('a', 1)] })
    const result = await enforceRecordingStorageCap(deps)
    expect(deleted).toEqual([])
    expect(result.overCap).toBe(false)
    expect(storageCapNotice(result)).toBeNull()
  })

  it('clears the oldest cloud-saved recordings first, only until under the cap', async () => {
    const { deps, deleted } = setup({ usedGb: 47, capGb: 40, cloud: [rec('new', 3), rec('old', 1), rec('mid', 2)] })
    const result = await enforceRecordingStorageCap(deps)
    expect(deleted).toEqual(['/r/old.mp4', '/r/mid.mp4'])
    expect(result).toMatchObject({ removed: 2, freedBytes: 8 * GB, overCap: false })
    expect(storageCapNotice(result)?.body).toMatch(/oldest analysed matches were cleared/)
  })

  it('never clears a recording whose cloud copy cannot be confirmed', async () => {
    const { deps, deleted } = setup({ usedGb: 45, capGb: 40, cloud: [rec('a', 1), rec('b', 2)], noCloud: ['a'] })
    await enforceRecordingStorageCap(deps)
    expect(deleted).toEqual(['/r/b.mp4'])
  })

  it('skips kept-offline, in-flight and sample recordings', async () => {
    const cloud = [
      rec('offline', 1, { savedOffline: true }),
      rec('busy', 2, { pipelineStatus: 'uploading' }),
      rec('sample', 3, { productionFixture: {} as CapCandidate['productionFixture'] }),
    ]
    const { deps, deleted } = setup({ usedGb: 60, capGb: 40, cloud })
    const result = await enforceRecordingStorageCap(deps)
    expect(deleted).toEqual([])
    expect(result.overCap).toBe(true)
  })

  it('tells the player when only local-only recordings are left over the cap', async () => {
    const { deps, deleted } = setup({ usedGb: 55, capGb: 40, cloud: [rec('a', 1)] })
    const result = await enforceRecordingStorageCap(deps)
    expect(deleted).toEqual(['/r/a.mp4'])
    expect(result.overCap).toBe(true)
    const notice = storageCapNotice(result)
    expect(notice?.body).toMatch(/Free up space or raise the limit/)
    expect(notice?.body).toMatch(/Nothing that is only on this PC was deleted/)
  })
})
