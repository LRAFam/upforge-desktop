import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { OBSRecorder } from './obs-recorder'
import { waitForRecordingProgress, waitForRecordingStopped } from './obs-record-progress'
import { runObsTestRecording } from './obs-preflight'
import { withObsRecordingOperation } from './obs-recording-operation'
import { startRecordingWhenReady } from './recording-start'
import { getUpForgeSceneIdentity, retargetUpForgeCapture } from './obs-setup'
import { getFreeDiskSpace, getFreeDiskSpaceIfKnown } from './disk-space'

const mock = vi.hoisted(() => ({ call: vi.fn(), on: vi.fn(), fileSize: 100, sizes: {} as Record<string, number>, root: '' }))
vi.mock('obs-websocket-js', () => ({ OBSWebSocket: class { call = mock.call; on = mock.on } }))
vi.mock('electron', () => ({ app: { getPath: () => mock.root, getAppPath: () => mock.root }, nativeImage: {} }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('./disk-space', () => ({ getFreeDiskSpace: vi.fn(async () => Infinity), getFreeDiskSpaceIfKnown: vi.fn(async () => Infinity), CRITICAL_FREE_DISK_BYTES: 100, STOP_RECORDING_FREE_DISK_BYTES: 50, WARN_FREE_DISK_BYTES: 200 }))
vi.mock('./obs-setup', () => ({ UPFORGE_SCENE_NAME: 'UpForge', isUpForgeCaptureName: (n: string) => n.startsWith('UpForge Capture'), retargetUpForgeCapture: vi.fn(), fitUpForgeCaptureToCanvas: vi.fn(), getUpForgeSceneIdentity: vi.fn(async () => null) }))
vi.mock('./game-window-finder', () => ({ resolveObsCaptureWindow: async () => 'CS2', findObsWindowString: async () => null }))
vi.mock('fs', async (original) => ({
  ...await original<typeof import('fs')>(),
  existsSync: () => true,
  statSync: (file: string) => ({ size: mock.sizes[file] ?? mock.fileSize }),
}))

function recorder() {
  const rec = new OBSRecorder(() => ({ host: 'localhost', port: 4455, password: '', replayBufferSeconds: 30, obsPreserveActiveScene: false }))
  // Simulate an already connected, owned recording without launching OBS.
  Object.assign(rec, { _connected: true, _recording: true, _matchOwnedRecording: true, _outputPath: '/tmp/match.mp4', _startedAt: Date.now() })
  rec.onStatusChange = vi.fn()
  return rec
}

beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks(); mock.fileSize = 100; mock.sizes = {}
  mock.root = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-recorder-test-'))
})
afterEach(() => {
  vi.clearAllTimers(); vi.useRealTimers()
  fs.rmSync(mock.root, { recursive: true, force: true })
})

describe('profile recording directory startup', () => {
  it('creates a fresh profile folder before checking its free space and starting capture', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-start-directory-'))
    const savePath = path.join(root, 'users', '3', 'recordings')
    vi.mocked(getFreeDiskSpace).mockImplementation(async directory => fs.existsSync(directory) ? Infinity : 0)
    let active = false
    let bytes = 0
    mock.call.mockImplementation(async (method) => {
      if (method === 'GetProfileParameter') return { parameterValue: 'Simple' }
      if (method === 'GetProfileList') return { currentProfileName: 'UpForge', profiles: ['UpForge'] }
      if (method === 'StartRecord') active = true
      return { outputActive: active, outputBytes: bytes += 100 }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    try {
      const starting = Promise.allSettled([rec.start('lol', {
        quality: '720p', bitrate: 5, audioEnabled: true, savePath, captureMonitor: 'auto', manageObsVideo: false,
      })])
      await vi.advanceTimersByTimeAsync(1000)
      expect(await starting).toEqual([{ status: 'fulfilled', value: undefined }])
      expect(fs.statSync(savePath).isDirectory()).toBe(true)
      expect(mock.call).toHaveBeenCalledWith('SetRecordDirectory', { recordDirectory: savePath })
      expect(rec.isActivelyRecording()).toBe(true)
    } finally {
      vi.mocked(getFreeDiskSpace).mockResolvedValue(Infinity)
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('wrong OBS scene at match start', () => {
  function startingRecorder() {
    let active = false
    let bytes = 0
    mock.call.mockImplementation(async (method) => {
      if (method === 'GetProfileParameter') return { parameterValue: 'Simple' }
      if (method === 'GetProfileList') return { currentProfileName: 'UpForge', profiles: ['UpForge'] }
      if (method === 'StartRecord') active = true
      return { outputActive: active, outputBytes: bytes += 100 }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null,
      _gameplaySceneIdentity: { collectionName: 'Main', sceneName: 'UpForge', sceneUuid: 'old-uuid' } })
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    return rec
  }
  const config = { quality: '720p', bitrate: 5, audioEnabled: true, savePath: '', captureMonitor: 'auto', manageObsVideo: false } as const

  it('re-reads the UpForge scene and selects it again instead of refusing the match', async () => {
    const rec = startingRecorder()
    const fresh = { collectionName: 'Main', sceneName: 'UpForge', sceneUuid: 'new-uuid' }
    vi.mocked(getUpForgeSceneIdentity).mockResolvedValueOnce(fresh)
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValueOnce(false).mockResolvedValue(true)
    const starting = Promise.allSettled([rec.start('valorant', { ...config, savePath: mock.root })])
    await vi.advanceTimersByTimeAsync(1000)
    expect(await starting).toEqual([{ status: 'fulfilled', value: undefined }])
    expect(mock.call).toHaveBeenCalledWith('SetCurrentProgramScene', { sceneName: 'UpForge' })
    expect((rec as unknown as { _gameplaySceneIdentity: unknown })._gameplaySceneIdentity).toEqual(fresh)
    expect(mock.call).toHaveBeenCalledWith('StartRecord')
  })

  it('still refuses (and never records) when the player keeps another scene active', async () => {
    const rec = startingRecorder()
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
    const starting = Promise.allSettled([rec.start('valorant', { ...config, savePath: mock.root })])
    await vi.advanceTimersByTimeAsync(5000)
    const [result] = await starting
    expect(result.status).toBe('rejected')
    expect(String((result as PromiseRejectedResult).reason)).toMatch(/registered UpForge gameplay scene/)
    expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
  })
})

/** Fake OBS with per-profile output settings, like basic.ini on disk. */
function fakePlayerObs(options: { streaming?: boolean; replayBuffer?: boolean; virtualCam?: boolean; upforgeProfileExists?: boolean } = {}) {
  type ProfileState = { video: Record<string, number>; recordDirectory: string; params: Record<string, string> }
  const playerVideo = { baseWidth: 2560, baseHeight: 1440, outputWidth: 1920, outputHeight: 1080, fpsNumerator: 60, fpsDenominator: 1 }
  const profiles: Record<string, ProfileState> = {
    Streaming: { video: { ...playerVideo }, recordDirectory: '/player/videos', params: { 'Output/Mode': 'Advanced' } },
  }
  if (options.upforgeProfileExists !== false) {
    profiles.UpForge = { video: { ...playerVideo }, recordDirectory: '/upforge', params: { 'Output/Mode': 'Simple' } }
  }
  const state = { profile: 'Streaming', scene: 'Just Chatting', recording: false, streaming: options.streaming === true, bytes: 0 }
  mock.call.mockImplementation(async (method: string, args: Record<string, unknown> = {}) => {
    const current = profiles[state.profile]
    switch (method) {
      case 'GetProfileList': return { currentProfileName: state.profile, profiles: Object.keys(profiles) }
      case 'SetCurrentProfile': state.profile = String(args.profileName); return {}
      case 'CreateProfile':
        profiles[String(args.profileName)] = { video: { ...playerVideo }, recordDirectory: '/default', params: {} }
        state.profile = String(args.profileName)
        return {}
      case 'GetProfileParameter': return { parameterValue: current.params[`${args.parameterCategory}/${args.parameterName}`] ?? null }
      case 'SetProfileParameter': current.params[`${args.parameterCategory}/${args.parameterName}`] = String(args.parameterValue); return {}
      case 'GetVideoSettings': return { ...current.video }
      case 'SetVideoSettings': current.video = { ...(args as Record<string, number>) }; return {}
      case 'SetRecordDirectory': current.recordDirectory = String(args.recordDirectory); return {}
      case 'GetCurrentProgramScene': return { currentProgramSceneName: state.scene }
      case 'SetCurrentProgramScene': state.scene = String(args.sceneName); return {}
      case 'GetStreamStatus': return { outputActive: state.streaming }
      case 'GetReplayBufferStatus': return { outputActive: options.replayBuffer === true }
      case 'GetVirtualCamStatus': return { outputActive: options.virtualCam === true }
      case 'StartRecord': state.recording = true; return {}
      case 'StopRecord': state.recording = false; return { outputPath: '/upforge/match.mp4' }
      default: return { outputActive: state.recording, outputBytes: state.bytes += 100, outputPath: '/upforge/match.mp4' }
    }
  })
  vi.mocked(retargetUpForgeCapture).mockImplementation(async (obs, _game, opts) => {
    if (opts?.switchScene !== false) await obs.call('SetCurrentProgramScene', { sceneName: 'UpForge' })
    return { captureWindow: 'VALORANT' }
  })
  return { profiles, state, playerVideo }
}

async function playMatch(rec: OBSRecorder, savePath: string) {
  vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
  vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
  const started = Promise.allSettled([rec.start('valorant', {
    quality: '720p', bitrate: 5, fps: 30, audioEnabled: true, savePath, captureMonitor: 'auto', manageObsVideo: true,
  })])
  await vi.advanceTimersByTimeAsync(1000)
  expect(await started).toEqual([{ status: 'fulfilled', value: undefined }])
  const stopped = rec.stop()
  await vi.advanceTimersByTimeAsync(5000)
  return stopped
}

describe('player OBS profile and scene are left as found', () => {
  function idleRecorder() {
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null, _outputPath: null })
    return rec
  }

  it('records in the UpForge profile and restores the player profile and scene after the match', async () => {
    const obs = fakePlayerObs()
    const rec = idleRecorder()
    expect(await playMatch(rec, mock.root)).toBe('/upforge/match.mp4')
    expect(obs.state.profile).toBe('Streaming')
    expect(obs.state.scene).toBe('Just Chatting')
    expect(obs.profiles.Streaming.video).toEqual(obs.playerVideo)
    expect(obs.profiles.Streaming.recordDirectory).toBe('/player/videos')
    expect(obs.profiles.Streaming.params).toEqual({ 'Output/Mode': 'Advanced' })
    // UpForge's own profile received the match settings.
    expect(obs.profiles.UpForge.video).toMatchObject({ baseWidth: 1280, baseHeight: 720, fpsNumerator: 30 })
    expect(obs.profiles.UpForge.recordDirectory).toBe(mock.root)
    expect(obs.profiles.UpForge.params['Output/Mode']).toBe('Simple')
  })

  it('creates the UpForge profile when OBS does not have one yet', async () => {
    const obs = fakePlayerObs({ upforgeProfileExists: false })
    const rec = idleRecorder()
    await playMatch(rec, mock.root)
    expect(mock.call).toHaveBeenCalledWith('CreateProfile', { profileName: 'UpForge' })
    expect(obs.state.profile).toBe('Streaming')
    expect(obs.profiles.Streaming.video).toEqual(obs.playerVideo)
    expect(obs.profiles.Streaming.recordDirectory).toBe('/player/videos')
  })

  it('changes nothing in OBS while the player is streaming', async () => {
    const obs = fakePlayerObs({ streaming: true })
    obs.state.scene = 'UpForge'
    const rec = idleRecorder()
    await playMatch(rec, mock.root)
    for (const method of ['SetCurrentProfile', 'CreateProfile', 'SetVideoSettings', 'SetRecordDirectory', 'SetProfileParameter', 'SetCurrentProgramScene']) {
      expect(mock.call).not.toHaveBeenCalledWith(method, expect.anything())
    }
    expect(obs.state.profile).toBe('Streaming')
    expect(obs.profiles.Streaming.video).toEqual(obs.playerVideo)
    expect(rec.getStartupWarning() ?? '').toMatch(/your own OBS settings/)
  })

  it('does not touch the player profile when settings change between matches', async () => {
    fakePlayerObs()
    const rec = idleRecorder()
    expect(await rec.applyRecordingSettings({
      quality: '1080p', bitrate: 8, fps: 60, audioEnabled: true, savePath: mock.root, captureMonitor: 'auto', manageObsVideo: true,
    })).toBeNull()
    expect(mock.call).not.toHaveBeenCalledWith('SetVideoSettings', expect.anything())
    expect(mock.call).not.toHaveBeenCalledWith('SetRecordDirectory', expect.anything())
    expect(mock.call).not.toHaveBeenCalledWith('SetProfileParameter', expect.anything())
  })
})

describe('recording sound: unchanged unless the player opts in to game sound only', () => {
  const realPlatform = process.platform
  afterEach(() => { Object.defineProperty(process, 'platform', { value: realPlatform }) })

  function withAudioInputs() {
    const obs = fakePlayerObs()
    const tracks: Record<string, Record<string, boolean>> = {
      'Desktop Audio': { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true },
      'Mic/Aux': { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true },
      'UpForge Capture': { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true },
    }
    const captureSettings: Record<string, unknown> = {}
    const base = mock.call.getMockImplementation()!
    let tracksWhenRecording: Record<string, Record<string, boolean>> | null = null
    mock.call.mockImplementation(async (method: string, args: Record<string, unknown> = {}) => {
      switch (method) {
        case 'GetInputList': return { inputs: Object.keys(tracks).map(inputName => ({ inputName })) }
        case 'GetInputAudioTracks': return { inputAudioTracks: { ...tracks[String(args.inputName)] } }
        case 'SetInputAudioTracks':
          Object.assign(tracks[String(args.inputName)]!, args.inputAudioTracks)
          return {}
        case 'SetInputSettings': Object.assign(captureSettings, args.inputSettings); return {}
        case 'StartRecord': tracksWhenRecording = structuredClone(tracks); return base(method, args)
        default: return base(method, args)
      }
    })
    return { obs, tracks, captureSettings, recordingTracks: () => tracksWhenRecording }
  }

  function idle() {
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null, _outputPath: null, _obsStudioVersion: '30.2.3' })
    return rec
  }

  it('default (not opted in): sends no audio requests, so OBS sound is exactly as before', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const env = withAudioInputs()
    await playMatch(idle(), mock.root)
    expect(mock.call).not.toHaveBeenCalledWith('SetInputAudioTracks', expect.anything())
    expect(mock.call).not.toHaveBeenCalledWith('SetInputSettings', expect.objectContaining({ inputSettings: expect.objectContaining({ capture_audio: expect.anything() }) }))
    expect(mock.call).not.toHaveBeenCalledWith('SetProfileParameter', expect.objectContaining({ parameterName: 'RecTracks' }))
    expect(env.obs.profiles.UpForge.params['SimpleOutput/RecTracks']).toBeUndefined()
    expect(env.tracks['Mic/Aux']![6]).toBe(true)
  })

  it('opted out after opting in: puts UpForge\'s profile back on the normal mix, player sources untouched', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const env = withAudioInputs()
    env.obs.profiles.UpForge.params['SimpleOutput/RecTracks'] = '32'
    await playMatch(idle(), mock.root)
    expect(env.obs.profiles.UpForge.params['SimpleOutput/RecTracks']).toBe('1')
    expect(env.captureSettings).toEqual({ capture_audio: false })
    expect(mock.call).not.toHaveBeenCalledWith('SetInputAudioTracks', expect.objectContaining({ inputName: 'Mic/Aux' }))
    expect(mock.call).not.toHaveBeenCalledWith('SetInputAudioTracks', expect.objectContaining({ inputName: 'Desktop Audio' }))
  })

  it('opted in on Windows: records track 6 with only the game capture on it, then puts the player sources back', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const env = withAudioInputs()
    const rec = idle()
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    const started = Promise.allSettled([rec.start('valorant', {
      quality: '720p', bitrate: 5, fps: 30, audioEnabled: true, gameSoundOnly: true, savePath: mock.root, captureMonitor: 'auto', manageObsVideo: true,
    })])
    await vi.advanceTimersByTimeAsync(1000)
    expect((await started)[0]!.status).toBe('fulfilled')
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(5000)
    await stopped
    // During the match: mic and desktop audio off track 6, game capture alone on it.
    expect(env.recordingTracks()!['Mic/Aux']).toMatchObject({ 1: true, 6: false })
    expect(env.recordingTracks()!['Desktop Audio']).toMatchObject({ 1: true, 6: false })
    expect(env.recordingTracks()!['UpForge Capture']).toEqual({ 1: false, 2: false, 3: false, 4: false, 5: false, 6: true })
    expect(env.captureSettings).toEqual({ capture_audio: true })
    expect(env.obs.profiles.UpForge.params['SimpleOutput/RecTracks']).toBe('32')
    // The player's own profile is untouched and their sources are restored.
    expect(env.obs.profiles.Streaming.params).toEqual({ 'Output/Mode': 'Advanced' })
    expect(env.tracks['Mic/Aux']![6]).toBe(true)
    expect(env.tracks['Desktop Audio']![6]).toBe(true)
    expect(fs.existsSync(path.join(mock.root, 'obs-audio-restore.json'))).toBe(false)
  })

  it('a failed audio step never blocks the recording', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const env = withAudioInputs()
    env.obs.profiles.UpForge.params['SimpleOutput/RecTracks'] = '32' // forces the undo path
    const base = mock.call.getMockImplementation()!
    mock.call.mockImplementation(async (method: string, args?: Record<string, unknown>) => {
      if (method === 'GetInputList') throw new Error('OBS busy')
      return base(method, args)
    })
    await playMatch(idle(), mock.root)
    expect(mock.call).toHaveBeenCalledWith('StartRecord')
  })
})

// A match start used to fail with "Switch OBS to the registered UpForge gameplay scene" after
// UpForge had readied capture itself: it skipped its own scene switch whenever any OBS output
// was live (a player's replay buffer included) and read the program scene once, right after a
// switch that OBS applies a moment later.
describe('match start selects the UpForge gameplay scene itself', () => {
  const matchConfig = { quality: '720p', bitrate: 5, fps: 30, audioEnabled: true, savePath: '', captureMonitor: 'auto', manageObsVideo: true } as const
  function idleRecorder(settings: { obsPreserveActiveScene?: boolean; obsStreamerMode?: boolean } = {}) {
    const rec = new OBSRecorder(() => ({ host: 'localhost', port: 4455, password: '', replayBufferSeconds: 30, obsPreserveActiveScene: settings.obsPreserveActiveScene ?? false, obsStreamerMode: settings.obsStreamerMode }))
    Object.assign(rec, { _connected: true, _matchOwnedRecording: false, _recording: false, _startedAt: null, _outputPath: null })
    rec.onStatusChange = vi.fn()
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    return rec
  }
  async function startMatch(rec: OBSRecorder) {
    const started = Promise.allSettled([rec.start('valorant', { ...matchConfig, savePath: mock.root })])
    await vi.advanceTimersByTimeAsync(5000)
    return (await started)[0]
  }

  it('switches past a running player replay buffer, records, then puts the player scene back', async () => {
    const obs = fakePlayerObs({ replayBuffer: true })
    const rec = idleRecorder()
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockImplementation(async () => obs.state.scene === 'UpForge')
    expect(await startMatch(rec)).toEqual({ status: 'fulfilled', value: undefined })
    expect(mock.call).toHaveBeenCalledWith('SetCurrentProgramScene', { sceneName: 'UpForge' })
    expect(mock.call).toHaveBeenCalledWith('StartRecord')
    // The profile cannot change while the replay buffer runs: the player's settings are used.
    expect(obs.state.profile).toBe('Streaming')
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(5000)
    await stopped
    expect(obs.state.scene).toBe('Just Chatting')
  })

  it('waits for a scene switch that OBS applies a moment after accepting it', async () => {
    fakePlayerObs()
    const rec = idleRecorder()
    // Initial check, then the first re-read after recovery still show the old scene.
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay')
      .mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(false)
      .mockResolvedValue(true)
    expect(await startMatch(rec)).toEqual({ status: 'fulfilled', value: undefined })
    expect(mock.call).toHaveBeenCalledWith('StartRecord')
  })

  it('never switches a live stream, and says that is why', async () => {
    fakePlayerObs({ streaming: true })
    const rec = idleRecorder()
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
    const result = await startMatch(rec)
    expect(result.status).toBe('rejected')
    expect(String((result as PromiseRejectedResult).reason)).toMatch(/registered UpForge gameplay scene.*while OBS is live \(streaming\)/)
    expect(mock.call).not.toHaveBeenCalledWith('SetCurrentProgramScene', expect.anything())
    expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
    expect(rec.getRecordingDiagnostics()).toMatchObject({ scene_switch_skipped: 'streaming' })
  })

  describe('streamer mode (off by default)', () => {
    const touchesStream = ['StopStream', 'StartStream', 'ToggleStream', 'StopVirtualCam', 'StartVirtualCam', 'ToggleVirtualCam']
    function expectLiveOutputsUntouched() {
      for (const method of [...touchesStream, 'SetCurrentProgramScene', 'SetCurrentProfile', 'CreateProfile', 'SetVideoSettings', 'SetRecordDirectory', 'SetProfileParameter']) {
        expect(mock.call).not.toHaveBeenCalledWith(method, expect.anything())
        expect(mock.call).not.toHaveBeenCalledWith(method)
      }
    }

    it('records the live stream scene with the player settings, then only stops the recording', async () => {
      const obs = fakePlayerObs({ streaming: true })
      const rec = idleRecorder({ obsStreamerMode: true })
      vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
      expect(await startMatch(rec)).toEqual({ status: 'fulfilled', value: undefined })
      expect(mock.call).toHaveBeenCalledWith('StartRecord')
      expect(rec.isActivelyRecording()).toBe(true)
      expect(rec.getStartupWarning()).toMatch(/live in OBS.*your own OBS settings/)
      expect(rec.getRecordingDiagnostics()).toMatchObject({ streamer_mode: true, scene_switch_skipped: 'streaming' })
      const stopped = rec.stop()
      await vi.advanceTimersByTimeAsync(5000)
      expect(await stopped).toBe('/upforge/match.mp4')
      expect(mock.call).toHaveBeenCalledWith('StopRecord')
      expectLiveOutputsUntouched()
      expect(obs.state.streaming).toBe(true)
      expect(obs.state.scene).toBe('Just Chatting')
      expect(obs.state.profile).toBe('Streaming')
      expect(obs.profiles.Streaming.video).toEqual(obs.playerVideo)
    })

    it('also covers the virtual camera', async () => {
      fakePlayerObs({ virtualCam: true })
      const rec = idleRecorder({ obsStreamerMode: true })
      vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
      expect(await startMatch(rec)).toEqual({ status: 'fulfilled', value: undefined })
      expect(mock.call).toHaveBeenCalledWith('StartRecord')
      expect(rec.getRecordingDiagnostics()).toMatchObject({ streamer_mode: true })
      expectLiveOutputsUntouched()
    })

    it('does not record a non-UpForge scene when nothing is live (keep-scene setting still refuses)', async () => {
      fakePlayerObs()
      const rec = idleRecorder({ obsStreamerMode: true, obsPreserveActiveScene: true })
      vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
      const result = await startMatch(rec)
      expect(String((result as PromiseRejectedResult).reason)).toMatch(/Keep my active OBS scene/)
      expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
    })

    it('stays off unless the player turns it on', async () => {
      fakePlayerObs({ streaming: true })
      const rec = idleRecorder()
      vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
      expect((await startMatch(rec)).status).toBe('rejected')
      expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
    })

    it('keeps a streamer-mode recording after an OBS reconnect even though the scene is not UpForge', async () => {
      fakePlayerObs({ streaming: true })
      const rec = idleRecorder({ obsStreamerMode: true })
      vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
      expect(await startMatch(rec)).toEqual({ status: 'fulfilled', value: undefined })
      Object.assign(rec, { _disconnectedDuringRecording: true })
      const reclaiming = rec.reclaimActiveRecording()
      await vi.advanceTimersByTimeAsync(5000)
      expect(await reclaiming).toBe(true)
    })
  })

  it('names the keep-scene setting when the player turned switching off', async () => {
    fakePlayerObs()
    const rec = idleRecorder({ obsPreserveActiveScene: true })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
    const result = await startMatch(rec)
    expect(String((result as PromiseRejectedResult).reason)).toMatch(/Keep my active OBS scene/)
    expect(mock.call).not.toHaveBeenCalledWith('SetCurrentProgramScene', expect.anything())
    expect(rec.getRecordingDiagnostics()).toMatchObject({ scene_switch_skipped: 'keep_scene_setting' })
  })

  it('records what OBS answered when it refuses the switch', async () => {
    const obs = fakePlayerObs()
    const rec = idleRecorder()
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
    // The real retarget swallows a refused switch; only the recovery attempt sees OBS's answer.
    vi.mocked(retargetUpForgeCapture).mockResolvedValue({ captureWindow: 'VALORANT' })
    const base = mock.call.getMockImplementation()!
    mock.call.mockImplementation(async (method: string, args?: Record<string, unknown>) => {
      if (method === 'SetCurrentProgramScene') throw Object.assign(new Error('No source was found by the name of `UpForge`.'), { code: 600 })
      return base(method, args)
    })
    const result = await startMatch(rec)
    expect(String((result as PromiseRejectedResult).reason)).toMatch(/OBS did not switch to it/)
    expect(rec.getRecordingDiagnostics()).toMatchObject({ program_scene_named_upforge: false })
    expect(String(rec.getRecordingDiagnostics().scene_switch_error)).toMatch(/No source was found/)
    expect(obs.state.scene).toBe('Just Chatting')
  })
})

describe('recovered recording clock', () => {
  it('saves a pre-existing 50-minute OBS file separately before a new League match', async () => {
    let active = true
    let bytes = 1000
    mock.call.mockImplementation(async (method) => {
      if (method === 'StopRecord') { active = false; return { outputPath: '/tmp/pregame.mp4' } }
      return { outputActive: active, outputPaused: false, outputBytes: bytes += 100,
        outputDuration: 50 * 60_000, outputPath: '/tmp/pregame.mp4' }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    const pending = rec.prepareMatchCapture(async () => true, { matchStartedAt: Date.now() - 3000 })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await pending).toBe('idle')
    expect(mock.call).toHaveBeenCalledWith('StopRecord')
    expect(rec.getRecordingStartedAt()).toBeNull()
    expect(rec.isActivelyRecording()).toBe(false)
    expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
  })

  it('keeps an existing recording that began during the same League match', async () => {
    let bytes = 1000
    mock.call.mockImplementation(async () => ({ outputActive: true, outputPaused: false,
      outputBytes: bytes += 100, outputDuration: 60_000 }))
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    const pending = rec.prepareMatchCapture(async () => true, { matchStartedAt: Date.now() - 120_000 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(await pending).toBe('reclaimed')
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
  })

  it('does not stop an unrelated OBS scene when preparing a League match', async () => {
    mock.call.mockResolvedValue({ outputActive: true, outputDuration: 50 * 60_000 })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
    expect(await rec.prepareMatchCapture(async () => true, { matchStartedAt: Date.now() })).toBe('blocked')
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
  })

  it('blocks a fresh match recording when the pre-match file cannot be finalized', async () => {
    let active = true
    let bytes = 1000
    mock.fileSize = 0
    mock.call.mockImplementation(async (method) => {
      if (method === 'StopRecord') { active = false; return { outputPath: '/tmp/pregame.mp4' } }
      return { outputActive: active, outputPaused: false, outputBytes: bytes += 100,
        outputDuration: 50 * 60_000, outputPath: '/tmp/pregame.mp4' }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    const pending = rec.prepareMatchCapture(async () => true, { matchStartedAt: Date.now() })
    await vi.advanceTimersByTimeAsync(50_000)
    expect(await pending).toBe('blocked')
    expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
    expect(rec.hasRecordingFailure()).toBe(true)
  })
  it('keeps a known recording origin across a reconnect', async () => {
    const start = Date.now() - 600_000
    let bytes = 1000
    mock.call.mockImplementation(async () => ({ outputActive: true, outputBytes: bytes += 100 }))
    const rec = recorder()
    Object.assign(rec, { _startedAt: start, _disconnectedDuringRecording: true })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    const reclaim = rec.reclaimActiveRecording()
    await vi.advanceTimersByTimeAsync(1000)
    expect(await reclaim).toBe(true)
    expect(rec.getRecordingStartedAt()).toBe(start)
  })

  it('preserves the elapsed video when taking over an existing recording', async () => {
    const now = Date.now()
    const elapsedMs = 46 * 60_000
    let bytes = 1000
    mock.call.mockImplementation(async () => ({ outputActive: true, outputPaused: false, outputBytes: bytes += 100, outputDuration: elapsedMs + Date.now() - now }))
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    const reclaim = rec.reclaimActiveRecording()
    await vi.advanceTimersByTimeAsync(1000)
    expect(await reclaim).toBe(true)
    expect(rec.getRecordingStartedAt()).toBe(now - elapsedMs)
    expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
  })

  it.each([undefined, NaN, -1])('refuses an unknown clock instead of inventing a start time (%s)', async (duration) => {
    let bytes = 100
    mock.call.mockImplementation(async () => ({ outputActive: true, outputBytes: bytes += 100, outputDuration: duration }))
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    const reclaim = rec.reclaimActiveRecording()
    await vi.advanceTimersByTimeAsync(16_000)
    expect(await reclaim).toBe(false)
    expect(rec.getRecordingStartedAt()).toBeNull()
  })
})

// The player starts recording again in OBS during the same match (after OBS ended the output,
// or after the low-disk stop). The earlier file stays part of the match instead of being dropped.
describe('match recorded in more than one part', () => {
  /** OBS records a new file on the gameplay scene; StopRecord ends it. */
  function restartedObs(outputPath: string) {
    let active = true
    let bytes = 100
    mock.call.mockImplementation(async (method: string) => {
      if (method === 'StopRecord') { active = false; return { outputPath } }
      return { outputActive: active, outputPaused: false, outputDuration: 1000, outputPath, outputBytes: active ? bytes += 100 : bytes }
    })
  }
  async function reclaim(rec: OBSRecorder) {
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    // Past the post-stop reclaim cooldown (45 s).
    await vi.advanceTimersByTimeAsync(46_000)
    const reclaimed = rec.reclaimActiveRecording()
    await vi.advanceTimersByTimeAsync(2000)
    expect(await reclaimed).toBe(true)
  }
  async function endMatch(rec: OBSRecorder) {
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(10_000)
    return stopped
  }

  it('uploads the long part OBS ended, not a short restart, and times the match from it', async () => {
    const firstStart = Date.now() - 40 * 60_000
    mock.sizes = { '/tmp/match.mp4': 11_000_000_000, '/tmp/restart.mp4': 5_000_000 }
    mock.call.mockResolvedValue({ outputActive: false, outputBytes: 11_000_000_000 })
    const rec = recorder()
    Object.assign(rec, { _startedAt: firstStart })
    ;(rec as unknown as { _startProgressWatch(): void })._startProgressWatch()
    await vi.advanceTimersByTimeAsync(12_000)
    expect(rec.isRecording()).toBe(false)
    restartedObs('/tmp/restart.mp4')
    await reclaim(rec)
    expect(await endMatch(rec)).toBe('/tmp/match.mp4')
    expect(rec.takeChosenMatchPartStartedAt()).toBe(firstStart)
    expect(rec.takeChosenMatchPartStartedAt()).toBeNull()
    expect(rec.hasRecordingFailure()).toBe(false)
  })

  it('uploads the restarted part when it holds more of the match', async () => {
    mock.sizes = { '/tmp/match.mp4': 5_000_000, '/tmp/restart.mp4': 9_000_000_000 }
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    expect(await rec.releaseStaleMatchOwnership()).toBe(true)
    restartedObs('/tmp/restart.mp4')
    await reclaim(rec)
    expect(await endMatch(rec)).toBe('/tmp/restart.mp4')
    expect(rec.takeChosenMatchPartStartedAt()).toBeNull()
  })

  it('keeps the part saved by the low-disk stop when recording restarts', async () => {
    const firstStart = Date.now() - 20 * 60_000
    mock.sizes = { '/tmp/match.mp4': 3_000_000_000, '/tmp/restart.mp4': 1_000_000 }
    let active = true
    mock.call.mockImplementation(async (method: string) => {
      if (method === 'StopRecord') { active = false; return { outputPath: '/tmp/match.mp4' } }
      return { outputActive: active, outputBytes: Date.now() }
    })
    vi.mocked(getFreeDiskSpaceIfKnown).mockResolvedValue(10)
    const rec = recorder()
    Object.assign(rec, { _startedAt: firstStart, _recordingSaveDir: mock.root })
    try {
      ;(rec as unknown as { _startProgressWatch(): void })._startProgressWatch()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(rec.isRecording()).toBe(false)
    } finally {
      vi.mocked(getFreeDiskSpaceIfKnown).mockResolvedValue(Infinity)
    }
    restartedObs('/tmp/restart.mp4')
    await reclaim(rec)
    expect(await endMatch(rec)).toBe('/tmp/match.mp4')
    expect(rec.takeChosenMatchPartStartedAt()).toBe(firstStart)
  })

  it('starts a new match with no parts left over', async () => {
    mock.sizes = { '/tmp/match.mp4': 11_000_000_000, '/tmp/restart.mp4': 5_000_000 }
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    expect(await rec.releaseStaleMatchOwnership()).toBe(true)
    restartedObs('/tmp/restart.mp4')
    await reclaim(rec)
    expect((rec as unknown as { _earlierMatchParts: unknown[] })._earlierMatchParts).toHaveLength(1)
    // A new match start clears the parts of the previous one.
    void rec.start('valorant').catch(() => {})
    expect((rec as unknown as { _earlierMatchParts: unknown[] })._earlierMatchParts).toEqual([])
  })
})

describe('OBS recording completion', () => {
  it('finalizes the owned match file after reconnect confirms idle and releases ownership', async () => {
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    Object.assign(rec, { _disconnectedDuringRecording: true })
    expect(await rec.releaseStaleMatchOwnership()).toBe(true)
    expect(rec.isRecording()).toBe(false)
    const stopped = rec.stop()
    expect(rec.stop()).toBe(stopped)
    await vi.advanceTimersByTimeAsync(2000)
    expect(await stopped).toBe('/tmp/match.mp4')
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(mock.call).not.toHaveBeenCalledWith('StopReplayBuffer')
    expect(rec.hasRecordingFailure()).toBe(false)
  })

  it('keeps the released match path separate from a later user-owned recording', async () => {
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    expect(await rec.releaseStaleMatchOwnership()).toBe(true)
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
    mock.call.mockResolvedValue({ outputActive: true })
    const changed = mock.on.mock.calls.find(([event]) => event === 'RecordStateChanged')![1]
    changed({ outputActive: true, outputPath: '/tmp/user-recording.mp4' })
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(2000)
    expect(await stopped).toBe('/tmp/match.mp4')
    expect(rec.getLastRecordingPath()).toBe('/tmp/user-recording.mp4')
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
  })

  it('keeps the post-stop cooldown after finalizing a released match file', async () => {
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    expect(await rec.releaseStaleMatchOwnership()).toBe(true)
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(2000)
    expect(await stopped).toBe('/tmp/match.mp4')
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    let bytes = 100
    mock.call.mockImplementation(async () => ({ outputActive: true, outputDuration: 1000, outputBytes: bytes += 100 }))
    const reclaimed = rec.reclaimActiveRecording()
    await vi.advanceTimersByTimeAsync(1000)
    expect(await reclaimed).toBe(false)
    expect(rec.isRecording()).toBe(false)
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
  })

  it('never returns an arbitrary unowned path when OBS is idle', async () => {
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null, _outputPath: '/tmp/user-recording.mp4' })
    expect(await rec.stop()).toBeNull()
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
  })

  it('does not associate the previous released match file with a cancelled new start', async () => {
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    expect(await rec.releaseStaleMatchOwnership()).toBe(true)
    await expect(rec.start('overstep', undefined, { isCancelled: () => true })).rejects.toThrow('cancelled')
    expect(await rec.stop()).toBeNull()
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
  })

  it('retains a released owned file that is still finalizing', async () => {
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    expect(await rec.releaseStaleMatchOwnership()).toBe(true)
    mock.fileSize = 0
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(46_000)
    expect(await stopped).toBe('/tmp/match.mp4')
    expect(rec.getFinalizingRecordingPath()).toBe('/tmp/match.mp4')
    expect(rec.hasRecordingFailure()).toBe(false)
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
  })

  it('normal stop leaves a user-started OBS recording unowned and running', async () => {
    mock.call.mockResolvedValue({ outputActive: true, outputBytes: 100 })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(150_000)
    expect(await stopped).toBeNull()
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(rec.hasRecordingFailure()).toBe(false)
  })
  it('does not release ownership when the status query fails', async () => {
    mock.call.mockRejectedValue(new Error('connection lost'))
    const rec = recorder()
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(await stopped).toBeNull()
    expect(rec.isRecording()).toBe(true)
    expect(await rec.releaseStaleMatchOwnership()).toBe(false)
  })

  it('allows detection to resume after a failed recording is confirmed idle', async () => {
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    Object.assign(rec, { _recordingFailure: 'Restart OBS' })
    expect(await rec.releaseStaleMatchOwnership()).toBe(true)
    expect(rec.isRecording()).toBe(false)
    // Only a fresh start may clear the failure; the old output cannot be reclaimed.
    expect(await rec.reclaimActiveRecording()).toBe(false)
  })

  it('forceStop uses the verified path instead of clearing ownership immediately', async () => {
    mock.call.mockResolvedValue({ outputActive: true, outputBytes: 0 })
    const rec = recorder()
    rec.forceStop()
    expect(rec.isRecording()).toBe(true)
    await vi.advanceTimersByTimeAsync(16_000)
    expect(rec.hasRecordingFailure()).toBe(true)
    expect(rec.isRecording()).toBe(true)
  })

  it('forceStop (quit/update) leaves the user\'s own OBS recording running', async () => {
    mock.call.mockResolvedValue({ outputActive: true, outputBytes: 100 })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    rec.forceStop()
    await vi.advanceTimersByTimeAsync(16_000)
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(mock.call).not.toHaveBeenCalledWith('StopReplayBuffer')
  })

  it('does not confuse a clips-only session with a full recording', async () => {
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    Object.assign(rec, { _clipsOnlySession: true, _replayBufferActive: true })
    expect(await rec.stop()).toBeNull()
    expect(mock.call).toHaveBeenCalledWith('StopReplayBuffer')
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(rec.hasRecordingFailure()).toBe(false)
  })
  it('does not release ownership or reuse a recording when StopRecord succeeds but OBS stays active', async () => {
    mock.call.mockImplementation(async (method) => method === 'StopRecord' ? { outputPath: '/tmp/match.mp4' } : { outputActive: true, outputBytes: 0 })
    const rec = recorder()
    const stopped = rec.stop()
    expect(rec.stop()).toBe(stopped)
    await vi.advanceTimersByTimeAsync(16_000)
    // Not confirmed idle — still owned while the stop is retried with backoff.
    expect(rec.isRecording()).toBe(true)
    await vi.advanceTimersByTimeAsync(130_000)
    expect(await stopped).toBeNull()
    expect(rec.isRecording()).toBe(true)
    expect(rec.hasRecordingFailure()).toBe(true)
    expect(rec.onStatusChange).not.toHaveBeenCalledWith(false)
    expect(rec.onStatusChange).toHaveBeenCalledWith(false, expect.stringContaining('did not stop'), 'stop')
    await vi.advanceTimersByTimeAsync(90_000)
    expect(await rec.reclaimActiveRecording()).toBe(false)
    // The next start tries one more verified stop before refusing the match.
    const restart = expect(rec.start('valorant')).rejects.toThrow('did not stop')
    await vi.advanceTimersByTimeAsync(30_000)
    await restart
    expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
  })

  it('waits for inactive status and a finalized file before reporting success', async () => {
    let active = true
    mock.call.mockImplementation(async (method) => {
      if (method === 'StopRecord') { setTimeout(() => { active = false }, 2000); return { outputPath: '/tmp/match.mp4' } }
      return { outputActive: active, outputBytes: 100 }
    })
    const rec = recorder()
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(1000)
    expect(rec.isRecording()).toBe(true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await stopped).toBe('/tmp/match.mp4')
    expect(rec.isRecording()).toBe(false)
    expect(rec.hasRecordingFailure()).toBe(false)
  })

  it('releases capture and retains a slow owned output for durable background finalization', async () => {
    mock.fileSize = 0
    mock.call.mockResolvedValue({ outputActive: false, outputBytes: 0 })
    const rec = recorder()
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(46_000)
    expect(await stopped).toBe('/tmp/match.mp4')
    expect(rec.getFinalizingRecordingPath()).toBe('/tmp/match.mp4')
    expect(rec.isRecording()).toBe(false)
    expect(rec.hasRecordingFailure()).toBe(false)
    expect(rec.onStatusChange).toHaveBeenCalledWith(false, undefined, 'stop')
  })

  it('retries a hung stop request with backoff and releases ownership once OBS confirms idle', async () => {
    let active = true
    let stopCalls = 0
    mock.call.mockImplementation((method) => {
      if (method === 'StopRecord') {
        stopCalls++
        if (stopCalls === 1) return new Promise(() => {})
        active = false
        return Promise.resolve({ outputPath: '/tmp/match.mp4' })
      }
      return Promise.resolve({ outputActive: active, outputBytes: 100 })
    })
    const rec = recorder()
    const gaveUp = vi.fn()
    rec.onStopGaveUp = gaveUp
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(6000)
    // First attempt timed out: still owned, no failure surfaced yet, retry pending.
    expect(rec.isRecording()).toBe(true)
    expect(rec.hasRecordingFailure()).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await stopped).toBe('/tmp/match.mp4')
    expect(stopCalls).toBe(2)
    expect(rec.isRecording()).toBe(false)
    expect(rec.hasRecordingFailure()).toBe(false)
    expect(gaveUp).not.toHaveBeenCalled()
  })

  it('bounds a permanently hung stop request, keeps ownership and reports the give-up', async () => {
    mock.call.mockImplementation((method) => method === 'StopRecord' ? new Promise(() => {}) : Promise.resolve({ outputActive: true }))
    const rec = recorder()
    const gaveUp = vi.fn()
    rec.onStopGaveUp = gaveUp
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(6000)
    expect(gaveUp).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(await stopped).toBeNull()
    expect(mock.call.mock.calls.filter(([m]) => m === 'StopRecord')).toHaveLength(4)
    expect(rec.isRecording()).toBe(true)
    expect(rec.getLastError()).toMatch(/timed out/)
    expect(gaveUp).toHaveBeenCalledOnce()
  })
})

describe('mid-match progress watchdog', () => {
  function watch(rec: OBSRecorder) {
    (rec as unknown as { _startProgressWatch(): void })._startProgressWatch()
  }

  function recordStateHandler(): (event: { outputActive: boolean; outputState: string; outputPath?: string }) => void {
    const calls = mock.on.mock.calls.filter((args: unknown[]) => args[0] === 'RecordStateChanged')
    return calls[calls.length - 1]![1] as never
  }

  // OBS can end the match output by itself (stop button, encoder or write error). The file it
  // closed is complete, so it is kept for the match end instead of the match being lost.
  it('keeps the file when OBS ends the recording itself, and records why', async () => {
    mock.fileSize = 11_102_284_646
    mock.call.mockResolvedValue({ outputActive: false, outputBytes: 11_102_284_646 })
    const rec = recorder()
    rec.resetRecordingDiagnostics('deadlock')
    const ended = vi.fn()
    rec.onObsEndedRecording = ended
    watch(rec)
    const onRecordState = recordStateHandler()
    onRecordState({ outputActive: true, outputState: 'OBS_WEBSOCKET_OUTPUT_STOPPING' })
    onRecordState({ outputActive: false, outputState: 'OBS_WEBSOCKET_OUTPUT_STOPPED', outputPath: '/tmp/match.mp4' })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(rec.hasRecordingFailure()).toBe(false)
    expect(rec.isRecording()).toBe(false)
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(ended).toHaveBeenCalledWith({ outputPath: '/tmp/match.mp4', stopRequestedInObs: true })
    expect(rec.getRecordingDiagnostics()).toMatchObject({
      output_stall_kind: 'output_inactive',
      obs_record_state: 'OBS_WEBSOCKET_OUTPUT_STOPPED',
      obs_stop_requested_in_obs: true,
      obs_ended_file_kept: true,
      partial_file_bytes: 11_102_284_646,
    })
    expect(JSON.stringify(rec.getRecordingDiagnostics())).not.toContain('/tmp/')
    // No "stopped producing recording data" error: the stop is reported as a plain stop.
    expect(rec.onStatusChange).not.toHaveBeenCalledWith(false, expect.stringContaining('stopped producing'), expect.anything())
    // The match end receives the kept file.
    const stopped = rec.stop()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await stopped).toBe('/tmp/match.mp4')
    expect(rec.hasRecordingFailure()).toBe(false)
  })

  it('says OBS ended the output without a stop request when it never reported STOPPING', async () => {
    mock.call.mockResolvedValue({ outputActive: false, outputBytes: 1000 })
    const rec = recorder()
    rec.resetRecordingDiagnostics('valorant')
    const ended = vi.fn()
    rec.onObsEndedRecording = ended
    watch(rec)
    recordStateHandler()({ outputActive: false, outputState: 'OBS_WEBSOCKET_OUTPUT_STOPPED', outputPath: '/tmp/match.mp4' })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(ended).toHaveBeenCalledWith({ outputPath: '/tmp/match.mp4', stopRequestedInObs: false })
    expect(rec.getRecordingDiagnostics()).toMatchObject({ obs_stop_requested_in_obs: false, obs_ended_file_kept: true })
  })

  it('still reports a stall when OBS ended the output with nothing written', async () => {
    mock.fileSize = 0
    mock.call.mockResolvedValue({ outputActive: false, outputBytes: 0 })
    const rec = recorder()
    const ended = vi.fn()
    rec.onObsEndedRecording = ended
    watch(rec)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(ended).not.toHaveBeenCalled()
    expect(rec.hasRecordingFailure()).toBe(true)
    expect(rec.onStatusChange).toHaveBeenCalledWith(false, expect.stringContaining('stopped producing'), undefined)
  })

  it('hands a file that is still being finished to background recovery instead of failing the match', async () => {
    mock.fileSize = 0
    mock.call.mockResolvedValue({ outputActive: false, outputBytes: 1000 })
    const rec = recorder()
    const ended = vi.fn()
    rec.onObsEndedRecording = ended
    watch(rec)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(ended).toHaveBeenCalledWith({ outputPath: '/tmp/match.mp4', stopRequestedInObs: null })
    expect(rec.getFinalizingRecordingPath()).toBe('/tmp/match.mp4')
    expect(rec.hasRecordingFailure()).toBe(false)
  })

  it('does not count an unchanged byte count after a missing sample as progress', async () => {
    let samples = 0
    mock.call.mockImplementation(async () => ({
      outputActive: true,
      outputBytes: ++samples % 2 ? 1000 : undefined,
    }))
    const rec = recorder()
    vi.spyOn(rec, 'stop').mockResolvedValue(null)
    watch(rec)
    await vi.advanceTimersByTimeAsync(90_000)
    expect(rec.hasRecordingFailure()).toBe(true)
    expect(rec.stop).toHaveBeenCalledTimes(1)
  })

  it('keeps recording when OBS\'s byte counter is stale but the file keeps growing', async () => {
    mock.call.mockImplementation(async () => { mock.fileSize += 1000; return { outputActive: true, outputBytes: 2500 } })
    const rec = recorder()
    rec.resetRecordingDiagnostics('valorant')
    watch(rec)
    await vi.advanceTimersByTimeAsync(150_000)
    expect(rec.hasRecordingFailure()).toBe(false)
    expect(rec.isRecording()).toBe(true)
    expect(rec.getRecordingDiagnostics()).toMatchObject({ status_stale_while_file_grew: true, output_stall_kind: null })
  })

  it('names an encoder/disk stall, reports the bytes trail and keeps the partial file', async () => {
    mock.fileSize = 4096
    mock.call.mockResolvedValue({ outputActive: true, outputPaused: false, outputBytes: 2500 })
    const rec = recorder()
    rec.resetRecordingDiagnostics('valorant')
    vi.spyOn(rec, 'stop').mockResolvedValue('/tmp/match.mp4')
    const deleteRecording = vi.spyOn(rec, 'deleteRecording')
    let diagnostics: Record<string, unknown> | undefined
    rec.onStatusChange = vi.fn((_active, error) => { if (error) diagnostics = rec.getRecordingDiagnostics() })
    watch(rec)
    await vi.advanceTimersByTimeAsync(70_000)
    expect(rec.onStatusChange).toHaveBeenCalledWith(false, expect.stringContaining('stays on your drive'), undefined)
    expect(diagnostics).toMatchObject({
      output_stall_kind: 'encoder_or_disk_stall', file_bytes: 4096, partial_file_bytes: 4096,
      status_stale_while_file_grew: null,
    })
    const trail = diagnostics?.output_bytes_trail as Array<Record<string, unknown>>
    expect(trail.length).toBeGreaterThanOrEqual(6)
    expect(trail.every(s => s.obs_bytes === 2500 && s.file_bytes === 4096 && s.status_failed === false)).toBe(true)
    expect(JSON.stringify(diagnostics)).not.toContain('/tmp/')
    expect(deleteRecording).not.toHaveBeenCalled()
  })

  it('hands the recorded part to the match end once a stalled recording stops cleanly', async () => {
    mock.fileSize = 4096
    let active = true
    mock.call.mockImplementation(async (method) => {
      if (method === 'StopRecord') { active = false; return { outputPath: '/tmp/match.mp4' } }
      return { outputActive: active, outputBytes: 2500 }
    })
    const rec = recorder()
    rec.resetRecordingDiagnostics('valorant')
    rec.onStalledRecordingKept = vi.fn()
    Object.assign(rec, { _earlierMatchParts: [{ path: '/tmp/first.mp4', startedAt: 1 }] })
    mock.sizes['/tmp/first.mp4'] = 10
    watch(rec)
    await vi.advanceTimersByTimeAsync(80_000)
    expect(rec.onStalledRecordingKept).toHaveBeenCalledOnce()
    expect(rec.hasRecordingFailure()).toBe(false)
    const end = rec.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(await end).toBe('/tmp/match.mp4')
    expect(rec.hasRecordingFailure()).toBe(false)
  })

  it('does not hand over a stalled recording on a full drive', async () => {
    mock.fileSize = 4096
    vi.mocked(getFreeDiskSpaceIfKnown).mockResolvedValue(10)
    mock.call.mockImplementation(async () => { throw new Error('OBS recording status timed out') })
    const rec = recorder()
    rec.resetRecordingDiagnostics('valorant')
    rec.onStalledRecordingKept = vi.fn()
    Object.assign(rec, { _recordingSaveDir: '/tmp' })
    vi.spyOn(rec, 'stop').mockImplementation(async () => { Object.assign(rec, { _matchOwnedRecording: false }); return '/tmp/match.mp4' })
    watch(rec)
    await vi.advanceTimersByTimeAsync(80_000)
    vi.mocked(getFreeDiskSpaceIfKnown).mockResolvedValue(Infinity)
    expect(rec.onStalledRecordingKept).not.toHaveBeenCalled()
    expect(rec.hasRecordingFailure()).toBe(true)
  })

  it('says a stall is unverified when the recording file cannot be read', async () => {
    mock.call.mockResolvedValue({ outputActive: true, outputBytes: 2500 })
    const rec = recorder()
    Object.assign(rec, { _outputPath: null })
    rec.resetRecordingDiagnostics('cs2')
    vi.spyOn(rec, 'stop').mockResolvedValue(null)
    watch(rec)
    await vi.advanceTimersByTimeAsync(70_000)
    expect(rec.getRecordingDiagnostics()).toMatchObject({ output_stall_kind: 'unverified_stall', partial_file_bytes: null })
    expect(rec.getLastError()).not.toContain('stays on your drive')
  })

  it('tells an unresponsive OBS apart from a stalled encoder', async () => {
    mock.call.mockRejectedValue(new Error('OBS recording status timed out'))
    const rec = recorder()
    rec.resetRecordingDiagnostics('valorant')
    vi.spyOn(rec, 'stop').mockResolvedValue(null)
    watch(rec)
    await vi.advanceTimersByTimeAsync(70_000)
    expect(rec.getLastError()).toMatch(/unresponsive/)
    expect(rec.getRecordingDiagnostics()).toMatchObject({ output_stall_kind: 'status_unavailable', output_sample_failed: true })
  })

  it('captures the failing status rather than stale startup diagnostics', async () => {
    const rec = recorder()
    rec.resetRecordingDiagnostics('valorant')
    mock.call.mockResolvedValue({ outputActive: true, outputPaused: false, outputBytes: 2500 })
    vi.spyOn(rec, 'stop').mockResolvedValue(null)
    let diagnostics: Record<string, unknown> | undefined
    rec.onStatusChange = (_active, error) => {
      if (error) diagnostics = rec.getRecordingDiagnostics()
    }
    watch(rec)
    await vi.advanceTimersByTimeAsync(70_000)
    expect(diagnostics).toMatchObject({
      game: 'valorant', stage: 'recording', output_active: true,
      output_bytes: 2500, output_paused: false, no_progress_ms: 60_000,
    })
    rec.resetRecordingDiagnostics('cs2')
    expect(rec.getRecordingDiagnostics()).toMatchObject({ output_paused: null, no_progress_ms: null })
  })

  it('attempts shutdown and blocks reuse after recording data stops advancing', async () => {
    mock.call.mockResolvedValue({ outputActive: true, outputPaused: false, outputBytes: 1000 })
    const rec = recorder()
    watch(rec)
    await vi.advanceTimersByTimeAsync(90_000)
    expect(mock.call).toHaveBeenCalledWith('StopRecord')
    expect(rec.hasRecordingFailure()).toBe(true)
    expect(await rec.reclaimActiveRecording()).toBe(false)
  })

  it('does not stop a deliberately paused recording', async () => {
    mock.call.mockResolvedValue({ outputActive: true, outputPaused: true, outputBytes: 1000 })
    const rec = recorder()
    watch(rec)
    await vi.advanceTimersByTimeAsync(180_000)
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(rec.hasRecordingFailure()).toBe(false)
  })

  it('keeps a healthy growing recording running', async () => {
    let bytes = 1000
    mock.call.mockImplementation(async () => ({ outputActive: true, outputBytes: bytes += 500 }))
    const rec = recorder()
    watch(rec)
    await vi.advanceTimersByTimeAsync(180_000)
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(rec.hasRecordingFailure()).toBe(false)
  })
})

describe('recording progress verification', () => {
  it('keeps a usable failure reason when OBS rejects startup with a blank message', async () => {
    mock.call.mockImplementation(async (method) => {
      if (method === 'StartRecord') throw Object.assign(new Error(''), { code: 702 })
      return { outputActive: false, outputBytes: 0 }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    await expect(rec.start('valorant')).rejects.toThrow(/OBS request failed.*702/)
    expect(rec.getLastError()).toMatch(/702/)
    expect(rec.isRecording()).toBe(false)
  })
  it('starts a separate sustained match recording after the onboarding test completes', async () => {
    let active = false
    let bytes = 0
    mock.call.mockImplementation(async (request) => {
      if (request === 'StartRecord') active = true
      if (request === 'StopRecord') active = false
      return { outputActive: active, outputBytes: bytes += 100, outputDuration: 1000, outputPath: '/tmp/test.mp4' }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    const check = runObsTestRecording({ obs: rec.getObsClient(), recordDurationMs: 4000 })
    await vi.advanceTimersByTimeAsync(1)
    const match = (async () => {
      expect(await rec.prepareMatchCapture()).toBe('idle')
      await rec.start('cs2')
    })()
    await vi.advanceTimersByTimeAsync(1000)
    expect(rec.isRecording()).toBe(false)
    await vi.advanceTimersByTimeAsync(6000)
    expect(await check).toMatchObject({ ok: true })
    await match
    expect(active).toBe(true)
    expect(rec.isActivelyRecording()).toBe(true)
    expect(mock.call.mock.calls.filter(([method]) => method === 'StartRecord')).toHaveLength(2)
    expect(mock.call.mock.calls.filter(([method]) => method === 'StopRecord')).toHaveLength(1)
  })

  it('keeps a test with unconfirmed shutdown out of match recovery until OBS is idle', async () => {
    let active = false
    let bytes = 0
    mock.call.mockImplementation(async (request) => {
      if (request === 'StartRecord') active = true
      return { outputActive: active, outputBytes: bytes += 100, outputDuration: 1000, outputPath: '/tmp/test.mp4' }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    const check = runObsTestRecording({ obs: rec.getObsClient(), recordDurationMs: 1 })
    await vi.advanceTimersByTimeAsync(16_000)
    expect(await check).toMatchObject({ ok: false })
    expect(await rec.prepareMatchCapture()).toBe('blocked')
    expect(await rec.isCaptureActive()).toBe(false)
    expect(await rec.reclaimActiveRecording()).toBe(false)
    await expect(rec.start('cs2')).rejects.toThrow('already recording')
    active = false
    expect(await rec.prepareMatchCapture()).toBe('idle')
    const match = rec.start('cs2')
    await vi.advanceTimersByTimeAsync(1000)
    await match
    expect(rec.isActivelyRecording()).toBe(true)
  })

  it('rechecks match presence after waiting for an onboarding recording operation', async () => {
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    let release!: () => void
    let inGame = true
    const blocker = withObsRecordingOperation(rec.getObsClient(), () => new Promise<void>(resolve => { release = resolve }))
    const canStart = vi.fn(async () => inGame)
    const pending = rec.prepareMatchCapture(canStart)
    await vi.advanceTimersByTimeAsync(1)
    expect(canStart).not.toHaveBeenCalled()
    inGame = false
    release()
    await blocker
    expect(await pending).toBe('cancelled')
    expect(mock.call).not.toHaveBeenCalled()
    expect(rec.isRecording()).toBe(false)
  })

  it.each(['isCaptureActive', 'reclaimActiveRecording'] as const)('does not treat an onboarding test as a match in %s', async (method) => {
    let active = false
    let bytes = 0
    mock.call.mockImplementation(async (request) => {
      if (request === 'StartRecord') active = true
      if (request === 'StopRecord') active = false
      return { outputActive: active, outputBytes: bytes += 100, outputDuration: 1000, outputPath: '/tmp/test.mp4' }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    const check = runObsTestRecording({ obs: rec.getObsClient(), recordDurationMs: 4000 })
    await vi.advanceTimersByTimeAsync(1)
    expect(active).toBe(true)
    const changed = mock.on.mock.calls.find(([event]) => event === 'RecordStateChanged')![1]
    changed({ outputActive: true, outputPath: '/tmp/test.mp4' })
    expect(rec.getLastRecordingPath()).toBe('/tmp/match.mp4')
    const match = rec[method]()
    await vi.advanceTimersByTimeAsync(500)
    expect(await match).toBe(false)
    expect(rec.isRecording()).toBe(false)
    await vi.advanceTimersByTimeAsync(6000)
    expect(await check).toMatchObject({ ok: true })
  })

  it.each([true, false])('coordinates a match start with an overlapping recording check (test first=%s)', async (testFirst) => {
    let active = false
    let bytes = 0
    mock.call.mockImplementation(async (method) => {
      if (method === 'StartRecord') {
        if (active) throw new Error('Already recording')
        active = true
      }
      if (method === 'StopRecord') active = false
      return { outputActive: active, outputBytes: active ? bytes += 100 : 0, outputPath: '/tmp/test.mp4' }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    const check = () => runObsTestRecording({ obs: rec.getObsClient(), recordDurationMs: 1000 })
    const first = testFirst ? check() : rec.start('cs2')
    const second = testFirst ? rec.start('cs2') : check()
    const pending = Promise.allSettled([first, second])
    await vi.advanceTimersByTimeAsync(6000)
    const results = await pending
    expect(results[testFirst ? 1 : 0]).toEqual({ status: 'fulfilled', value: undefined })
    expect(results[testFirst ? 0 : 1]).toMatchObject({ status: 'fulfilled', value: { ok: testFirst } })
    expect(active).toBe(true)
    expect(rec.isActivelyRecording()).toBe(true)
    expect(mock.call.mock.calls.filter(([method]) => method === 'StopRecord')).toHaveLength(testFirst ? 1 : 0)
  })

  it('allows a fresh startup after shared setup fails', async () => {
    let active = false
    let bytes = 0
    mock.call.mockImplementation(async (method) => {
      if (method === 'StartRecord') active = true
      return { outputActive: active, outputBytes: active ? bytes += 100 : 0 }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    // Wrong scene on the first check and through the whole recovery attempt.
    const sceneCheck = vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(false)
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    const failed = expect(rec.start('cs2')).rejects.toThrow('registered UpForge gameplay scene')
    await vi.advanceTimersByTimeAsync(5000)
    await failed
    sceneCheck.mockResolvedValue(true)
    const retry = rec.start('cs2')
    await vi.advanceTimersByTimeAsync(1000)
    await expect(retry).resolves.toBeUndefined()
    expect(rec.isRecording()).toBe(true)
  })

  it('shares startup before asynchronous setup so duplicate match detection cannot start OBS twice', async () => {
    let active = false
    let bytes = 0
    mock.call.mockImplementation(async (method) => {
      if (method === 'StartRecord') {
        if (active) throw new Error('Already recording')
        active = true
      }
      return { outputActive: active, outputBytes: active ? bytes += 100 : 0 }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    const first = rec.start('cs2')
    const second = rec.start('cs2')
    const results = Promise.allSettled([first, second])
    await vi.advanceTimersByTimeAsync(35_000)
    expect(await results).toEqual([{ status: 'fulfilled', value: undefined }, { status: 'fulfilled', value: undefined }])
    expect(mock.call.mock.calls.filter(([method]) => method === 'StartRecord')).toHaveLength(1)
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(rec.isRecording()).toBe(true)
  })

  it('does not announce start success when OBS is active but produces no bytes', async () => {
    let active = false
    mock.call.mockImplementation(async (method) => {
      if (method === 'StartRecord') {
        active = true
        const changed = mock.on.mock.calls.find(([event]) => event === 'RecordStateChanged')![1]
        changed({ outputActive: true, outputPath: '/tmp/match.mp4' })
      }
      return { outputActive: active, outputBytes: 0 }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    const check = expect(rec.start('valorant')).rejects.toMatchObject({ code: 'obs_recording_no_data', message: expect.stringContaining('not producing') })
    await vi.advanceTimersByTimeAsync(35_000)
    await check
    expect(rec.onStatusChange).not.toHaveBeenCalledWith(true)
    expect(mock.call).toHaveBeenCalledWith('StopRecord')
    expect(rec.hasRecordingFailure()).toBe(true)
    expect(rec.isRecording()).toBe(true)
  })

  it('starts again after OBS is confirmed idle and the new recording produces data', async () => {
    let active = false
    let bytes = 0
    mock.call.mockImplementation(async (method) => {
      if (method === 'StartRecord') active = true
      return { outputActive: active, outputBytes: active ? bytes += 100 : 0 }
    })
    const rec = recorder()
    Object.assign(rec, { _recordingFailure: 'Restart OBS', _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    const start = rec.start('valorant')
    await vi.advanceTimersByTimeAsync(1000)
    await start
    expect(rec.hasRecordingFailure()).toBe(false)
    expect(rec.isActivelyRecording()).toBe(true)
    expect(rec.onStatusChange).toHaveBeenCalledWith(true)
  })

  it('rejects an active output whose bytes never advance', async () => {
    const check = expect(waitForRecordingProgress(async () => ({ outputActive: true, outputBytes: 0 }))).rejects.toThrow('not producing')
    await vi.advanceTimersByTimeAsync(16_000)
    await check
  })

  it('requires new bytes, including when reclaiming a nonempty stalled recording', async () => {
    const check = expect(waitForRecordingProgress(async () => ({ outputActive: true, outputBytes: 12345 }))).rejects.toThrow('not producing')
    await vi.advanceTimersByTimeAsync(16_000)
    await check
  })

  it('accepts actual output progress', async () => {
    let bytes = 0
    const check = waitForRecordingProgress(async () => ({ outputActive: true, outputBytes: bytes += 100 }))
    await vi.advanceTimersByTimeAsync(500)
    await expect(check).resolves.toBeUndefined()
  })

  it('bounds an unresponsive status request', async () => {
    const check = expect(waitForRecordingStopped(() => new Promise(() => {}))).rejects.toThrow('status timed out')
    await vi.advanceTimersByTimeAsync(15_000)
    await check
  })

  it('survives lost status replies while a recording starts and stops', async () => {
    let calls = 0
    const slowTwice = (status: (n: number) => { outputActive: boolean; outputBytes: number }) => () =>
      ++calls <= 2 ? new Promise<never>(() => {}) : Promise.resolve(status(calls))
    const progress = waitForRecordingProgress(slowTwice((n) => ({ outputActive: true, outputBytes: n * 100 })))
    await vi.advanceTimersByTimeAsync(8000)
    await expect(progress).resolves.toBeUndefined()
    calls = 0
    const stopped = waitForRecordingStopped(slowTwice(() => ({ outputActive: false, outputBytes: 0 })))
    await vi.advanceTimersByTimeAsync(8000)
    await expect(stopped).resolves.toBeUndefined()
  })

  it('does not wait out the deadline when OBS refuses the status request', async () => {
    await expect(waitForRecordingStopped(async () => { throw new Error('Socket closed') })).rejects.toThrow('Socket closed')
    await expect(waitForRecordingProgress(async () => { throw new Error('Socket closed') })).rejects.toThrow('Socket closed')
  })
})


describe('cancelled recording startup', () => {
  function idleRecorder() {
    let active = false
    let bytes = 0
    mock.call.mockImplementation(async (method) => {
      if (method === 'StartRecord') active = true
      if (method === 'StopRecord') active = false
      return { outputActive: active, outputBytes: active ? bytes += 100 : 0 }
    })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    vi.spyOn(rec as unknown as { _startLiveKillPoll(): void }, '_startLiveKillPoll').mockImplementation(() => {})
    return rec
  }

  it('allows the next start after a permanently lost initial output-status reply', async () => {
    const rec = idleRecorder()
    for (let i = 0; i < 3; i++) mock.call.mockImplementationOnce(() => new Promise(() => {}))
    const first = expect(startRecordingWhenReady({
      ensureReady: async () => {}, start: (signal) => rec.start('cs2', undefined, { signal }), timeoutMs: 10_000,
    })).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(10_000)
    await first

    const retry = startRecordingWhenReady({
      ensureReady: async () => {}, start: (signal) => rec.start('cs2', undefined, { signal }), timeoutMs: 10_000,
    })
    const result = Promise.allSettled([retry])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await result).toEqual([{ status: 'fulfilled', value: undefined }])
    expect(rec.isActivelyRecording()).toBe(true)
  })

  it('releases both startup and capture-setup queues after a permanently lost nested OBS reply', async () => {
    const actual = await vi.importActual<typeof import('./obs-setup')>('./obs-setup')
    vi.mocked(retargetUpForgeCapture).mockImplementation(actual.retargetUpForgeCapture)
    try {
      const rec = idleRecorder()
      let active = false
      let bytes = 0
      let inputs = 0
      mock.call.mockImplementation(async (request) => {
        if (request === 'GetInputList') {
          if (++inputs === 1) return new Promise(() => {})
          return { inputs: [] }
        }
        if (request === 'StartRecord') active = true
        return { outputActive: active, outputBytes: bytes += 100 }
      })
      const first = expect(rec.start('cs2')).rejects.toThrow('OBS GetInputList timed out')
      await vi.advanceTimersByTimeAsync(10_000)
      await first
      const retry = rec.start('cs2')
      await vi.advanceTimersByTimeAsync(10_000)
      await retry
      expect(inputs).toBe(2)
      expect(rec.isActivelyRecording()).toBe(true)
    } finally {
      vi.mocked(retargetUpForgeCapture).mockReset()
    }
  })

  it('cleans up a lost test-start reply when all OBS requests have a shared timeout', async () => {
    const rec = idleRecorder()
    let active = false
    mock.call.mockImplementation(async (request) => {
      if (request === 'StartRecord') {
        active = true
        return new Promise(() => {})
      }
      if (request === 'StopRecord') active = false
      return { outputActive: active }
    })
    const check = runObsTestRecording({ obs: rec.getObsClient() })
    await vi.advanceTimersByTimeAsync(6000)
    expect(await check).toMatchObject({ ok: false, technicalMessage: 'OBS StartRecord timed out' })
    expect(active).toBe(false)
    expect(mock.call).toHaveBeenCalledWith('StopRecord')
    expect(await rec.prepareMatchCapture()).toBe('idle')
  })

  it('does not start after its deadline expires behind another recording operation', async () => {
    const rec = idleRecorder()
    let release!: () => void
    const blocker = withObsRecordingOperation(rec.getObsClient(), () => new Promise<void>(resolve => { release = resolve }))
    const pending = expect(startRecordingWhenReady({
      ensureReady: async () => {}, start: (signal) => rec.start('cs2', undefined, { signal }), timeoutMs: 1000,
    })).rejects.toThrow('OBS start timed out')
    await vi.advanceTimersByTimeAsync(1000)
    await pending
    release()
    await blocker
    await vi.advanceTimersByTimeAsync(1000)
    expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
  })

  it('does not start when the match ends while startup is queued', async () => {
    const rec = idleRecorder()
    let release!: () => void
    const blocker = withObsRecordingOperation(rec.getObsClient(), () => new Promise<void>(resolve => { release = resolve }))
    const start = Promise.allSettled([rec.start('cs2')])
    await vi.advanceTimersByTimeAsync(1)
    const stop = rec.stop()
    await vi.advanceTimersByTimeAsync(1000)
    await stop
    release()
    await blocker
    await vi.advanceTimersByTimeAsync(1000)
    await start
    expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
    expect(rec.isRecording()).toBe(false)
  })

  it('does not start when the deadline expires during asynchronous capture setup', async () => {
    const rec = idleRecorder()
    let release!: (value: boolean) => void
    vi.mocked(rec.isCurrentProgramSceneGameplay).mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const pending = expect(startRecordingWhenReady({
      ensureReady: async () => {}, start: (signal) => rec.start('cs2', undefined, { signal }), timeoutMs: 1000,
    })).rejects.toThrow('OBS start timed out')
    await vi.advanceTimersByTimeAsync(1000)
    await pending
    release(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
  })

  it('releases a cancelled queued start without stopping the next match', async () => {
    const rec = idleRecorder()
    let release!: () => void
    const blocker = withObsRecordingOperation(rec.getObsClient(), () => new Promise<void>(resolve => { release = resolve }))
    const controller = new AbortController()
    const first = Promise.allSettled([rec.start('cs2', undefined, { signal: controller.signal })])
    await vi.advanceTimersByTimeAsync(1)
    controller.abort()
    const second = rec.start('cs2')
    release()
    await blocker
    await vi.advanceTimersByTimeAsync(1000)
    expect((await first)[0].status).toBe('rejected')
    await second
    expect(mock.call.mock.calls.filter(([method]) => method === 'StartRecord')).toHaveLength(1)
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(rec.isActivelyRecording()).toBe(true)
  })

  it('does not stop the onboarding check when a queued match ends', async () => {
    const rec = idleRecorder()
    let release!: () => void
    const blocker = withObsRecordingOperation(rec.getObsClient(), () => new Promise<void>(resolve => { release = resolve }))
    mock.call.mockResolvedValue({ outputActive: true, outputBytes: 100 })
    const first = Promise.allSettled([rec.start('cs2')])
    await vi.advanceTimersByTimeAsync(1)
    const stop = rec.stop()
    await vi.advanceTimersByTimeAsync(1000)
    await stop
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    release()
    await blocker
    expect((await first)[0].status).toBe('rejected')
  })

  it('cleans up a cancelled request before the next match can begin', async () => {
    const rec = idleRecorder()
    let release!: () => void
    let active = false
    let bytes = 0
    let starts = 0
    mock.call.mockImplementation(async (method) => {
      if (method === 'StartRecord') {
        active = true
        if (++starts === 1) await new Promise<void>(resolve => { release = resolve })
      }
      if (method === 'StopRecord') active = false
      return { outputActive: active, outputBytes: active ? bytes += 100 : 0 }
    })
    const controller = new AbortController()
    const first = Promise.allSettled([rec.start('cs2', undefined, { signal: controller.signal })])
    await vi.advanceTimersByTimeAsync(1)
    controller.abort()
    const second = rec.start('cs2')
    release()
    await vi.advanceTimersByTimeAsync(2000)
    expect((await first)[0].status).toBe('rejected')
    await second
    expect(mock.call.mock.calls.filter(([method]) => method === 'StopRecord')).toHaveLength(1)
    expect(rec.isActivelyRecording()).toBe(true)
    expect(active).toBe(true)
    expect(rec.onStatusChange).not.toHaveBeenCalledWith(false, undefined, 'start')
  })

  it.each(['Output is already running.', ''])('does not stop an external recording that won the StartRecord race (%s)', async (message) => {
    const rec = idleRecorder()
    let active = false
    mock.call.mockImplementation(async (method) => {
      if (method === 'StartRecord') {
        active = true
        throw Object.assign(new Error(message), { code: 500 })
      }
      if (method === 'StopRecord') active = false
      return { outputActive: active, outputBytes: 100 }
    })
    const result = expect(rec.start('cs2')).rejects.toThrow(message || 'OBS is already recording')
    await vi.advanceTimersByTimeAsync(1000)
    await result
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(active).toBe(true)
    expect(rec.isRecording()).toBe(false)
  })
})

describe('CS2 recording startup failure', () => {
  it('labels a failed start as startup, not a lost mid-match recording', async () => {
    mock.call.mockResolvedValue({ outputActive: false, outputBytes: 0 })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    vi.spyOn(rec, 'isCurrentProgramSceneGameplay').mockResolvedValue(true)
    Object.assign(rec, { _obsStudioVersion: '32.2.1', _obsVersion: '5.6.3' })
    const check = expect(rec.start('cs2')).rejects.toMatchObject({ code: 'obs_recording_start_timeout', technicalMessage: expect.stringContaining('did not become active'), message: expect.stringContaining('did not start recording in time') })
    await vi.advanceTimersByTimeAsync(20_000)
    await check
    expect(rec.onStatusChange).toHaveBeenCalledWith(false, expect.stringContaining('did not start recording in time'), 'start')
    expect(rec.onStatusChange).not.toHaveBeenCalledWith(false, expect.any(String))
    expect(rec.getRecordingDiagnostics()).toMatchObject({ game: 'cs2', obs_studio_version: '32.2.1', stage: 'wait_output_active', output_active: false, output_bytes: 0 })
    rec.resetRecordingDiagnostics('valorant')
    expect(rec.getRecordingDiagnostics()).toMatchObject({ game: 'valorant', stage: 'preflight', output_active: null, output_bytes: null })
  })
})

describe('disk exhaustion at recording startup', () => {
  it('refuses a critically full destination before StartRecord and keeps existing footage', async () => {
    const video = path.join(mock.root, 'existing.mkv')
    fs.writeFileSync(video, 'saved match bytes')
    vi.mocked(getFreeDiskSpace).mockResolvedValue(0)
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    try {
      await expect(rec.start('valorant', { quality: '720p', bitrate: 5, audioEnabled: true, savePath: mock.root, captureMonitor: 'auto' })).rejects.toThrow(/Disk full.*Free up disk space/)
      expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
      expect(fs.readFileSync(video, 'utf8')).toBe('saved match bytes')
      expect(rec.onStatusChange).toHaveBeenCalledWith(false, expect.stringContaining('Disk full'), 'start')
    } finally { vi.mocked(getFreeDiskSpace).mockResolvedValue(Infinity) }
  })

  it('refuses ENOSPC during directory creation before StartRecord without deleting old footage', async () => {
    const video = path.join(mock.root, 'existing.mkv')
    fs.writeFileSync(video, 'saved match bytes')
    mock.call.mockResolvedValue({ outputActive: false })
    const rec = recorder()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false, _startedAt: null })
    const mkdir = vi.spyOn(fs, 'mkdirSync').mockImplementationOnce(() => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) })
    try {
      await expect(rec.start('valorant', { quality: '720p', bitrate: 5, audioEnabled: true, savePath: mock.root, captureMonitor: 'auto' })).rejects.toThrow('Could not prepare recording folder')
      expect(mock.call).not.toHaveBeenCalledWith('StartRecord')
      expect(fs.readFileSync(video, 'utf8')).toBe('saved match bytes')
    } finally { mkdir.mockRestore() }
  })
})

describe('disk exhaustion while recording (card 1034)', () => {
  function liveRecording(freeBytes: number | null) {
    let active = true
    let bytes = 1000
    mock.call.mockImplementation(async (method) => {
      if (method === 'StopRecord') { active = false; return { outputPath: '/tmp/match.mp4' } }
      return { outputActive: active, outputBytes: active ? bytes += 500 : bytes }
    })
    vi.mocked(getFreeDiskSpaceIfKnown).mockResolvedValue(freeBytes)
    const rec = recorder()
    Object.assign(rec, { _recordingSaveDir: mock.root })
    rec.onDiskSpaceStop = vi.fn()
    ;(rec as unknown as { _startProgressWatch(): void })._startProgressWatch()
    return rec
  }
  afterEach(() => { vi.mocked(getFreeDiskSpaceIfKnown).mockResolvedValue(Infinity) })

  it('stops cleanly when the drive is nearly full and keeps the footage for the match end', async () => {
    const earlier = path.join(mock.root, 'earlier-match.mkv')
    fs.writeFileSync(earlier, 'saved match bytes')
    const rec = liveRecording(10)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(mock.call).toHaveBeenCalledWith('StopRecord')
    expect(rec.hasRecordingFailure()).toBe(false)
    expect(rec.isRecording()).toBe(false)
    expect(rec.onDiskSpaceStop).toHaveBeenCalledTimes(1)
    expect(rec.onDiskSpaceStop).toHaveBeenCalledWith({ freeBytes: 10, outputPath: '/tmp/match.mp4' })
    // A normal stop status — not a "recording lost" error.
    expect(rec.onStatusChange).toHaveBeenCalledWith(false, undefined, 'stop')
    expect(rec.onStatusChange).not.toHaveBeenCalledWith(false, expect.any(String), undefined)
    // The match end still gets the file recorded so far.
    const atMatchEnd = rec.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(await atMatchEnd).toBe('/tmp/match.mp4')
    expect(fs.readFileSync(earlier, 'utf8')).toBe('saved match bytes')
    // Stopped once; no further watch checks after the early stop.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mock.call.mock.calls.filter(([m]) => m === 'StopRecord')).toHaveLength(1)
    expect(rec.onDiskSpaceStop).toHaveBeenCalledTimes(1)
  })

  it('keeps recording when free space cannot be measured', async () => {
    const rec = liveRecording(null)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(rec.onDiskSpaceStop).not.toHaveBeenCalled()
    expect(rec.isRecording()).toBe(true)
  })

  it('keeps recording while there is enough space', async () => {
    const rec = liveRecording(10_000)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(rec.isRecording()).toBe(true)
  })

  it('names the full drive when OBS has already stopped writing', async () => {
    mock.call.mockResolvedValue({ outputActive: false, outputBytes: 1000 })
    vi.mocked(getFreeDiskSpaceIfKnown).mockResolvedValue(0)
    const rec = recorder()
    Object.assign(rec, { _recordingSaveDir: mock.root })
    ;(rec as unknown as { _startProgressWatch(): void })._startProgressWatch()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(rec.hasRecordingFailure()).toBe(true)
    expect(rec.onStatusChange).toHaveBeenCalledWith(false, expect.stringMatching(/drive is full.*not deleted anything/), undefined)
  })
})
