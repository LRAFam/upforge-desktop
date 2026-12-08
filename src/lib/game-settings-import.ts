/**
 * game-settings-import.ts
 * Reads a player's own game settings files (text in, numbers out) for Settings › Trainer › "Import from your game".
 * Pure: no Node or Electron imports, so the main process (which finds and reads the files) and tests share it.
 * Only the numbers below ever leave this module: the raw file text is never kept, shown or sent anywhere.
 *
 * Valorant: <LOCALAPPDATA>\VALORANT\Saved\Config\<account>\Windows\RiotUserSettings.ini. The game keeps settings on
 * the player's Riot account and writes this file as the local copy, leaving out values still at the default.
 * CS2: <Steam>\userdata\<account>\730\local\cfg\cs2_user_convars_0_slot0.vcfg (Valve KeyValues text).
 * Deadlock: <Steam>\userdata\<account>\1422450\local\cfg\user_convars_0_slot0.vcfg (same format).
 */
import { CROSSHAIR_PALETTE_HEX, DEFAULT_CROSSHAIR, type CrosshairSettings } from './crosshair'

export type ImportGame = 'valorant' | 'cs2' | 'deadlock'

/** What was read from one game's file. A null value was not in the file. */
export interface ImportedGameSettings {
  game: ImportGame
  sensitivity: number | null
  /** Valorant Scoped Sensitivity Multiplier (snipers). Missing in the file = the game default 1. */
  scopedMultiplier: number | null
  /** Valorant ADS Sensitivity Multiplier (rifle zoom). Read for display only: no drill zooms a rifle yet. */
  adsMultiplier: number | null
  crosshair: CrosshairSettings | null
  crosshairName: string | null
  /** Short plain lines about anything read differently (e.g. CS2 m_yaw folded into sensitivity). */
  notes: string[]
}

/** One game's settings as found on this PC (electron/main/game-settings-scan.ts). */
export interface FoundGameSettings extends ImportedGameSettings {
  /** When the game last wrote the file (ISO), so the player can tell if it is current. */
  savedAt: string | null
  /** Accounts with a settings file on this PC; the newest one is read. */
  accounts: number
}

/** Valorant and CS2 accept sensitivities in these ranges; anything else is a damaged file. */
const SENS_MIN = 0.001
const SENS_MAX = 100

function finite(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

/** Stored as 32-bit floats (0.34 → 0.340000), so keep 4 decimals. */
function tidy(n: number): number {
  return Math.round(n * 10000) / 10000
}

function sensOrNull(v: unknown): number | null {
  const n = finite(v)
  return n !== null && n >= SENS_MIN && n <= SENS_MAX ? tidy(n) : null
}

function multiplierOrNull(v: unknown): number | null {
  const n = finite(v)
  return n !== null && n > 0 && n <= 10 ? tidy(n) : null
}

// ── Valorant ──────────────────────────────────────────────────────────────────

/** `EAresFloatSettingName::MouseSensitivity=0.4` → { MouseSensitivity: '0.4' } (the setting-type prefix dropped). */
export function parseRiotUserSettings(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('[') || line.startsWith(';')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    const name = key.includes('::') ? key.slice(key.lastIndexOf('::') + 2) : key
    out[name] = line.slice(eq + 1).trim()
  }
  return out
}

/** Valorant's colour slots as RGB → the same UpForge swatch the crosshair-code reader picks (crosshair.ts). */
const VALORANT_SLOT_RGB: Record<string, number> = {
  FFFFFF: 0, // white
  '00FF00': 1, // green
  FFFF00: 2, // yellow
  '00FFFF': 3, // cyan
  FF00FF: 4, // pink
  FF0000: 5, // red
}
const CUSTOM_COLOR_INDEX = 6

function hex2(n: unknown): string | null {
  const v = finite(n)
  if (v === null) return null
  return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0').toUpperCase()
}

function rgbHex(c: unknown): string | null {
  if (!c || typeof c !== 'object') return null
  const o = c as Record<string, unknown>
  const r = hex2(o.r ?? o.R), g = hex2(o.g ?? o.G), b = hex2(o.b ?? o.B)
  return r && g && b ? r + g + b : null
}

/** `(R=255,G=0,B=0,A=255)` (older flat keys) → 'FF0000'. */
function unrealColorHex(v: string | undefined): string | null {
  if (!v) return null
  const pick = (k: string) => new RegExp(`${k}=(\\d+)`, 'i').exec(v)?.[1]
  return rgbHex({ r: pick('R'), g: pick('G'), b: pick('B') })
}

function applyColor(s: CrosshairSettings, hex: string | null): void {
  if (!hex) return
  const slot = VALORANT_SLOT_RGB[hex]
  if (slot !== undefined) { s.colorIndex = slot; return }
  const swatch = CROSSHAIR_PALETTE_HEX.findIndex(h => h.slice(1).toUpperCase() === hex)
  if (swatch >= 0) { s.colorIndex = swatch; return }
  s.colorIndex = CUSTOM_COLOR_INDEX
  s.customColor = hex
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** Valorant's own defaults for a value the file leaves out (as the code reader in crosshair.ts uses). */
const VAL = {
  outline: true, outlineThickness: 1, outlineOpacity: 0.5,
  dot: false, dotSize: 2, dotOpacity: 1,
  inner: { show: true, thickness: 2, length: 6, offset: 3, opacity: 0.8 },
  outer: { show: true, thickness: 2, length: 2, offset: 10, opacity: 0.35 },
}

interface Lines { show: boolean; thickness: number; length: number; offset: number; opacity: number }
interface ValorantCrosshairValues {
  colorHex: string | null
  outline: boolean; outlineThickness: number; outlineOpacity: number
  dot: boolean; dotSize: number; dotOpacity: number
  inner: Lines; outer: Lines
}

function toCrosshair(v: ValorantCrosshairValues): CrosshairSettings {
  const s: CrosshairSettings = { ...DEFAULT_CROSSHAIR }
  applyColor(s, v.colorHex)
  s.shadowShow = v.outline && v.outlineOpacity > 0
  s.outlineThickness = clamp(v.outlineThickness, 1, 6)
  s.outlineOpacity = clamp(v.outlineOpacity, 0, 1)
  s.dotShow = v.dot
  s.dotSize = clamp(v.dotSize, 1, 6)
  s.dotOpacity = clamp(v.dotOpacity, 0, 1)
  s.innerShow = v.inner.show && v.inner.thickness > 0
  s.innerThickness = clamp(v.inner.thickness, 0, 10)
  s.innerLength = clamp(v.inner.length, 0, 20)
  s.innerOffset = clamp(v.inner.offset, 0, 20)
  s.innerOpacity = clamp(v.inner.opacity, 0, 1)
  s.outerShow = v.outer.show && v.outer.thickness > 0
  s.outerThickness = clamp(v.outer.thickness, 0, 10)
  s.outerLength = clamp(v.outer.length, 0, 10)
  s.outerOffset = clamp(v.outer.offset, 0, 40)
  s.outerOpacity = clamp(v.outer.opacity, 0, 1)
  return s
}

const num = (v: unknown, d: number) => finite(v) ?? d
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : typeof v === 'string' ? /^true$/i.test(v.trim()) : d)

function profileLines(o: unknown, d: typeof VAL.inner): Lines {
  const l = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>
  return {
    show: bool(l.bShowLines, d.show),
    thickness: num(l.lineThickness, d.thickness),
    length: num(l.lineLength, d.length),
    offset: num(l.lineOffset, d.offset),
    opacity: num(l.opacity, d.opacity),
  }
}

/** The ini value is a quoted JSON string holding JSON: unquote once, then parse. */
function parseProfileData(raw: string | undefined): { name: string | null; primary: Record<string, unknown> } | null {
  if (!raw) return null
  try {
    let v: unknown = raw
    if (raw.startsWith('"')) v = JSON.parse(raw)
    if (typeof v === 'string') v = JSON.parse(v)
    const data = v as { currentProfile?: unknown; profiles?: unknown }
    if (!Array.isArray(data.profiles) || data.profiles.length === 0) return null
    const i = finite(data.currentProfile) ?? 0
    const profile = (data.profiles[i] ?? data.profiles[0]) as Record<string, unknown>
    const primary = profile?.primary
    if (!primary || typeof primary !== 'object') return null
    return { name: typeof profile.profileName === 'string' && profile.profileName ? profile.profileName : null, primary: primary as Record<string, unknown> }
  } catch {
    return null
  }
}

function crosshairFromProfile(p: Record<string, unknown>): CrosshairSettings {
  const useCustom = bool(p.bUseCustomColor, false)
  return toCrosshair({
    colorHex: rgbHex(useCustom ? p.colorCustom : p.color),
    outline: bool(p.bHasOutline, VAL.outline),
    outlineThickness: num(p.outlineThickness, VAL.outlineThickness),
    outlineOpacity: num(p.outlineOpacity, VAL.outlineOpacity),
    dot: bool(p.bDisplayCenterDot, VAL.dot),
    dotSize: num(p.centerDotSize, VAL.dotSize),
    dotOpacity: num(p.centerDotOpacity, VAL.dotOpacity),
    inner: profileLines(p.innerLines, VAL.inner),
    outer: profileLines(p.outerLines, VAL.outer),
  })
}

/** Files from before crosshair profiles keep the crosshair as flat `Crosshair…` keys. */
function crosshairFromFlatKeys(k: Record<string, string>): CrosshairSettings | null {
  if (!Object.keys(k).some(key => key.startsWith('Crosshair') && key !== 'CrosshairProfileName')) return null
  return toCrosshair({
    colorHex: unrealColorHex(k.CrosshairColor),
    outline: bool(k.CrosshairHasOutline, VAL.outline),
    outlineThickness: num(k.CrosshairOutlineThickness, VAL.outlineThickness),
    outlineOpacity: num(k.CrosshairOutlineOpacity, VAL.outlineOpacity),
    dot: bool(k.CrosshairDisplayCenterDot, VAL.dot),
    dotSize: num(k.CrosshairCenterDotSize, VAL.dotSize),
    dotOpacity: num(k.CrosshairCenterDotOpacity, VAL.dotOpacity),
    inner: {
      show: bool(k.CrosshairInnerLinesShowLines, VAL.inner.show),
      thickness: num(k.CrosshairInnerLinesLineThickness, VAL.inner.thickness),
      length: num(k.CrosshairInnerLinesLineLength, VAL.inner.length),
      offset: num(k.CrosshairInnerLinesLineOffset, VAL.inner.offset),
      opacity: num(k.CrosshairInnerLinesOpacity, VAL.inner.opacity),
    },
    outer: {
      show: bool(k.CrosshairOuterLinesShowLines, VAL.outer.show),
      thickness: num(k.CrosshairOuterLinesLineThickness, VAL.outer.thickness),
      length: num(k.CrosshairOuterLinesLineLength, VAL.outer.length),
      offset: num(k.CrosshairOuterLinesLineOffset, VAL.outer.offset),
      opacity: num(k.CrosshairOuterLinesOpacity, VAL.outer.opacity),
    },
  })
}

/** Sensitivity, multipliers and the crosshair in use from a RiotUserSettings.ini's text. */
export function readValorantSettings(text: string): ImportedGameSettings {
  const k = parseRiotUserSettings(text)
  const notes: string[] = []
  const sensitivity = sensOrNull(k.MouseSensitivity)
  if (sensitivity === null) notes.push('Sensitivity is not in the file (Valorant leaves out values you never changed). Type it in.')
  const profile = parseProfileData(k.SavedCrosshairProfileData)
  const crosshair = profile ? crosshairFromProfile(profile.primary) : crosshairFromFlatKeys(k)
  return {
    game: 'valorant',
    sensitivity,
    // Not in the file = never changed from Valorant's default of 1.
    scopedMultiplier: k.MouseSensitivityZoomed === undefined ? 1 : multiplierOrNull(k.MouseSensitivityZoomed),
    adsMultiplier: k.MouseSensitivityADS === undefined ? 1 : multiplierOrNull(k.MouseSensitivityADS),
    crosshair,
    crosshairName: profile?.name ?? (k.CrosshairProfileName || null),
    notes,
  }
}

// ── CS2 / Deadlock ────────────────────────────────────────────────────────────

/** `"sensitivity"		"1.25"` pairs from a Valve .vcfg (KeyValues) file. Later duplicates win. */
export function parseVcfgConvars(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /^\s*"([^"]+)"\s+"([^"]*)"/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) out[m[1].toLowerCase()] = m[2]
  return out
}

/** Source's default yaw (degrees per count at sensitivity 1). */
const SOURCE_DEFAULT_YAW = 0.022

/** CS2 / Deadlock sensitivity from a user convars file. CS2's m_yaw, when changed, is folded into the sensitivity. */
export function readValveSettings(text: string, game: 'cs2' | 'deadlock'): ImportedGameSettings {
  const c = parseVcfgConvars(text)
  const notes: string[] = []
  let sensitivity = sensOrNull(c.sensitivity)
  const yaw = finite(c.m_yaw)
  if (game === 'cs2' && sensitivity !== null && yaw !== null && yaw > 0 && Math.abs(yaw - SOURCE_DEFAULT_YAW) > 1e-6) {
    sensitivity = sensOrNull(sensitivity * yaw / SOURCE_DEFAULT_YAW)
    notes.push(`Your m_yaw is ${yaw}, not 0.022, so the sensitivity shown turns the same as yours.`)
  }
  if (sensitivity === null) notes.push('Sensitivity is not in the file. Type it in.')
  return { game, sensitivity, scopedMultiplier: null, adsMultiplier: null, crosshair: null, crosshairName: null, notes }
}
