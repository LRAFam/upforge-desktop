import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import pkg from '../../package.json'

const mocks = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('child_process', () => ({ spawn: mocks.spawn }))
vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: true, getAppPath: () => '/not-used' } }))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), info: vi.fn() } }))
vi.mock('./background-work', () => ({ backgroundWork: { run: (fn: (signal: AbortSignal) => Promise<void>) => fn(new AbortController().signal) } }))

let install = ''
afterEach(() => {
  vi.unstubAllGlobals()
  if (install) fs.rmSync(install, { recursive: true, force: true })
})

it('extracts with the packaged Windows resource even when ffmpeg is absent from PATH', async () => {
  install = fs.mkdtempSync(path.join(os.tmpdir(), 'UpForge install '))
  const resource = pkg.build.extraResources.find(entry => entry.from === 'resources/ffmpeg')!
  const bundled = path.join(install, resource.to, 'ffmpeg.exe')
  fs.mkdirSync(path.dirname(bundled), { recursive: true })
  fs.writeFileSync(bundled, 'mock packaged executable')
  vi.stubGlobal('process', { ...process, platform: 'win32', resourcesPath: install, env: { ...process.env, PATH: '' } })
  mocks.spawn.mockImplementation((binary: string) => {
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: vi.fn() })
    queueMicrotask(() => {
      if (binary !== bundled || !fs.existsSync(binary)) child.emit('error', new Error('spawn ffmpeg.exe ENOENT'))
      else child.emit('close', 0)
    })
    return child
  })
  const { ClipExtractor } = await import('./clip-extractor')
  await new ClipExtractor().extract({ sourcePath: path.join(install, 'source.mp4'), outputPath: path.join(install, 'clip.mp4'), startOffsetMs: 1_000, durationMs: 5_000 })
  expect(mocks.spawn).toHaveBeenCalledOnce()
  expect(mocks.spawn.mock.calls[0]![0]).toBe(bundled)
  expect(mocks.spawn.mock.calls[0]![2]).toMatchObject({ windowsHide: true })
})

it('ships the white logo in the packaged branding folder and burns it into shareable clips', async () => {
  const resource = pkg.build.extraResources.find(entry => entry.from === 'resources/branding')!
  expect(resource).toBeDefined()
  const repoLogo = path.join(__dirname, '..', '..', resource.from, 'upforge-logo-white.png')
  expect(fs.existsSync(repoLogo)).toBe(true)

  install = fs.mkdtempSync(path.join(os.tmpdir(), 'UpForge install '))
  const ffmpeg = path.join(install, 'ffmpeg', 'ffmpeg.exe')
  const logo = path.join(install, resource.to, 'upforge-logo-white.png')
  fs.mkdirSync(path.dirname(ffmpeg), { recursive: true })
  fs.mkdirSync(path.dirname(logo), { recursive: true })
  fs.writeFileSync(ffmpeg, 'mock packaged executable')
  fs.copyFileSync(repoLogo, logo)
  vi.stubGlobal('process', { ...process, platform: 'win32', resourcesPath: install, env: { ...process.env, PATH: '' } })
  mocks.spawn.mockReset()
  mocks.spawn.mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: vi.fn() })
    queueMicrotask(() => child.emit('close', 0))
    return child
  })
  vi.resetModules()
  const { ClipExtractor } = await import('./clip-extractor')
  const extractor = new ClipExtractor()
  vi.spyOn(extractor, 'probeDimensions').mockResolvedValue({ width: 1920, height: 1080 })
  const result = await extractor.extract({
    sourcePath: path.join(install, 'source.mp4'), outputPath: path.join(install, 'clip.mp4'),
    startOffsetMs: 1_000, durationMs: 5_000, watermark: true, game: 'valorant',
  })
  expect(result.watermarked).toBe(true)
  const args = mocks.spawn.mock.calls.at(-1)![1] as string[]
  expect(args[args.indexOf(logo) - 1]).toBe('-i')
  expect(args[args.indexOf('-filter_complex') + 1]).toContain('scale=-2:48')
  expect(args[args.indexOf('[v]') - 1]).toBe('-map')

  // Opt-in: AI-review inputs (no flag) never get the logo.
  const plain = await extractor.extract({
    sourcePath: path.join(install, 'source.mp4'), outputPath: path.join(install, 'plain.mp4'),
    startOffsetMs: 1_000, durationMs: 5_000,
  })
  expect(plain.watermarked).toBe(false)
  const plainArgs = mocks.spawn.mock.calls.at(-1)![1] as string[]
  expect(plainArgs).not.toContain(logo)
  expect(plainArgs).not.toContain('-filter_complex')

  // Saved clips that skipped extract() (OBS replay saves) can be branded afterwards.
  const applied = await extractor.applyClipWatermark(path.join(install, 'replay.mp4'), path.join(install, 'replay_wm.mp4'), 'lol')
  expect(applied.watermarked).toBe(true)
  const appliedArgs = mocks.spawn.mock.calls.at(-1)![1] as string[]
  expect(appliedArgs).toContain(logo)
  expect(appliedArgs[appliedArgs.indexOf('-filter_complex') + 1]).toContain('overlay=x=H*0.02:y=H*0.02')

  // Missing asset: nothing is written, the caller keeps the original file.
  fs.rmSync(logo)
  const calls = mocks.spawn.mock.calls.length
  expect(await extractor.applyClipWatermark(path.join(install, 'replay.mp4'), path.join(install, 'x.mp4'), 'lol')).toEqual({ watermarked: false })
  expect(mocks.spawn.mock.calls.length).toBe(calls)
})
