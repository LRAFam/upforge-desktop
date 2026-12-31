import { describe, expect, it } from 'vitest'
import { ValorantReplayUploader, type Send } from './valorant-replay-uploader'

function fakeSend(replies: Record<string, { status: number; body?: string }>) {
  const calls: { method: string; url: string; body: Buffer | string }[] = []
  const send: Send = async (method, url, _headers, body) => {
    calls.push({ method, url, body })
    const key = Object.keys(replies).find((k) => url.includes(k)) ?? ''
    const r = replies[key] ?? { status: 200 }
    return { status: r.status, body: r.body ?? '{}' }
  }
  return { send, calls }
}

const meta = { gameVersion: 'release-13.09', checksum: 'abc', queueId: 'competitive' }
const make = (send: Send, token: string | null = 't') => new ValorantReplayUploader(() => token, '3.1.2', send, () => 'https://api.test')

describe('ValorantReplayUploader', () => {
  it('presigns, puts the bytes to storage and confirms', async () => {
    const { send, calls } = fakeSend({ presign: { status: 200, body: JSON.stringify({ upload_id: 'u1', upload_url: 'https://store.test/put' }) } })
    expect(await make(send).upload('m1', Buffer.from('vrf'), meta)).toEqual({ ok: true })
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST https://api.test/api/valorant/replays/presign', 'PUT https://store.test/put', 'POST https://api.test/api/valorant/replays/confirm'])
    expect(JSON.parse(String(calls[0].body))).toEqual({ match_id: 'm1', game_version: 'release-13.09', checksum: 'abc', size_bytes: 3, queue_id: 'competitive', include_other_modes: false })
  })

  it('names the recording of the match when this PC has one', async () => {
    const { send, calls } = fakeSend({ presign: { status: 200, body: '{"already_uploaded":true}' } })
    await make(send).upload('m1', Buffer.from('vrf'), { ...meta, recordingUid: 'rec-1' })
    expect(JSON.parse(String(calls[0].body))).toMatchObject({ match_id: 'm1', recording_uid: 'rec-1' })
  })

  it('stops when the server already has the replay', async () => {
    const { send, calls } = fakeSend({ presign: { status: 200, body: '{"already_uploaded":true}' } })
    expect(await make(send).upload('m1', Buffer.from('vrf'), meta)).toEqual({ ok: true })
    expect(calls).toHaveLength(1)
  })

  it('names the step that failed', async () => {
    expect(await make(fakeSend({ presign: { status: 404 } }).send).upload('m1', Buffer.from('x'), meta)).toEqual({ ok: false, error: 'presign_http_404' })
    const ok = JSON.stringify({ upload_id: 'u', upload_url: 'https://store.test/put' })
    expect(await make(fakeSend({ presign: { status: 200, body: ok }, 'store.test': { status: 403 } }).send).upload('m1', Buffer.from('x'), meta))
      .toEqual({ ok: false, error: 'storage_http_403' })
    expect(await make(fakeSend({}).send, null).upload('m1', Buffer.from('x'), meta)).toEqual({ ok: false, error: 'not_signed_in' })
  })

  it('reports failures with the app version and never throws', async () => {
    const { send, calls } = fakeSend({})
    await make(send).report('m1', 'no_replay', { attempts: 6, queueId: 'swiftplay' })
    expect(JSON.parse(String(calls[0].body))).toEqual({ match_id: 'm1', error: 'no_replay', game_version: null, attempts: 6, queue_id: 'swiftplay', app_version: '3.1.2' })
    await expect(make(async () => { throw new Error('offline') }).report('m1', 'x', { attempts: 1 })).resolves.toBeUndefined()
  })

  it('turns a replay_limit 429 into a pause with the numbers, and any other 429 into plain pacing', async () => {
    const body = JSON.stringify({ success: false, error: 'replay_limit', unlimited: false, limit: 30, used: 30, paused: true,
      paused_until: '2027-01-03T10:00:00Z', resets_at: '2027-01-03T10:00:00Z', plan_name: 'Free', next_plan: 'Plus',
      next_plan_tier: 'premium', next_plan_limit: 150 })
    const res = await make(fakeSend({ presign: { status: 429, body } }).send).upload('m1', Buffer.from('x'), { ...meta, includeOtherModes: true })
    expect(res).toEqual({ ok: false, error: 'replay_limit', usage: { unlimited: false, limit: 30, used: 30, paused: true,
      pausedUntil: '2027-01-03T10:00:00Z', resetsAt: '2027-01-03T10:00:00Z', planName: 'Free', nextPlan: 'Plus', nextPlanTier: 'premium', nextPlanLimit: 150 } })
    expect(await make(fakeSend({ presign: { status: 429, body: '{"message":"Too Many Attempts."}' } }).send).upload('m1', Buffer.from('x'), meta))
      .toEqual({ ok: false, error: 'presign_http_429' })
  })

  it('reads the replay limit for Settings, null when unreachable', async () => {
    const { send, calls } = fakeSend({ usage: { status: 200, body: JSON.stringify({ success: true, unlimited: true, limit: null, used: 4, paused: false,
      paused_until: null, resets_at: null, plan_name: null, next_plan: null, next_plan_tier: null, next_plan_limit: null }) } })
    expect(await make(send).usage(true)).toMatchObject({ unlimited: true, limit: null, used: 4, nextPlan: null })
    expect(calls[0].url).toBe('https://api.test/api/valorant/replays/usage?include_other_modes=1')
    expect(await make(fakeSend({ usage: { status: 500 } }).send).usage(false)).toBeNull()
    expect(await make(fakeSend({}).send, null).usage(false)).toBeNull()
  })
})

