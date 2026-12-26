import { describe, expect, it, vi } from 'vitest'
import type { CompactReplay } from '../../src/lib/replay-viewer'
import type { ClipRecord } from './clip-store'
import type { PendingRecording } from './recordings-store'
import {
  clipInFullMatch, cloudFootage, findMomentFootage, momentInClip, momentInRecording, momentInReplay, parseMomentRequest,
  type FullMatchDeps, type MomentDeps, type MomentRequest,
} from './match-moment'


const M = '2f1b2a7c-1111-4222-8333-944455556666'
const ME = 'me'
const kill = (round: number, roundMs: number, gameMs: number, killerPuuid: string, victimPuuid: string) => ({
  EventID: gameMs, EventName: 'ChampionKill' as const, EventTime: gameMs / 1000, killerName: '', victimName: '', assistants: [],
  round, timeSinceRoundStartMillis: roundMs, timeSinceGameStartMillis: gameMs, videoOffsetMs: gameMs, killerPuuid, victimPuuid,
})
const FIRST = kill(6, 50_000, 550_000, ME, 'x')
const DEATH = kill(6, 72_000, 572_000, 'y', ME)
/** Round-timer offset of 10 s: video = match clock + 10 s. */
const timeline = (measured = true) => ({
  game: 'valorant', puuid: ME, matchDetails: { big: true }, killEvents: [FIRST, DEATH], playerKills: [FIRST], playerDeaths: [DEATH],
  roundTimerOffsetMs: 10_000, videoSyncOffsetMs: -8_000,
  roundTimerEvidence: measured ? { samples: 12, rounds: 4, spreadMs: 40, outliers: 0 } : undefined,
}) as unknown as NonNullable<PendingRecording['timeline']>
const req = (over: Partial<MomentRequest> = {}): MomentRequest => ({ game: 'valorant', matchId: M, round: 7, t: 72_000, kind: 'death', ...over })
const row = (over: Partial<PendingRecording> = {}) => ({ id: 'rec-1', game: 'valorant', matchId: M, path: '/v/match.mp4', timeline: timeline(), ...over }) as PendingRecording
const clip = (over: Partial<ClipRecord> = {}) => ({
  id: 'c1', matchId: M, path: '/v/clip.mp4', round: 6, clipStartMs: 574_000, momentOffsetMs: 582_000, durationSeconds: 14,
  roundTimeMs: 72_000, eventKind: 'death', ...over,
}) as ClipRecord
const deps = (over: Partial<MomentDeps> = {}): MomentDeps => ({ recording: () => row(), clips: () => [clip()], localFile: p => p ?? null, get: null, ...over,
  recomputeVideoTimes: (t) => { for (const e of [...t.playerDeaths, ...t.playerKills, ...t.killEvents]) e.videoOffsetMs = e.timeSinceGameStartMillis! + 10_000 },
  })

describe('parseMomentRequest', () => {
  it('keeps a round game with a plain match id and drops anything else', () => {
    expect(parseMomentRequest(req())).toEqual(req())
    expect(parseMomentRequest({ ...req(), t: -5, kind: 'assist' })).toMatchObject({ t: null, kind: null })
    for (const bad of [null, { ...req(), round: 0 }, { ...req(), matchId: '../x' }, { ...req(), game: 'lol' }]) expect(parseMomentRequest(bad)).toBeNull()
  })
})

describe('momentInRecording', () => {
  it('finds the event itself, or measures from the nearest event of the round', () => {
    expect(momentInRecording(timeline(), req({ t: 72_400 }))).toEqual({ videoMs: 572_000, roundMs: 72_000 })
    expect(momentInRecording(timeline(), req({ t: 60_000 }))).toEqual({ videoMs: 560_000, roundMs: 60_000 })
    expect(momentInRecording(timeline(), req({ t: null }))?.videoMs).toBe(572_000)
    expect(momentInRecording(timeline(), req({ t: null, kind: null }))?.videoMs).toBe(550_000)
  })
  it('says nothing about a round without events', () => {
    expect(momentInRecording(timeline(), req({ round: 8 }))).toBeNull()
    expect(momentInRecording(null, req())).toBeNull()
  })
})

describe('momentInClip', () => {
  it('uses the video time, else the round time, and only inside the clip', () => {
    expect(momentInClip(clip(), req(), 582_000)).toBe(8_000)
    expect(momentInClip(clip(), req(), 600_000)).toBeNull()
    expect(momentInClip(clip(), req({ t: 70_000 }), null)).toBe(6_000)
    expect(momentInClip(clip({ round: 5 }), req(), null)).toBeNull()
    expect(momentInClip(clip({ roundTimeMs: null }), req(), null)).toBeNull()
    expect(momentInClip(clip(), req({ t: null, kind: 'kill' }), null)).toBeNull()
  })
})

describe('findMomentFootage', () => {
  it('plays the recording on this PC first, then the clip, without asking the server', async () => {
    const get = vi.fn()
    const found = await findMomentFootage(req(), deps({ get }))
    expect(found).toEqual([
      { type: 'recording', place: 'pc', confidence: 'exact', src: '/v/match.mp4', momentMs: 582_000, startMs: 578_000, recordingId: 'rec-1' },
      { type: 'clip', place: 'pc', confidence: 'exact', src: '/v/clip.mp4', momentMs: 8_000, startMs: 4_000 },
    ])
    expect(get).not.toHaveBeenCalled()
  })
  it('starts earlier and says approximate when the video offset is not proven', async () => {
    const [first] = await findMomentFootage(req(), deps({ recording: () => row({ timeline: timeline(false) }) }))
    expect(first).toMatchObject({ confidence: 'approx', startMs: 574_000 })
    expect(first).not.toHaveProperty('syncedByHand')
  })
  it('says when the player lined the video up by hand', async () => {
    const nudged = { ...timeline(), videoSyncOffsetMs: -6_500 } as NonNullable<PendingRecording['timeline']>
    const [first] = await findMomentFootage(req(), deps({ recording: () => row({ timeline: nudged }) }))
    expect(first).toMatchObject({ confidence: 'approx', syncedByHand: true })
  })
  it('does not change the stored match data', async () => {
    const rec = row()
    await findMomentFootage(req(), deps({ recording: () => rec }))
    expect(rec.timeline).toEqual(timeline())
  })
  it('uses the clip when the recording file is gone, but not one of another recording', async () => {
    const localFile = (p: string | null | undefined) => (p === '/v/clip.mp4' ? p : null)
    expect((await findMomentFootage(req(), deps({ localFile }))).map(f => f.type)).toEqual(['clip'])
    expect(await findMomentFootage(req(), deps({ localFile, clips: () => [clip({ recordingUid: 'rec-2' })] }))).toEqual([])
  })
  it('asks the server with the round time only when nothing is on this PC', async () => {
    const get = vi.fn(async () => ({ data: { sources: [
      { type: 'recording', confidence: 'exact', url: 'https://x.test/v', start_ms: 1_000, moment_ms: 5_000 },
      { type: 'replay', confidence: 'exact', url: 'https://x.test/r', round: 7 },
    ] } }))
    const found = await findMomentFootage(req({ t: null }), deps({ localFile: () => null, get }))
    expect(get).toHaveBeenCalledWith(`/api/matches/valorant/${M}/moment`, { params: { round: 7, t: 72_000, kind: 'death' } })
    expect(found).toEqual([{ type: 'recording', place: 'cloud', confidence: 'exact', src: 'https://x.test/v', startMs: 1_000, momentMs: 5_000 }])
  })
  it('comes back empty on an API without the page, or with no time to ask for', async () => {
    const get = vi.fn(async () => { throw new Error('404') })
    expect(await findMomentFootage(req(), deps({ recording: () => null, clips: () => [], get }))).toEqual([])
    expect(await findMomentFootage(req({ t: null }), deps({ recording: () => null, clips: () => [], get }))).toEqual([])
    expect(get).toHaveBeenCalledTimes(1)
  })
})

it('cloudFootage drops links that are not https and unknown types', () => {
  expect(cloudFootage({ sources: [{ type: 'recording', url: 'http://x.test', start_ms: 0, moment_ms: 1 }, { type: 'other', url: 'https://x.test', start_ms: 0, moment_ms: 1 }, null] })).toEqual([])
  expect(cloudFootage(null)).toEqual([])
})

describe('momentInReplay', () => {
  const c = {
    rounds: [{ n: 7, start_ms: 200_000, buy_end_ms: 230_000, end_ms: 300_000 }],
    kills: [{ t: 250_100, killer: ME, victim: 'x' }, { t: 272_300, killer: 'y', victim: ME }],
  } as unknown as CompactReplay
  it('finds the kill at that round time and who the player was', () => {
    expect(momentInReplay(c, req(), null)).toEqual({ round: 7, tMs: 272_300, me: ME })
    expect(momentInReplay(c, req({ t: 50_000, kind: 'kill' }), null)).toEqual({ round: 7, tMs: 250_100, me: ME })
    expect(momentInReplay(c, req({ t: 60_000 }), ME)).toEqual({ round: 7, tMs: 260_000, me: ME })
  })
  it('works without a time when the player is known, and not for a round it does not have', () => {
    expect(momentInReplay(c, req({ t: null }), ME)?.tMs).toBe(272_300)
    expect(momentInReplay(c, req({ t: null }), null)).toBeNull()
    expect(momentInReplay(c, req({ round: 9 }), ME)).toBeNull()
    expect(momentInReplay(c, req({ t: 200_000 }), ME)).toBeNull()
  })
})

describe('clipInFullMatch', () => {
  const cut = (over: Partial<ClipRecord> = {}) => clip({ recordingUid: 'rec-1', ...over })
  const full = (over: Partial<FullMatchDeps> = {}): FullMatchDeps => ({
    recording: () => row(), recordingById: id => (id === 'rec-1' ? row() : null), localFile: p => p ?? null, get: null,
    recomputeVideoTimes: deps().recomputeVideoTimes, archiveUrl: async () => null, ...over,
  })
  it('opens the recording on this PC exactly where the clip starts', async () => {
    const get = vi.fn()
    expect(await clipInFullMatch(cut(), full({ get }))).toEqual({
      type: 'recording', place: 'pc', confidence: 'exact', src: '/v/match.mp4', startMs: 574_000, momentMs: 582_000, recordingId: 'rec-1',
    })
    expect(get).not.toHaveBeenCalled()
  })
  it('older clips: found by match or by moment, so the place is approximate', async () => {
    expect(await clipInFullMatch(cut({ recordingUid: null }), full())).toMatchObject({ confidence: 'approx', startMs: 574_000 })
    expect(await clipInFullMatch(cut({ clipStartMs: null }), full())).toMatchObject({ confidence: 'approx', momentMs: 582_000 })
  })
  it('a recording cut since: finds the event again, or offers nothing', async () => {
    const trimmed = () => row({ timeline: { ...timeline(), vodTrimStartMs: 60_000 } as PendingRecording['timeline'] })
    expect(await clipInFullMatch(cut({ clipStartMs: 1 }), full({ recordingById: trimmed }))).toMatchObject({ momentMs: 582_000, startMs: 578_000 })
    expect(await clipInFullMatch(cut({ roundTimeMs: null }), full({ recordingById: trimmed }))).toBeNull()
  })
  it('gone from this PC: the cloud copy, and nothing when that is gone too', async () => {
    const get = vi.fn(async () => ({ data: { recording: { url: 'https://x.test/full', state: 'ready' }, start_ms: 574_000, moment_ms: 582_000 } }))
    const off = { localFile: () => null }
    expect(await clipInFullMatch(cut({ apiClipId: 5 }), full({ ...off, get }))).toMatchObject({ place: 'cloud', src: 'https://x.test/full', startMs: 574_000, confidence: 'exact' })
    expect(get).toHaveBeenCalledWith('/api/clips/5/source')
    const expired = async () => ({ data: { recording: { url: null, state: 'expired' }, start_ms: 1, moment_ms: 2 } })
    expect(await clipInFullMatch(cut({ apiClipId: 5 }), full({ ...off, get: expired }))).toBeNull()
  })
  it('a clip that was never uploaded still opens its uploaded recording', async () => {
    const found = await clipInFullMatch(cut(), full({
      localFile: () => null, get: async () => ({}), recordingById: () => row({ archiveId: 'a1' }), archiveUrl: async () => 'https://x.test/archive',
    }))
    expect(found).toMatchObject({ place: 'cloud', src: 'https://x.test/archive', startMs: 574_000 })
  })
})
