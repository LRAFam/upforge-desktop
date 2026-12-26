import { app } from 'electron'
import { exec, spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { promisify } from 'util'
import log from 'electron-log'
import { rememberValveDemo } from './cs2-match-key'
import {
  downloadValveDemoArchive,
  type ValveDemoDownloadProgressHandler,
} from './valve-demo-download'
import {
  CMsgGCCStrike15_v2_MatchListSchema,
  fromBinary,
  type CMsgGCCStrike15_v2_MatchList,
} from 'csgo-protobuf'
import { getCs2ValveDemoDownloadDir } from './cs2-demo-dirs'
import {
  describeValveCandidates,
  pickValveMatchForSession,
  valveListHasMovedPast,
  valveMatchFromProtobuf,
  type ValveMatchSummary,
} from './cs2-valve-match'

const execAsync = promisify(exec)
const IS_WIN = process.platform === 'win32'

const BOILER_EXIT = {
  Success: 0,
  Error: 1,
  InvalidArgs: 2,
  CommunicationFailure: 3,
  AlreadyConnected: 4,
  SteamRestartRequired: 5,
  SteamNotRunningOrLoggedIn: 6,
  UserNotLoggedIn: 7,
  NoMatchesFound: 8,
  WriteFileFailure: 9,
} as const

/**
 * Why a Valve demo fetch did not produce a file. The retry policy (cs2-demo-retrieval.ts) uses this
 * to decide whether trying again can help: `no_match` is Steam's answer for this account, not a
 * network blip, so it must not be retried every few seconds.
 */
export type ValveDemoFailureCode =
  | 'unsupported'
  | 'steam_offline'
  | 'no_cs2_dir'
  | 'cs2_running'
  | 'gc_failed'
  | 'no_match'
  /** Steam lists later matches but not this one — it never will. No automatic retry. */
  | 'not_listed'
  | 'download_failed'
  /** The demo is on disk but the bundled parser cannot read it (e.g. a CS2 update changed the format). No retry. */
  | 'demo_unreadable'

export type ValveDemoDownloadResult =
  | { ok: true; demoPath: string; match: ValveMatchSummary }
  | { ok: false; error: string; code?: ValveDemoFailureCode }

/** A boiler/GC failure with the code the retry policy needs. */
class ValveDemoError extends Error {
  constructor(message: string, readonly code: ValveDemoFailureCode) {
    super(message)
  }
}

export const CS2_DEMO_NO_MATCH_MESSAGE =
  'Steam has not returned this match\'s demo. Download it in CS2 (Watch → Your Matches), then attach the .dem file.'

function boilerPlatformDir(): string {
  if (process.platform === 'win32') return 'win32-x64'
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64'
  }
  return 'linux-x64'
}

function resolveBoilerWritterExe(): string {
  const platformDir = boilerPlatformDir()
  const exeName = process.platform === 'win32' ? 'boiler-writter.exe' : 'boiler-writter'
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'boiler-writter', platformDir, exeName)
  }
  return path.join(
    app.getAppPath(),
    'node_modules',
    '@akiver',
    'boiler-writter',
    'dist',
    'bin',
    platformDir,
    exeName,
  )
}

/**
 * Steam's GC lookup shares CS2's Steam session, so the demo cannot be fetched while CS2 runs.
 * Shown in the post-game window and on the match card while the game is still open.
 */
export const CS2_RUNNING_DEMO_MESSAGE =
  'Coaching starts when you close CS2: Steam only sends the match demo once the game is closed. Between matches, download it in CS2 (Watch → Your Matches) and attach it.'

async function isSteamRunning(): Promise<boolean> {
  if (!IS_WIN) return false
  try {
    const { stdout } = await execAsync('tasklist /fi "IMAGENAME eq steam.exe" /fo csv /nh', {
      windowsHide: true,
      timeout: 5000,
    })
    return stdout.toLowerCase().includes('steam.exe')
  } catch {
    return false
  }
}

async function ensureCs2Closed(): Promise<void> {
  if (!IS_WIN) return
  const { stdout } = await execAsync('tasklist /fi "IMAGENAME eq cs2.exe" /fo csv /nh', {
    windowsHide: true,
    timeout: 5000,
  })
  if (stdout.toLowerCase().includes('cs2.exe')) {
    throw new ValveDemoError(CS2_RUNNING_DEMO_MESSAGE, 'cs2_running')
  }
}

function boilerExitMessage(code: number): string {
  switch (code) {
    case BOILER_EXIT.SteamNotRunningOrLoggedIn:
      return 'Open Steam and sign in to allow demo retrieval.'
    case BOILER_EXIT.UserNotLoggedIn:
      return 'No Steam account is logged in.'
    case BOILER_EXIT.SteamRestartRequired:
      return 'Steam needs a restart before UpForge can fetch CS2 demos.'
    case BOILER_EXIT.AlreadyConnected:
      return CS2_RUNNING_DEMO_MESSAGE
    case BOILER_EXIT.CommunicationFailure:
      return 'Could not reach the CS2 Game Coordinator. Check your Steam connection.'
    case BOILER_EXIT.NoMatchesFound:
      return 'No recent Valve matchmaking matches found on this Steam account.'
    default:
      return `Steam demo lookup failed (code ${code}).`
  }
}

function boilerExitCode(code: number): ValveDemoFailureCode {
  switch (code) {
    case BOILER_EXIT.SteamNotRunningOrLoggedIn:
    case BOILER_EXIT.UserNotLoggedIn:
      return 'steam_offline'
    case BOILER_EXIT.AlreadyConnected:
      return 'cs2_running'
    case BOILER_EXIT.NoMatchesFound:
      return 'no_match'
    default:
      return 'gc_failed'
  }
}

async function fetchRecentValveMatchesFromGc(): Promise<CMsgGCCStrike15_v2_MatchList> {
  const exe = resolveBoilerWritterExe()
  if (!fs.existsSync(exe)) {
    throw new Error('Demo downloader binary is missing from this build.')
  }

  const infoPath = path.join(app.getPath('temp'), `upforge-matches-${Date.now()}.info`)
  await ensureCs2Closed()

  return new Promise((resolve, reject) => {
    const child = spawn(exe, [infoPath], {
      windowsHide: true,
      cwd: path.dirname(exe),
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      reject(new Error('Steam demo lookup timed out. Check that Steam is online.'))
      child.kill()
      cleanup()
    }, 30_000)
    const cleanup = () => {
      clearTimeout(timer)
      fs.unlink(infoPath, () => {})
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      if (text.startsWith('STEAMID:')) {
        log.info('[CS2ValveDemo] Steam account', text.slice(8).trim())
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString().trim()
      if (text) log.info('[CS2ValveDemo] boiler:', text)
    })

    child.on('error', (err) => { cleanup(); reject(err) })

    child.on('exit', (code) => {
      clearTimeout(timer)
      if (timedOut) { cleanup(); return }
      void (async () => {
        if (code !== BOILER_EXIT.Success) {
          cleanup()
          const exit = code ?? BOILER_EXIT.Error
          reject(new ValveDemoError(boilerExitMessage(exit), boilerExitCode(exit)))
          return
        }
        if (!fs.existsSync(infoPath)) {
          reject(new Error('Steam returned no match list.'))
          return
        }
        try {
          const bytes = new Uint8Array(fs.readFileSync(infoPath))
          fs.unlink(infoPath, () => {})
          resolve(fromBinary(CMsgGCCStrike15_v2_MatchListSchema, bytes))
        } catch (parseErr) {
          cleanup()
          reject(parseErr instanceof Error ? parseErr : new Error(String(parseErr)))
        }
      })()
    })
  })
}

export async function listRecentValveMatches(): Promise<ValveMatchSummary[]> {
  const list = await fetchRecentValveMatchesFromGc()
  return list.matches
    .map((m) => valveMatchFromProtobuf(m))
    .filter((m): m is ValveMatchSummary => m !== null)
}

/**
 * Download the best-matching Valve MM demo for a session via Steam Game Coordinator.
 * Requires Steam running + logged in on Windows.
 */
export async function downloadCs2ValveDemoForSession(opts: {
  matchSessionStartMs: number
  gsiMap?: string | null
  customReplayDir?: string
  onProgress?: ValveDemoDownloadProgressHandler
}): Promise<ValveDemoDownloadResult> {
  if (!IS_WIN) {
    return { ok: false, error: 'Valve demo download is only supported on Windows.', code: 'unsupported' }
  }

  if (!(await isSteamRunning())) {
    return { ok: false, error: 'Open Steam and sign in to allow demo retrieval.', code: 'steam_offline' }
  }

  const downloadDir = await getCs2ValveDemoDownloadDir(opts.customReplayDir)
  if (!downloadDir) {
    return { ok: false, error: 'CS2 install folder not found.', code: 'no_cs2_dir' }
  }
  fs.mkdirSync(downloadDir, { recursive: true })

  let matches: ValveMatchSummary[]
  try {
    opts.onProgress?.({ phase: 'gc_lookup', bytesDone: 0, bytesTotal: null, pct: null })
    matches = await listRecentValveMatches()
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const code = err instanceof ValveDemoError ? err.code : 'gc_failed'
    log.warn('[CS2ValveDemo] GC fetch failed:', code, message)
    return { ok: false, error: code === 'no_match' ? CS2_DEMO_NO_MATCH_MESSAGE : message, code }
  }

  const match = pickValveMatchForSession(matches, opts.matchSessionStartMs, opts.gsiMap)
  if (!match) {
    // Evidence for the next log: how far each listed match is from this session (no ids, no names).
    log.info('[CS2ValveDemo] No single match for session', describeValveCandidates(matches, opts.matchSessionStartMs, opts.gsiMap))
    const code = valveListHasMovedPast(matches, opts.matchSessionStartMs) ? 'not_listed' : 'no_match'
    return { ok: false, error: CS2_DEMO_NO_MATCH_MESSAGE, code }
  }

  return downloadValveMatchDemo(match, downloadDir, opts.onProgress)
}

/** Download one GC-listed match's demo into `downloadDir` (kept if it is already there). */
async function downloadValveMatchDemo(
  match: ValveMatchSummary,
  downloadDir: string,
  onProgress?: ValveDemoDownloadProgressHandler,
): Promise<ValveDemoDownloadResult> {
  const demoPath = path.join(downloadDir, `${match.fileName}.dem`)
  rememberValveDemo(demoPath, match.matchId)
  if (fs.existsSync(demoPath)) {
    return { ok: true, demoPath, match }
  }

  try {
    log.info('[CS2ValveDemo] Downloading', match.demoUrl, '→', demoPath)
    await downloadValveDemoArchive(match.demoUrl, demoPath, onProgress)
    return { ok: true, demoPath, match }
  } catch (err) {
    const message = err instanceof Error && err.name === 'TimeoutError'
      ? 'Demo download timed out. Check your connection and try again.'
      : err instanceof Error ? err.message : String(err)
    log.warn('[CS2ValveDemo] Download failed:', message)
    try { fs.unlinkSync(`${demoPath}.part`) } catch { /* ignore */ }
    try { fs.unlinkSync(demoPath) } catch { /* ignore */ }
    return { ok: false, error: message, code: 'download_failed' }
  }
}

/**
 * The account's recent Valve matchmaking matches (newest demos Steam still serves), with no
 * recorded session needed. Used by the first-run import (cs2-recent-demo-import.ts).
 */
export async function listRecentValveMatchesForImport(): Promise<
  { ok: true; matches: ValveMatchSummary[] } | { ok: false; code: ValveDemoFailureCode; error: string }
> {
  if (!IS_WIN) return { ok: false, error: 'Valve demo download is only supported on Windows.', code: 'unsupported' }
  if (!(await isSteamRunning())) return { ok: false, error: 'Open Steam and sign in to allow demo retrieval.', code: 'steam_offline' }
  try {
    return { ok: true, matches: await listRecentValveMatches() }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const code = err instanceof ValveDemoError ? err.code : 'gc_failed'
    // boiler's NoMatchesFound: the account has no recent MM matches — nothing to import, not an error.
    if (code === 'no_match') return { ok: true, matches: [] }
    log.warn('[CS2ValveDemo] GC list for import failed:', code, message)
    return { ok: false, error: message, code }
  }
}

/** Download a listed match's demo into the CS2 replay folder (first-run import). */
export async function downloadValveMatchDemoForImport(
  match: ValveMatchSummary,
  customReplayDir?: string,
  onProgress?: ValveDemoDownloadProgressHandler,
): Promise<ValveDemoDownloadResult> {
  if (!IS_WIN) return { ok: false, error: 'Valve demo download is only supported on Windows.', code: 'unsupported' }
  const downloadDir = await getCs2ValveDemoDownloadDir(customReplayDir)
  if (!downloadDir) return { ok: false, error: 'CS2 install folder not found.', code: 'no_cs2_dir' }
  fs.mkdirSync(downloadDir, { recursive: true })
  return downloadValveMatchDemo(match, downloadDir, onProgress)
}
