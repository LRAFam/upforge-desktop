import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cs2MatchKeyForDemo, keepCs2MatchKey, linkRecordingClips, rememberValveDemo } from './cs2-match-key'

let dir = ''
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-key-')) })
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })
const demo = (name: string, body: string) => { const p = path.join(dir, name); fs.writeFileSync(p, body); return p }

describe('cs2MatchKeyForDemo', () => {
  it('gives a copy of the same demo the same key, and another demo a different one', async () => {
    const key = await cs2MatchKeyForDemo(demo('a.dem', 'one'))
    expect(key).toMatch(/^demo:[0-9a-f]{32}$/)
    expect(await cs2MatchKeyForDemo(demo('copy.dem', 'one'))).toBe(key)
    expect(await cs2MatchKeyForDemo(demo('b.dem', 'two'))).not.toBe(key)
  })
  it("uses Valve's match id for a demo from Steam, and nothing for a missing file", async () => {
    const file = demo('steam.dem', 'x')
    rememberValveDemo(file, '3701234567890123456')
    expect(await cs2MatchKeyForDemo(file)).toBe('3701234567890123456')
    expect(await cs2MatchKeyForDemo(path.join(dir, 'gone.dem'))).toBeNull()
  })
})

it('keepCs2MatchKey keeps a Valve id over a fingerprint, but follows a newly attached demo', () => {
  expect(keepCs2MatchKey('370', 'demo:1')).toBe('370')
  expect(keepCs2MatchKey('370', '371')).toBe('371')
  expect(keepCs2MatchKey('demo:1', 'demo:2')).toBe('demo:2')
  expect(keepCs2MatchKey('demo:1', null)).toBe('demo:1')
  expect(keepCs2MatchKey(null, null)).toBeNull()
})

it('linkRecordingClips gives only this recording\'s clips the match', () => {
  const clips = [{ id: 'a', matchId: null, recordingUid: 'r1' }, { id: 'b', matchId: null, recordingUid: 'r2' }, { id: 'c', matchId: 'demo:1', recordingUid: 'r1' }, { id: 'd', matchId: null }]
  const changed: string[] = []
  expect(linkRecordingClips({ getAll: () => clips, update: id => { changed.push(id) } }, 'r1', 'demo:1')).toBe(1)
  expect(changed).toEqual(['a'])
})
