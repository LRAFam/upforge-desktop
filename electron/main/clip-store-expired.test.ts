/** Clips removed automatically keep their moment data; clips the player deletes do not. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const runtime = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root } }))
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), info: vi.fn() } }))

import { ClipStore, MAX_CLIPS, type NewClip } from './clip-store'

let n = 0
function clip(over: Partial<NewClip> = {}): NewClip {
  const file = path.join(runtime.root, `c${n++}.mp4`)
  fs.writeFileSync(file, 'clip')
  return {
    path: file, thumbPath: null, trigger: 'kill', map: 'Ascent', agent: 'Sage', durationSeconds: 14, round: 3,
    analysisJobId: null, killCount: 1, matchId: 'match-1', gameMode: 'COMPETITIVE', game: 'valorant', weapon: 'Vandal',
    abilitySlot: null, momentOffsetMs: 61_000, clipStartMs: 53_000, ...over,
  }
}
function store(): ClipStore { const s = new ClipStore(); s.setUserScope(7); return s }
const stubFile = (): string => path.join(runtime.root, 'users', '7', 'clips-expired.json')

beforeEach(() => { runtime.root = fs.mkdtempSync(path.join(os.tmpdir(), 'uf-clip-expired-')) })
afterEach(() => { vi.useRealTimers(); fs.rmSync(runtime.root, { recursive: true, force: true }) })

describe('automatic clip removal', () => {
  it('keeps a stub with the moment when the clip limit removes a file', () => {
    const s = store()
    const first = s.add(clip({ matchId: 'match-old' }))
    for (let i = 0; i < MAX_CLIPS; i++) s.add(clip({ trigger: 'ace' }))
    expect(s.getAll()).toHaveLength(MAX_CLIPS)
    expect(fs.existsSync(first.path)).toBe(false)
    expect(store().getExpired('match-old')).toEqual([expect.objectContaining({
      id: first.id, matchId: 'match-old', round: 3, momentOffsetMs: 61_000, trigger: 'kill', expiredAt: expect.any(Number),
    })])
    expect(s.getExpired('match-1')).toEqual([])
  })

  it('at the limit, removes a clip with a cloud copy before a local-only one, and never a favourite', () => {
    const s = store()
    const favourite = s.add(clip())
    s.update(favourite.id, { favorited: true })
    const local = s.add(clip())
    const uploaded = Array.from({ length: MAX_CLIPS - 2 }, () => s.add(clip({ trigger: 'ace' })))
    for (const c of uploaded) s.update(c.id, { apiClipId: n++, uploadStatus: 'uploaded' })
    const added = s.add(clip())
    expect(s.getAll()).toHaveLength(MAX_CLIPS)
    for (const kept of [favourite, local, added]) expect(fs.existsSync(kept.path)).toBe(true)
    expect(uploaded.filter(c => !fs.existsSync(c.path))).toHaveLength(1)
  })

  it('goes past the limit when every clip is a favourite', () => {
    const s = store()
    for (let i = 0; i < MAX_CLIPS; i++) s.update(s.add(clip()).id, { favorited: true })
    s.add(clip())
    expect(s.getAll()).toHaveLength(MAX_CLIPS + 1)
    expect(s.getAll().every(c => fs.existsSync(c.path))).toBe(true)
  })

  it('keeps stubs when old clips are pruned by age', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) })
    const s = store()
    const old = s.add(clip())
    const favourite = s.add(clip())
    s.update(favourite.id, { favorited: true })
    vi.setSystemTime(Date.UTC(2026, 2, 1))
    expect(s.pruneKillClipsByAge(30)).toBe(1)
    expect(s.getAll().map(c => c.id)).toEqual([favourite.id])
    expect(s.getExpired().map(c => c.id)).toEqual([old.id])
  })

  it('keeps the clip file when its stub cannot be saved', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) })
    const s = store()
    const old = s.add(clip())
    fs.writeFileSync(stubFile(), 'not json')
    vi.setSystemTime(Date.UTC(2026, 2, 1))
    expect(s.pruneByAge(30)).toBe(0)
    expect(fs.existsSync(old.path)).toBe(true)
    expect(s.getAll()).toHaveLength(1)
  })

  it('leaves nothing behind for a clip the player deletes', () => {
    const s = store()
    s.remove(s.add(clip()).id)
    expect(s.getExpired()).toEqual([])
  })
})
