/**
 * game-settings-scan.ts
 * Finds the player's own Valorant / CS2 / Deadlock settings files on this PC and reads sensitivity, scoped
 * multiplier and crosshair from them (src/lib/game-settings-import.ts does the reading).
 *
 * Read-only: files are opened for reading only, never written, and only the parsed numbers go back to the
 * renderer. Nothing is sent to UpForge's servers; the player confirms before anything is saved.
 * No Riot API, Riot Client lockfile or sign-in is used: these are plain files the game writes.
 *
 * File access goes through ScanFs and the roots come from ScanRoots, so tests run on any OS against fixture folders.
 */
import fs from 'fs'
import path from 'path'
import { readValorantSettings, readValveSettings, type FoundGameSettings, type ImportedGameSettings } from '../../src/lib/game-settings-import'
import { getSteamPath } from './deadlock-paths'

export type { FoundGameSettings }

export interface ScanRoots {
  /** %LOCALAPPDATA% (holds VALORANT\Saved\Config). */
  localAppData: string | null
  /** Steam's install folder (holds userdata\<account>\<app>\local\cfg). */
  steamPath: string | null
}

export interface ScanFs {
  /** Entry names in a folder; [] when it cannot be read. */
  readdir(dir: string): string[]
  /** Modified time of a regular file, or null when there is none. */
  fileMtimeMs(file: string): number | null
  /** The file's text, or null when it cannot be read or is too big to be a settings file. */
  readText(file: string): string | null
}

/** Settings files are a few KB; refuse anything big rather than read it. */
const MAX_SETTINGS_BYTES = 4 * 1024 * 1024

export const nodeScanFs: ScanFs = {
  readdir(dir) {
    try { return fs.readdirSync(dir) } catch { return [] }
  },
  fileMtimeMs(file) {
    try {
      const st = fs.statSync(file)
      return st.isFile() ? st.mtimeMs : null
    } catch { return null }
  },
  readText(file) {
    try {
      if (fs.statSync(file).size > MAX_SETTINGS_BYTES) return null
      return fs.readFileSync(file, 'utf-8')
    } catch { return null }
  },
}

const CS2_APP_ID = '730'
const DEADLOCK_APP_ID = '1422450'
/** Machine-wide Valorant folders next to the per-account ones. */
const VALORANT_NON_ACCOUNT_DIRS = new Set(['windowsclient', 'crashreportclient', 'windows'])

/** Of the candidate files that exist, the one written last, and how many exist. */
function newest(candidates: string[], scanFs: ScanFs): { file: string; mtimeMs: number; count: number } | null {
  let best: { file: string; mtimeMs: number } | null = null
  let count = 0
  for (const file of candidates) {
    const mtimeMs = scanFs.fileMtimeMs(file)
    if (mtimeMs === null) continue
    count += 1
    if (!best || mtimeMs > best.mtimeMs) best = { file, mtimeMs }
  }
  return best ? { ...best, count } : null
}

function valorantCandidates(localAppData: string, scanFs: ScanFs): string[] {
  const config = path.join(localAppData, 'VALORANT', 'Saved', 'Config')
  return scanFs.readdir(config)
    .filter(name => !VALORANT_NON_ACCOUNT_DIRS.has(name.toLowerCase()))
    .map(name => path.join(config, name, 'Windows', 'RiotUserSettings.ini'))
}

function steamCandidates(steamPath: string, appId: string, fileNames: string[], scanFs: ScanFs): string[] {
  const userdata = path.join(steamPath, 'userdata')
  return scanFs.readdir(userdata)
    .filter(id => /^\d+$/.test(id) && id !== '0')
    .flatMap(id => fileNames.map(name => path.join(userdata, id, appId, 'local', 'cfg', name)))
}

/** Every game whose settings file was found, newest account each. Unreadable files are left out. */
export function scanGameSettings(roots: ScanRoots, scanFs: ScanFs = nodeScanFs): FoundGameSettings[] {
  const found: FoundGameSettings[] = []
  const read = (hit: ReturnType<typeof newest>, parse: (text: string) => ImportedGameSettings) => {
    if (!hit) return
    const text = scanFs.readText(hit.file)
    if (text === null) return
    found.push({ ...parse(text), savedAt: new Date(hit.mtimeMs).toISOString(), accounts: hit.count })
  }
  if (roots.localAppData) {
    read(newest(valorantCandidates(roots.localAppData, scanFs), scanFs), readValorantSettings)
  }
  if (roots.steamPath) {
    read(newest(steamCandidates(roots.steamPath, CS2_APP_ID, ['cs2_user_convars_0_slot0.vcfg'], scanFs), scanFs), t => readValveSettings(t, 'cs2'))
    read(
      newest(steamCandidates(roots.steamPath, DEADLOCK_APP_ID, ['user_convars_0_slot0.vcfg', 'citadel_user_convars_0_slot0.vcfg'], scanFs), scanFs),
      t => readValveSettings(t, 'deadlock'),
    )
  }
  return found
}

/** This PC's folders. Off Windows the games do not run, so there is nothing to find. */
export async function defaultScanRoots(): Promise<ScanRoots> {
  if (process.platform !== 'win32') return { localAppData: null, steamPath: null }
  return { localAppData: process.env.LOCALAPPDATA ?? null, steamPath: await getSteamPath() }
}
