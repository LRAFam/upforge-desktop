import { expect, it, vi } from 'vitest'
import { ensureUpForgeCapture, getUpForgeCaptureConfig } from './obs-setup'

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn() } }))
vi.mock('./game-window-finder', () => ({ resolveObsCaptureWindow: async () => 'Valorant' }))

function server() {
  let input: { inputName: string; inputKind: unknown; inputSettings: unknown } | null = null
  const call = vi.fn(async (method: string, args?: Record<string, unknown>) => {
    if (method === 'GetInputList') return { inputs: input ? [{ ...input }] : [] }
    if (method === 'GetInputSettings') return input
    if (method === 'CreateInput') {
      if (input) throw new Error('A source already exists by that input name.')
      input = { inputName: String(args!.inputName), inputKind: args!.inputKind, inputSettings: args!.inputSettings }
    }
    return {}
  })
  return { call }
}

it('serializes overlapping capture setup against the same OBS connection', async () => {
  const obs = server()
  await expect(Promise.all([
    ensureUpForgeCapture(obs as never, 'valorant'),
    ensureUpForgeCapture(obs as never, 'valorant'),
  ])).resolves.toHaveLength(2)
  expect(obs.call.mock.calls.filter(([method]) => method === 'CreateInput')).toHaveLength(1)
})

it('allows a new setup after the previous request failed', async () => {
  const obs = server()
  obs.call.mockRejectedValueOnce(new Error('Disconnected'))
  await expect(ensureUpForgeCapture(obs as never, 'valorant')).rejects.toThrow('Disconnected')
  await expect(ensureUpForgeCapture(obs as never, 'valorant')).resolves.toMatchObject({ inputCreated: true })
})

function existingInputServer(options: { raceOnCreate?: boolean; wrongKind?: boolean; removeFails?: boolean } = {}) {
  const config = getUpForgeCaptureConfig('valorant', 'Valorant')
  let exists = !options.raceOnCreate
  let attached = false
  const obs = { call: vi.fn(async (method: string) => {
    if (method === 'GetInputList') return { inputs: exists ? [{ inputName: 'UpForge Capture' }] : [] }
    if (method === 'GetInputSettings') return { inputKind: options.wrongKind ? 'monitor_capture' : config.inputKind, inputSettings: config.inputSettings }
    if (method === 'GetSceneItemList') return { sceneItems: attached ? [{ sourceName: 'UpForge Capture', sceneItemId: 1 }] : [] }
    if (method === 'RemoveInput') {
      if (options.removeFails) throw new Error('Input is still referenced')
      exists = false
    }
    if (method === 'CreateInput') {
      if (options.raceOnCreate) exists = true
      if (exists) throw Object.assign(new Error('A source already exists by that input name.'), { code: 601 })
      exists = true
      attached = true
    }
    if (method === 'CreateSceneItem') attached = true
    return {}
  }) }
  return obs
}

it('reattaches the existing capture input instead of leaving the gameplay scene empty', async () => {
  const obs = existingInputServer()
  await expect(ensureUpForgeCapture(obs as never, 'valorant')).resolves.toMatchObject({ inputCreated: false })
  expect(obs.call).toHaveBeenCalledWith('CreateSceneItem', { sceneName: 'UpForge', sourceName: 'UpForge Capture', sceneItemEnabled: true })
  expect(obs.call).not.toHaveBeenCalledWith('RemoveInput', expect.anything())
})

it('reuses a compatible source created by another OBS connection between list and create', async () => {
  const obs = existingInputServer({ raceOnCreate: true })
  await expect(ensureUpForgeCapture(obs as never, 'valorant')).resolves.toMatchObject({ inputCreated: false })
  expect(obs.call).toHaveBeenCalledWith('SetInputSettings', expect.objectContaining({ inputName: 'UpForge Capture' }))
  expect(obs.call).toHaveBeenCalledWith('CreateSceneItem', expect.objectContaining({ sourceName: 'UpForge Capture' }))
})

it('recovers a compatible source left behind when OBS refuses removal', async () => {
  const obs = existingInputServer({ removeFails: true })
  await expect(ensureUpForgeCapture(obs as never, 'valorant', { forceRecreate: true })).resolves.toMatchObject({ inputCreated: false })
  expect(obs.call).toHaveBeenCalledWith('SetInputSettings', expect.objectContaining({ inputName: 'UpForge Capture' }))
})

it('does not repurpose a colliding desktop capture source', async () => {
  vi.useFakeTimers()
  try {
    const obs = existingInputServer({ raceOnCreate: true, wrongKind: true })
    const setup = expect(ensureUpForgeCapture(obs as never, 'valorant')).rejects.toThrow('already exists')
    await vi.advanceTimersByTimeAsync(10_000)
    await setup
    expect(obs.call).not.toHaveBeenCalledWith('SetInputSettings', expect.anything())
    expect(obs.call).not.toHaveBeenCalledWith('CreateSceneItem', expect.anything())
  } finally {
    vi.useRealTimers()
  }
})

it('creates the new capture kind once OBS finishes releasing an old incompatible input', async () => {
  const config = getUpForgeCaptureConfig('valorant', 'Valorant')
  let exists = true
  let createCalls = 0
  let listCalls = 0
  const obs = { call: vi.fn(async (method: string) => {
    if (method === 'GetInputList') {
      listCalls++
      // Still listed during setup and the first release poll, gone after that.
      if (listCalls >= 4) exists = false
      return { inputs: exists ? [{ inputName: 'UpForge Capture' }] : [] }
    }
    if (method === 'GetInputSettings') return { inputKind: 'monitor_capture', inputSettings: {} }
    if (method === 'GetSceneItemList') return { sceneItems: [] }
    if (method === 'CreateInput') {
      createCalls++
      if (exists) throw new Error('A source already exists by that input name.')
    }
    return {}
  }) }
  await expect(ensureUpForgeCapture(obs as never, 'valorant', { forceRecreate: true })).resolves.toMatchObject({ inputCreated: true })
  expect(createCalls).toBe(2)
  expect((obs.call.mock.calls as unknown[][]).filter(([method]) => method === 'CreateInput').at(-1)?.[1]).toMatchObject({ inputKind: config.inputKind })
})

/**
 * OBS keeps a removed input's name taken until its last reference is released, but
 * refuses to add that removed source to a scene ("Failed to create the scene item.").
 */
function lingeringRemovedInputServer(releaseAfterCreates: number) {
  const config = getUpForgeCaptureConfig('valorant', 'Valorant')
  let createAttempts = 0
  let attached = false
  const lingering = () => createAttempts <= releaseAfterCreates
  const obs = { call: vi.fn(async (method: string) => {
    if (method === 'GetInputList') return { inputs: [] }
    if (method === 'GetInputSettings') return { inputKind: config.inputKind, inputSettings: config.inputSettings }
    if (method === 'GetSceneItemList') return { sceneItems: attached ? [{ sourceName: 'UpForge Capture', sceneItemId: 1 }] : [] }
    if (method === 'CreateInput') {
      createAttempts++
      if (lingering()) throw Object.assign(new Error('A source already exists by that input name.'), { code: 601 })
      attached = true
    }
    if (method === 'CreateSceneItem') {
      throw Object.assign(new Error('Failed to create the scene item.'), { code: 700 })
    }
    return {}
  }) }
  return obs
}

it('creates a fresh capture input when the colliding one is a removed copy OBS will not add to the scene', async () => {
  vi.useFakeTimers()
  try {
    const obs = lingeringRemovedInputServer(2)
    const setup = ensureUpForgeCapture(obs as never, 'valorant')
    await vi.advanceTimersByTimeAsync(5_000)
    await expect(setup).resolves.toMatchObject({ inputCreated: true })
    expect(obs.call.mock.calls.filter(([method]) => method === 'CreateInput')).toHaveLength(3)
  } finally {
    vi.useRealTimers()
  }
})

it('names the OBS error code, scene and input when the capture item still cannot be created', async () => {
  vi.useFakeTimers()
  try {
    const obs = lingeringRemovedInputServer(Infinity)
    const setup = expect(ensureUpForgeCapture(obs as never, 'valorant')).rejects.toThrow(
      'Failed to create the scene item. (OBS code 700; scene "UpForge"; input "UpForge Capture")',
    )
    await vi.advanceTimersByTimeAsync(10_000)
    await setup
  } finally {
    vi.useRealTimers()
  }
})

/** OBS holds a removed copy under the canonical name for longer than the release wait. */
function stuckCanonicalNameServer() {
  const config = getUpForgeCaptureConfig('valorant', 'Valorant')
  const inputs = new Set<string>()
  const attached = new Set<string>()
  const obs = { call: vi.fn(async (method: string, args?: Record<string, unknown>) => {
    if (method === 'GetInputList') return { inputs: [...inputs].map((inputName) => ({ inputName })) }
    if (method === 'GetInputSettings') return { inputKind: config.inputKind, inputSettings: config.inputSettings }
    if (method === 'GetSceneItemList') return { sceneItems: [...attached].map((sourceName, i) => ({ sourceName, sceneItemId: i + 1 })) }
    if (method === 'CreateInput') {
      const name = String(args!.inputName)
      if (name === 'UpForge Capture' || inputs.has(name)) {
        throw Object.assign(new Error('A source already exists by that input name.'), { code: 601 })
      }
      inputs.add(name)
      attached.add(name)
    }
    if (method === 'CreateSceneItem') {
      if (args!.sourceName === 'UpForge Capture') throw Object.assign(new Error('Failed to create the scene item.'), { code: 700 })
      attached.add(String(args!.sourceName))
    }
    return {}
  }) }
  return { obs, inputs, attached }
}

it('creates the capture under a fresh UpForge name when OBS keeps holding the old one (code 700)', async () => {
  vi.useFakeTimers()
  try {
    const { obs, attached } = stuckCanonicalNameServer()
    const setup = ensureUpForgeCapture(obs as never, 'valorant')
    await vi.advanceTimersByTimeAsync(10_000)
    await expect(setup).resolves.toMatchObject({ inputCreated: true })
    expect(obs.call).toHaveBeenCalledWith('CreateInput', expect.objectContaining({ inputName: 'UpForge Capture 2', sceneName: 'UpForge' }))
    expect([...attached]).toEqual(['UpForge Capture 2'])
  } finally {
    vi.useRealTimers()
  }
})

it('skips fresh names that are already taken', async () => {
  vi.useFakeTimers()
  try {
    const { obs, inputs, attached } = stuckCanonicalNameServer()
    inputs.add('UpForge Capture 2')
    const setup = ensureUpForgeCapture(obs as never, 'valorant', { allowRecreate: true })
    await vi.advanceTimersByTimeAsync(10_000)
    await expect(setup).resolves.toMatchObject({ inputCreated: true })
    expect(attached.has('UpForge Capture 3')).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

// ERR1127-10: start failed with "Failed to create the scene item" and "A source already exists by
// that input name" even after the 3.4.32 retry. Fake OBS below models the remaining cases.

/** Our input is listed with the right kind but OBS refuses to add it (a removed copy not yet freed). */
function unattachableListedInputServer(opts: { sceneItemFailures?: number; nameFreesAfterCreates?: number } = {}) {
  const config = getUpForgeCaptureConfig('valorant', 'Valorant')
  let listed = true
  let removedByName = false
  let attached = false
  let sceneItemFailures = opts.sceneItemFailures ?? Infinity
  let createAttempts = 0
  const obs = { call: vi.fn(async (method: string, args?: Record<string, unknown>) => {
    if (method === 'GetInputList') return { inputs: listed ? [{ inputName: 'UpForge Capture' }] : [] }
    if (method === 'GetInputSettings') return { inputKind: config.inputKind, inputSettings: config.inputSettings }
    if (method === 'GetSceneItemList') return { sceneItems: attached ? [{ sourceName: 'UpForge Capture', sceneItemId: 7 }] : [] }
    if (method === 'CreateSceneItem') {
      if (sceneItemFailures-- > 0) throw Object.assign(new Error('Failed to create the scene item.'), { code: 700 })
      attached = true
    }
    if (method === 'RemoveInput' && args?.inputName === 'UpForge Capture') { removedByName = true; listed = false }
    if (method === 'CreateInput') {
      createAttempts++
      if (!removedByName || createAttempts <= (opts.nameFreesAfterCreates ?? 0)) {
        throw Object.assign(new Error('A source already exists by that input name.'), { code: 601 })
      }
      attached = true
    }
    return {}
  }) }
  return obs
}

it('retries adding the capture to the scene once OBS is ready, without recreating it', async () => {
  vi.useFakeTimers()
  try {
    const obs = unattachableListedInputServer({ sceneItemFailures: 1 })
    const setup = ensureUpForgeCapture(obs as never, 'valorant')
    await vi.advanceTimersByTimeAsync(2_000)
    await expect(setup).resolves.toMatchObject({ inputCreated: false })
    expect(obs.call.mock.calls.filter(([m]) => m === 'CreateSceneItem')).toHaveLength(2)
    expect(obs.call).not.toHaveBeenCalledWith('RemoveInput', expect.anything())
  } finally {
    vi.useRealTimers()
  }
})

it('replaces a listed capture input that OBS will not add to the scene', async () => {
  vi.useFakeTimers()
  try {
    const obs = unattachableListedInputServer({ nameFreesAfterCreates: 2 })
    const setup = ensureUpForgeCapture(obs as never, 'valorant')
    await vi.advanceTimersByTimeAsync(10_000)
    await expect(setup).resolves.toMatchObject({ inputCreated: true })
    expect(obs.call).toHaveBeenCalledWith('RemoveInput', { inputName: 'UpForge Capture' })
    expect(obs.call.mock.calls.filter(([m]) => m === 'CreateInput')).toHaveLength(3)
  } finally {
    vi.useRealTimers()
  }
})

it('removes an incompatible colliding input by name and waits for OBS to free the name', async () => {
  vi.useFakeTimers()
  try {
    let removed = false
    let creates = 0
    const obs = { call: vi.fn(async (method: string, args?: Record<string, unknown>) => {
      // OBS keeps listing the old input well past the release poll window.
      if (method === 'GetInputList') return { inputs: [{ inputName: 'UpForge Capture' }] }
      if (method === 'GetInputSettings') return { inputKind: 'monitor_capture', inputSettings: {} }
      if (method === 'GetSceneItemList') return { sceneItems: creates >= 4 ? [{ sourceName: 'UpForge Capture', sceneItemId: 1 }] : [] }
      if (method === 'RemoveInput' && args?.inputName === 'UpForge Capture') removed = true
      if (method === 'CreateInput') {
        creates++
        if (!removed || creates < 4) throw Object.assign(new Error('A source already exists by that input name.'), { code: 601 })
      }
      return {}
    }) }
    const setup = ensureUpForgeCapture(obs as never, 'valorant', { forceRecreate: true })
    await vi.advanceTimersByTimeAsync(10_000)
    await expect(setup).resolves.toMatchObject({ inputCreated: true })
    expect(obs.call).toHaveBeenCalledWith('RemoveInput', { inputName: 'UpForge Capture' })
    expect(obs.call).not.toHaveBeenCalledWith('SetInputSettings', expect.anything())
  } finally {
    vi.useRealTimers()
  }
})
