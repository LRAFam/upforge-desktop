import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getAppPath: () => '/tmp', isPackaged: false },
}))

import { buildArchivePresignBody, buildDesktopPresignBody, UploadManager, type UploadOptions } from './upload-manager'
import type { AuthManager } from './auth-manager'

function options(recordingId?: string, onboardingBonus = false): UploadOptions {
  return {
    videoPath: '/tmp/match.mp4',
    riotName: 'Player',
    riotTag: 'EUW',
    game: 'valorant',
    map: 'Ascent',
    agent: 'Sova',
    timeline: null,
    recordingId,
    onboardingBonus,
    onProgress: () => {},
  }
}

describe('desktop presign contract', () => {
  it.each(['valorant', 'cs2', 'deadlock', 'lol'])('sends explicit focus for %s even with deferred match data', (game) => {
    const opts = { ...options(), game, focusAreas: ['Positioning'], deferMatchDataOnPresign: true }
    expect(buildDesktopPresignBody(opts, 1234)).toMatchObject({ game, focus_areas: ['Positioning'] })
  })
  it('sends the canonical local recording id', () => {
    const recordingId = '11111111-1111-4111-8111-111111111111'

    expect(buildDesktopPresignBody(options(recordingId), 1234)).toMatchObject({
      client_recording_id: recordingId,
      file_size_bytes: 1234,
    })
  })

  it('ties the analysis upload and the cloud copy to the same recording and match', () => {
    const recordingId = '11111111-1111-4111-8111-111111111111'
    const matchId = '22222222-2222-4222-8222-222222222222'
    const opts = { ...options(recordingId), matchId, deferMatchDataOnPresign: true }
    const link = { recording_uid: recordingId, match_id: matchId, game: 'valorant' }
    expect(buildDesktopPresignBody(opts, 1)).toMatchObject(link)
    expect(buildArchivePresignBody(opts, 1, 'key')).toMatchObject({ ...link, upload_key: 'key', file_size_bytes: 1 })
    expect(buildArchivePresignBody(options(), 1, 'key')).not.toHaveProperty('recording_uid')
    expect(buildArchivePresignBody(options(), 1, 'key')).not.toHaveProperty('match_id')
  })

  it('does not invent a recording id for legacy upload callers', () => {
    expect(buildDesktopPresignBody(options(), 1234)).not.toHaveProperty('client_recording_id')
  })

  it('claims the onboarding bonus only when the recording is explicitly tagged', () => {
    expect(buildDesktopPresignBody(options('11111111-1111-4111-8111-111111111111', true), 1234))
      .toHaveProperty('onboarding_bonus', true)
    expect(buildDesktopPresignBody(options(), 1234)).not.toHaveProperty('onboarding_bonus')
  })

  it('marks admin onboarding tests explicitly', () => {
    const opts = options('11111111-1111-4111-8111-111111111111', true)
    opts.onboardingAdminTest = true

    expect(buildDesktopPresignBody(opts, 1234)).toMatchObject({
      onboarding_bonus: true,
      onboarding_admin_test: true,
    })
  })
})

it('carries the exact focus through completion, archive analysis and retry without a global setting', async () => {
  const manager = new UploadManager({ getToken: () => 'test' } as AuthManager)
  const calls: Array<{ url: string; body: Record<string, unknown> }> = []
  const internal = manager as unknown as {
    _apiPost: (url: string, body: string) => Promise<Record<string, unknown>>
    _putToS3: () => Promise<void>
    _finishUploadOnce: (...args: unknown[]) => Promise<unknown>
  }
  internal._apiPost = async (url, body) => { calls.push({ url, body: JSON.parse(body) }); return { job_id: 'job' } }
  internal._putToS3 = async () => {}
  const focus = ['Trading after teammate contact']
  const opts = { ...options(), focusAreas: focus }
  await internal._finishUploadOnce(opts, 1, { upload_url: 'https://upload.invalid' }, 'job', 'test', 0,
    'https://api.invalid', 100, { setProgress() {} }, 1)
  await manager.analyseArchive('archive', 'deadlock', null, undefined, focus)
  await manager.retrySubmission('job', focus)
  expect(calls.map(call => call.body.focus_areas)).toEqual([focus, focus, focus])
  await manager.analyseArchive('other-archive', 'cs2')
  expect(calls.at(-1)?.body).not.toHaveProperty('focus_areas')
})

it('sends X-Client-Version and X-Client on desktop submission API calls', async () => {
  const http = await import('node:http')
  const { APP_VERSION } = await import('./app-version')
  const seen: Array<string | undefined> = []
  const client: Array<string | undefined> = []
  const server = http.createServer((req, res) => {
    seen.push(req.headers['x-client-version'] as string | undefined)
    client.push(req.headers['x-client'] as string | undefined)
    req.resume()
    req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"job_id":"job-v"}') })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  try {
    const port = (server.address() as { port: number }).port
    const manager = new UploadManager({ getToken: () => 'test' } as AuthManager)
    const internal = manager as unknown as { _apiPostOnce: (url: string, body: string, token: string) => Promise<unknown> }
    await internal._apiPostOnce(`http://127.0.0.1:${port}/api/desktop-submissions/presign`, '{}', 'test')
    expect(seen).toEqual([APP_VERSION])
    expect(client).toEqual(['desktop'])
  } finally {
    server.close()
  }
})
