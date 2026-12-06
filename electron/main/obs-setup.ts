/**
 * UpForge OBS scene — game/window capture only (never full desktop).
 * Alt-tabbing shows black/last game frame in the VOD, not other apps.
 */

import { describeObsError, isBenignObsWebSocketError } from './obs-errors'
import type OBSWebSocket from 'obs-websocket-js'
import log from 'electron-log'
import { resolveObsCaptureWindow } from './game-window-finder'
import { obsCaptureConfig } from './game-config'
import { applyCrashSafeObsRecFormat } from './obs-rec-format'
import type { ObsSceneIdentity } from './obs-scene-identity'

export const UPFORGE_SCENE_NAME = 'UpForge'
export const UPFORGE_INPUT_NAME = 'UpForge Capture'
const UPFORGE_CAPTURE_PREFIX = 'UpForge Capture'

export function isUpForgeCaptureName(name: string): boolean {
  return name === UPFORGE_INPUT_NAME || name.startsWith(`${UPFORGE_CAPTURE_PREFIX} `)
}

async function listUpForgeCaptureInputNames(obs: OBSWebSocket): Promise<string[]> {
  const inputList = await obs.call('GetInputList') as { inputs?: { inputName: string }[] }
  return (inputList.inputs ?? [])
    .map((i) => i.inputName)
    .filter(isUpForgeCaptureName)
}

/** Remove duplicate UpForge capture sources (OBS appends " 2", " 3", … when recreate races). */
export async function pruneUpForgeCaptureSources(obs: OBSWebSocket): Promise<number> {
  let removed = 0
  try {
    const items = await obs.call('GetSceneItemList', { sceneName: UPFORGE_SCENE_NAME }) as {
      sceneItems?: { sourceName: string; sceneItemId: number }[]
    }
    for (const item of items.sceneItems ?? []) {
      if (!isUpForgeCaptureName(item.sourceName)) continue
      try {
        await obs.call('RemoveSceneItem', {
          sceneName: UPFORGE_SCENE_NAME,
          sceneItemId: item.sceneItemId,
        })
        removed++
      } catch { /* ignore */ }
    }
  } catch { /* scene may not exist */ }

  for (const inputName of await listUpForgeCaptureInputNames(obs)) {
    try {
      await obs.call('RemoveInput', { inputName })
      removed++
      log.info('[OBS Setup] Pruned capture input:', inputName)
    } catch { /* ignore */ }
  }
  return removed
}

export interface ObsSetupResult {
  ok: boolean
  sceneCreated: boolean
  inputCreated: boolean
  inputUpgraded?: boolean
  captureWindow?: string
  sceneIdentity?: ObsSceneIdentity
  error?: string
}

async function getSceneCollectionName(obs: OBSWebSocket): Promise<string | null> {
  try {
    const result = await obs.call('GetSceneCollectionList') as {
      currentSceneCollectionName?: string
    }
    return result.currentSceneCollectionName ?? null
  } catch {
    return null
  }
}

export async function getUpForgeSceneIdentity(obs: OBSWebSocket): Promise<ObsSceneIdentity | null> {
  const sceneList = await obs.call('GetSceneList') as unknown as {
    scenes?: Array<{ sceneName: string; sceneUuid?: string }>
  }
  const scene = sceneList.scenes?.find((candidate) => candidate.sceneName === UPFORGE_SCENE_NAME)
  if (!scene) return null
  return {
    collectionName: await getSceneCollectionName(obs),
    sceneName: scene.sceneName,
    sceneUuid: scene.sceneUuid ?? null,
  }
}

const DESKTOP_CAPTURE_KINDS = new Set(['monitor_capture', 'display_capture', 'screen_capture'])

export function getUpForgeCaptureConfig(
  game: string,
  window: string,
): {
  inputKind: string
  inputSettings: Record<string, string | number | boolean>
} {
  const capture = obsCaptureConfig(game)

  if (process.platform === 'win32' && capture.useWindowCapture) {
    return {
      inputKind: 'window_capture',
      inputSettings: {
        window,
        method: capture.windowCaptureMethod,
        priority: 0,
        cursor: false,
        compatibility: false,
      },
    }
  }

  if (process.platform === 'win32') {
    return {
      inputKind: 'game_capture',
      inputSettings: {
        window,
        capture_mode: 'window',
        capture_cursor: false,
        allow_transparency: false,
        capture_wildcards: false,
        priority: 2,
      },
    }
  }

  // macOS — window capture (no game hook); still limits to the game window vs full display.
  return {
    inputKind: 'window_capture',
    inputSettings: {
      window: window.split(':')[0] ?? window,
      show_shadow: false,
      show_empty_names: false,
    },
  }
}

async function getInputKind(obs: OBSWebSocket, inputName: string): Promise<string | null> {
  try {
    const res = await obs.call('GetInputSettings', { inputName }) as { inputKind?: string }
    return res.inputKind ?? null
  } catch {
    return null
  }
}

async function getCurrentCaptureWindow(obs: OBSWebSocket, inputName: string): Promise<string | null> {
  try {
    const res = await obs.call('GetInputSettings', { inputName }) as {
      inputSettings?: { window?: string }
    }
    const window = res.inputSettings?.window
    return typeof window === 'string' && window.length > 0 ? window : null
  } catch {
    return null
  }
}

export type EnsureUpForgeCaptureOptions = {
  /** Tear down and recreate the capture source (resets resolution after game switches). */
  forceRecreate?: boolean
  /** When false, never RemoveInput/CreateInput — prefer SetInputSettings in-place. Default true. */
  allowRecreate?: boolean
  windowOverride?: string
}

async function removeUpForgeInput(obs: OBSWebSocket): Promise<void> {
  await pruneUpForgeCaptureSources(obs)
}

/** Keep OBS's own message, and add its status code plus the scene and input involved. */
function captureSetupError(err: unknown, inputName: string): Error {
  const code = (err as { code?: unknown } | null)?.code
  const detail = [
    typeof code === 'number' && Number.isFinite(code) ? `OBS code ${code}` : null,
    `scene "${UPFORGE_SCENE_NAME}"`,
    `input "${inputName}"`,
  ].filter(Boolean).join('; ')
  return Object.assign(new Error(`${describeObsError(err)} (${detail})`, { cause: err }), { code })
}

const SCENE_ITEM_RETRY_MS = 250
const SCENE_ITEM_ATTEMPTS = 3

/**
 * Add the capture input to the UpForge scene. A just-created or just-updated input can be refused
 * for a moment ("Failed to create the scene item."), so retry a few times before giving up.
 */
async function ensureCaptureSceneItem(obs: OBSWebSocket, inputName: string): Promise<void> {
  let lastErr: unknown
  for (let attempt = 0; attempt < SCENE_ITEM_ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, SCENE_ITEM_RETRY_MS))
    const items = await obs.call('GetSceneItemList', { sceneName: UPFORGE_SCENE_NAME }) as {
      sceneItems?: { sourceName: string }[]
    }
    if (items.sceneItems?.some((item) => item.sourceName === inputName)) return
    try {
      await obs.call('CreateSceneItem', {
        sceneName: UPFORGE_SCENE_NAME,
        sourceName: inputName,
        sceneItemEnabled: true,
      })
      return
    } catch (err) {
      lastErr = err
    }
  }
  throw captureSetupError(lastErr, inputName)
}

/**
 * The existing input with our name will not join the scene (typically a removed copy OBS has not
 * released yet). Remove it by name and create a fresh one once OBS frees the name.
 */
async function replaceUnattachableInput(
  obs: OBSWebSocket,
  inputName: string,
  inputKind: string,
  inputSettings: Record<string, string | number | boolean>,
  sceneItemError: unknown,
): Promise<void> {
  log.warn('[OBS Setup] Capture input cannot join the scene — replacing it:', describeObsError(sceneItemError))
  await obs.call('RemoveInput', { inputName }).catch(() => { /* already removed */ })
  await createInputAfterRemovedCopy(obs, inputKind, inputSettings, (sceneItemError as { cause?: unknown }).cause ?? sceneItemError)
}

const isNameCollision = (err: unknown): boolean => /source already exists by that input name/i.test(describeObsError(err))

const REMOVED_INPUT_RETRY_MS = 250
const REMOVED_INPUT_RETRIES = 12

/**
 * OBS keeps a removed input's name taken until its last reference is released, and
 * refuses to add that removed source to a scene. Create a fresh input once the name frees.
 */
async function createInputAfterRemovedCopy(
  obs: OBSWebSocket,
  inputKind: string,
  inputSettings: Record<string, string | number | boolean>,
  sceneItemError: unknown,
): Promise<void> {
  for (let attempt = 0; attempt < REMOVED_INPUT_RETRIES; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, REMOVED_INPUT_RETRY_MS))
    try {
      await obs.call('CreateInput', {
        sceneName: UPFORGE_SCENE_NAME,
        inputName: UPFORGE_INPUT_NAME,
        inputKind,
        inputSettings: inputSettings as never,
        sceneItemEnabled: true,
      })
      // CreateInput adds the scene item itself; confirm it landed (retries if OBS was not ready).
      await ensureCaptureSceneItem(obs, UPFORGE_INPUT_NAME)
      return
    } catch (err) {
      if (!isNameCollision(err)) throw err instanceof Error && /\(OBS code|scene "/.test(err.message) ? err : captureSetupError(err, UPFORGE_INPUT_NAME)
    }
  }
  // OBS still holds the removed copy (for example while it unhooks a running game). Waiting
  // longer would delay the match start, so use a fresh UpForge capture name instead. Every
  // `UpForge Capture <n>` input counts as the UpForge capture, and the next idle setup puts the
  // canonical name back once OBS has let go of it.
  if (await createCaptureInputUnderFreshName(obs, inputKind, inputSettings)) return
  throw captureSetupError(sceneItemError, UPFORGE_INPUT_NAME)
}

const FRESH_INPUT_NAME_ATTEMPTS = 5

/** Create the capture input as `UpForge Capture <n>`; returns false if every name is taken. */
async function createCaptureInputUnderFreshName(
  obs: OBSWebSocket,
  inputKind: string,
  inputSettings: Record<string, string | number | boolean>,
): Promise<boolean> {
  const listed = new Set(await listUpForgeCaptureInputNames(obs).catch((): string[] => []))
  let tried = 0
  for (let n = 2; tried < FRESH_INPUT_NAME_ATTEMPTS && n < 100; n++) {
    const inputName = `${UPFORGE_INPUT_NAME} ${n}`
    if (listed.has(inputName)) continue
    tried++
    try {
      await obs.call('CreateInput', {
        sceneName: UPFORGE_SCENE_NAME,
        inputName,
        inputKind,
        inputSettings: inputSettings as never,
        sceneItemEnabled: true,
      })
    } catch (err) {
      if (isNameCollision(err)) continue
      throw err instanceof Error && /\(OBS code|scene "/.test(err.message) ? err : captureSetupError(err, inputName)
    }
    await ensureCaptureSceneItem(obs, inputName)
    log.warn('[OBS Setup] OBS still holds the old capture input — created', inputName, 'instead')
    return true
  }
  return false
}

const INPUT_RELEASE_POLL_MS = 150
const INPUT_RELEASE_POLLS = 4

async function waitForInputRemoved(obs: OBSWebSocket, inputName: string): Promise<boolean> {
  for (let i = 0; i < INPUT_RELEASE_POLLS; i++) {
    await new Promise((resolve) => setTimeout(resolve, INPUT_RELEASE_POLL_MS))
    const res = await obs.call('GetInputList') as { inputs?: { inputName?: string }[] }
    if (!(res.inputs ?? []).some((input) => input.inputName === inputName)) return true
  }
  return false
}

async function createOrReuseCaptureInput(
  obs: OBSWebSocket,
  inputKind: string,
  inputSettings: Record<string, string | number | boolean>,
): Promise<boolean> {
  try {
    await obs.call('CreateInput', {
      sceneName: UPFORGE_SCENE_NAME,
      inputName: UPFORGE_INPUT_NAME,
      inputKind,
      inputSettings: inputSettings as never,
      sceneItemEnabled: true,
    })
    return true
  } catch (err) {
    // Another connection may have created it, or RemoveInput may have left it
    // behind. Reuse only a compatible game/window capture, never a display input.
    if (!isNameCollision(err)) throw err
    if (await getInputKind(obs, UPFORGE_INPUT_NAME) !== inputKind) {
      // Our name, wrong (or unreadable) kind: never repurpose it. Remove it by name, then create
      // once OBS frees the name (it does so only when nothing holds the old input any more).
      await obs.call('RemoveInput', { inputName: UPFORGE_INPUT_NAME }).catch(() => { /* already removed */ })
      await waitForInputRemoved(obs, UPFORGE_INPUT_NAME)
      await createInputAfterRemovedCopy(obs, inputKind, inputSettings, err)
      log.info('[OBS Setup] Created capture input after OBS released the old one')
      return true
    }
    await obs.call('SetInputSettings', {
      inputName: UPFORGE_INPUT_NAME,
      inputSettings: inputSettings as never,
      overlay: true,
    })
    try {
      await ensureCaptureSceneItem(obs, UPFORGE_INPUT_NAME)
    } catch (itemErr) {
      await replaceUnattachableInput(obs, UPFORGE_INPUT_NAME, inputKind, inputSettings, itemErr)
      log.info('[OBS Setup] Created capture input after OBS released a removed copy')
      return true
    }
    log.info('[OBS Setup] Reused capture input after a source name collision')
    return false
  }
}

async function findUpForgeSceneItem(obs: OBSWebSocket): Promise<{
  sourceName: string
  sceneItemId: number
} | null> {
  const items = await obs.call('GetSceneItemList', { sceneName: UPFORGE_SCENE_NAME }) as {
    sceneItems?: { sourceName: string; sceneItemId: number }[]
  }
  const matches = (items.sceneItems ?? []).filter((i) => isUpForgeCaptureName(i.sourceName))
  if (!matches.length) return null
  const preferred = matches.find((i) => i.sourceName === UPFORGE_INPUT_NAME) ?? matches[matches.length - 1]
  return preferred ?? null
}

/**
 * Ensure capture source is game/window scoped — upgrades legacy monitor_capture scenes.
 */
const captureSetupQueues = new WeakMap<OBSWebSocket, Promise<void>>()

export async function ensureUpForgeCapture(
  obs: OBSWebSocket,
  game: string,
  options: EnsureUpForgeCaptureOptions = {},
): Promise<{ inputCreated: boolean; inputUpgraded: boolean; captureWindow: string }> {
  // Connection setup, game switching, and recording startup share this source.
  // Hold the queue across the read/remove/create sequence so they cannot race.
  const previous = captureSetupQueues.get(obs) ?? Promise.resolve()
  const operation = previous.then(() => ensureUpForgeCaptureSerial(obs, game, options))
  const settled = operation.then(() => {}, () => {})
  captureSetupQueues.set(obs, settled)
  try {
    return await operation
  } finally {
    if (captureSetupQueues.get(obs) === settled) captureSetupQueues.delete(obs)
  }
}

async function ensureUpForgeCaptureSerial(
  obs: OBSWebSocket,
  game: string,
  options: EnsureUpForgeCaptureOptions,
): Promise<{ inputCreated: boolean; inputUpgraded: boolean; captureWindow: string }> {
  const allowRecreate = options.allowRecreate !== false
  const captureWindow = options.windowOverride ?? await resolveObsCaptureWindow(game)
  const { inputKind, inputSettings } = getUpForgeCaptureConfig(game, captureWindow)
  let existingNames = await listUpForgeCaptureInputNames(obs)
  if (allowRecreate && (existingNames.length !== 1 || existingNames[0] !== UPFORGE_INPUT_NAME)) {
    if (existingNames.length > 0) {
      log.info('[OBS Setup] Cleaning', existingNames.length, 'stale UpForge capture source(s)')
      await pruneUpForgeCaptureSources(obs)
    }
    existingNames = []
  }
  const hasCanonical = existingNames.includes(UPFORGE_INPUT_NAME)
  const hasInput = hasCanonical || existingNames.length > 0

  if (hasInput && (!options.forceRecreate || !allowRecreate)) {
    const targetName = hasCanonical ? UPFORGE_INPUT_NAME : existingNames[existingNames.length - 1]!
    const kind = await getInputKind(obs, targetName)
    const currentWindow = await getCurrentCaptureWindow(obs, targetName)
    const windowChanged = currentWindow !== captureWindow

    if (kind === inputKind && (!windowChanged || !allowRecreate)) {
      await obs.call('SetInputSettings', {
        inputName: targetName,
        inputSettings: inputSettings as never,
        overlay: true,
      })
      if (allowRecreate) {
        try {
          await ensureCaptureSceneItem(obs, targetName)
        } catch (itemErr) {
          await replaceUnattachableInput(obs, targetName, inputKind, inputSettings, itemErr)
          log.info('[OBS Setup] Replaced capture input that could not join the scene for', game, '→', captureWindow)
          return { inputCreated: true, inputUpgraded: false, captureWindow }
        }
      }
      log.info('[OBS Setup] Updated capture target for', game, '→', captureWindow)
      return { inputCreated: false, inputUpgraded: false, captureWindow }
    }

    if (!allowRecreate) {
      log.warn(
        '[OBS Setup] Capture recreate blocked during hot session',
        kind !== inputKind ? `(kind ${kind} → ${inputKind})` : '(window change needs recreate)',
      )
      return { inputCreated: false, inputUpgraded: false, captureWindow }
    }
  }

  if (!allowRecreate) {
    log.warn('[OBS Setup] No capture input during hot session — skipping create')
    return { inputCreated: false, inputUpgraded: false, captureWindow }
  }

  if (options.forceRecreate || hasInput) {
    const kind = hasCanonical
      ? await getInputKind(obs, UPFORGE_INPUT_NAME)
      : existingNames.length
        ? await getInputKind(obs, existingNames[existingNames.length - 1]!)
        : null
    const inputUpgraded = !!kind
    if (kind && DESKTOP_CAPTURE_KINDS.has(kind)) {
      log.info('[OBS Setup] Upgrading desktop capture to', inputKind)
    } else if (options.forceRecreate || hasInput) {
      log.info('[OBS Setup] Recreating', inputKind, 'for', game)
    }
    await removeUpForgeInput(obs)
    const inputCreated = await createOrReuseCaptureInput(obs, inputKind, inputSettings)
    log.info('[OBS Setup] Configured', inputKind, 'for', game, '→', captureWindow)
    return { inputCreated, inputUpgraded: inputCreated && inputUpgraded, captureWindow }
  }

  const inputCreated = await createOrReuseCaptureInput(obs, inputKind, inputSettings)
  log.info('[OBS Setup] Configured', inputKind, 'for', game, '→', captureWindow)
  return { inputCreated, inputUpgraded: false, captureWindow }
}

/** Scale the capture source to fill the OBS canvas (same as Transform → Fit to screen). */
export async function fitUpForgeCaptureToCanvas(obs: OBSWebSocket): Promise<void> {
  try {
    const item = await findUpForgeSceneItem(obs)
    if (!item) return

    const items = await obs.call('GetSceneItemList', { sceneName: UPFORGE_SCENE_NAME }) as {
      sceneItems?: { sourceName: string; sceneItemId: number }[]
    }
    for (const sceneItem of items.sceneItems ?? []) {
      if (!isUpForgeCaptureName(sceneItem.sourceName)) continue
      if (sceneItem.sceneItemId !== item.sceneItemId) {
        await obs.call('RemoveSceneItem', {
          sceneName: UPFORGE_SCENE_NAME,
          sceneItemId: sceneItem.sceneItemId,
        }).catch(() => { /* ignore */ })
      }
    }

    const freshItem = await findUpForgeSceneItem(obs)
    if (!freshItem) return

    const video = await obs.call('GetVideoSettings') as {
      baseWidth?: number
      baseHeight?: number
    }
    const boundsWidth = video.baseWidth ?? 1920
    const boundsHeight = video.baseHeight ?? 1080
    if (boundsWidth < 1 || boundsHeight < 1) return

    await obs.call('SetSceneItemTransform', {
      sceneName: UPFORGE_SCENE_NAME,
      sceneItemId: freshItem.sceneItemId,
      sceneItemTransform: {
        positionX: 0,
        positionY: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        alignment: 5,
        // SCALE_INNER = full game view (letterbox if needed). SCALE_OUTER crops edges and
        // can zoom HUD when capture dimensions settle late after the loading screen.
        boundsType: 'OBS_BOUNDS_SCALE_INNER',
        boundsAlignment: 0,
        boundsWidth,
        boundsHeight,
        cropTop: 0,
        cropRight: 0,
        cropBottom: 0,
        cropLeft: 0,
      },
    })
    log.info('[OBS Setup] Fit capture to canvas', boundsWidth, '×', boundsHeight)
  } catch (err) {
    if (isBenignObsWebSocketError(err)) {
      log.debug('[OBS Setup] fitUpForgeCaptureToCanvas skipped stale scene item')
      return
    }
    log.warn('[OBS Setup] fitUpForgeCaptureToCanvas failed:', err instanceof Error ? err.message : err)
  }
}

/** OBS needs a moment after retargeting before source dimensions are stable — refit again. */
export async function refitCaptureWithSettle(
  obs: OBSWebSocket,
  delaysMs: number[] = [600, 1800, 4000],
): Promise<void> {
  await fitUpForgeCaptureToCanvas(obs)
  for (const delayMs of delaysMs) {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    await fitUpForgeCaptureToCanvas(obs)
  }
}

export type ObsSceneSwitchOptions = {
  /** When false, update capture on the UpForge scene but leave the streamer's active scene alone. */
  switchScene?: boolean
  /** When false, skip profile writes (recording format, replay buffer) — the player's profile is active. */
  writeProfile?: boolean
  forceRecreate?: boolean
  /** When false, never RemoveInput/CreateInput — prefer SetInputSettings in-place. Default true. */
  allowRecreate?: boolean
  /** Refit after short delays so capture resolution matches the new game window. */
  refitAfterSettle?: boolean
}

/** Re-target capture to the active game window right before recording starts. */
export async function retargetUpForgeCapture(
  obs: OBSWebSocket,
  game: string,
  options: ObsSceneSwitchOptions = {},
): Promise<{ captureWindow: string }> {
  const capture = await ensureUpForgeCapture(obs, game, {
    forceRecreate: options.forceRecreate,
    allowRecreate: options.allowRecreate,
  })
  if (options.switchScene !== false) {
    await obs.call('SetCurrentProgramScene', { sceneName: UPFORGE_SCENE_NAME }).catch(() => { /* non-fatal */ })
  }
  if (options.refitAfterSettle) {
    await refitCaptureWithSettle(obs)
  } else {
    await fitUpForgeCaptureToCanvas(obs)
  }
  return { captureWindow: capture.captureWindow }
}

export async function setupUpForgeScene(
  obs: OBSWebSocket,
  game = 'valorant',
  options: ObsSceneSwitchOptions = {},
): Promise<ObsSetupResult> {
  let sceneCreated = false
  let inputCreated = false
  let inputUpgraded = false
  let captureWindow: string | undefined
  let sceneIdentity: ObsSceneIdentity | undefined

  try {
    const sceneList = await obs.call('GetSceneList') as unknown as { scenes?: { sceneName: string }[] }
    const hasScene = sceneList.scenes?.some((s) => s.sceneName === UPFORGE_SCENE_NAME) ?? false

    if (!hasScene) {
      await obs.call('CreateScene', { sceneName: UPFORGE_SCENE_NAME })
      sceneCreated = true
      log.info('[OBS Setup] Created scene:', UPFORGE_SCENE_NAME)
    }
    sceneIdentity = await getUpForgeSceneIdentity(obs) ?? undefined

    const capture = await ensureUpForgeCapture(obs, game, {
      forceRecreate: options.forceRecreate,
      allowRecreate: options.allowRecreate,
    })
    inputCreated = capture.inputCreated
    inputUpgraded = capture.inputUpgraded
    captureWindow = capture.captureWindow

    if (options.switchScene !== false) {
      await obs.call('SetCurrentProgramScene', { sceneName: UPFORGE_SCENE_NAME })
    }

    await fitUpForgeCaptureToCanvas(obs)
    sceneIdentity = await getUpForgeSceneIdentity(obs) ?? sceneIdentity

    if (options.writeProfile !== false) {
      try {
        const versionInfo = await obs.call('GetVersion') as { obsVersion?: string }
        await applyCrashSafeObsRecFormat(obs, versionInfo.obsVersion)
      } catch {
        await applyCrashSafeObsRecFormat(obs, null)
      }

      const profileParams: Array<[string, string, string]> = [
        ['SimpleOutput', 'ReplayBufferEnable', 'true'],
      ]
      for (const [parameterCategory, parameterName, parameterValue] of profileParams) {
        await obs.call('SetProfileParameter', {
          parameterCategory,
          parameterName,
          parameterValue,
        }).catch(() => { /* profile layout varies — non-fatal */ })
      }
    }

    return { ok: true, sceneCreated, inputCreated, inputUpgraded, captureWindow, sceneIdentity }
  } catch (err) {
    const msg = describeObsError(err)
    log.warn('[OBS Setup] setupUpForgeScene failed:', msg)
    return { ok: false, sceneCreated, inputCreated, inputUpgraded, captureWindow, sceneIdentity, error: msg }
  }
}
