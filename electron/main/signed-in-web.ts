/**
 * Signed-in upforge.gg pages open in the app's signed-in web window, not the logged-out system
 * browser (UXQ1225-C07). The web shell carries the player's session, so there is no login form for
 * a page about themselves. Public pages, sign-in pages, Stripe and anything else keep opening in
 * the browser, and the browser is the fallback when the shell can't open.
 */
import type { BrowserWindow } from 'electron'
import { openExternalSafe } from './shell-open'
import { isSafeExternalUrl } from './renderer-trust'

const GAMES = '(?:valorant|cs2|lol|deadlock)'

/** Pages that only make sense signed in. Allowlist: a public page never moves into the shell. */
const SIGNED_IN_PATHS: RegExp[] = [
  /^\/team\/?$/,
  /^\/profile(?:\/.*)?$/,
  /^\/dashboard\/?$/,
  /^\/settings(?:\/.*)?$/,
  /^\/account(?:\/.*)?$/,
  /^\/my-coaches\/?$/,
  /^\/weekly-goals\/?$/,
  /^\/improvement-roadmap\/?$/,
  /^\/skill-profile\/?$/,
  /^\/progress\/?$/,
  new RegExp(`^\\/${GAMES}\\/(?:analyze|history|playstyle)\\/?$`),
  new RegExp(`^\\/${GAMES}\\/results\\/[A-Za-z0-9_-]{1,64}\\/?$`),
]

function hostsFor(frontendBase: string): string[] {
  const hosts = ['upforge.gg', 'www.upforge.gg']
  try { hosts.push(new URL(frontendBase).hostname) } catch { /* default hosts only */ }
  return hosts
}

/** The path (with query and hash) to open in the web shell, or null to leave the URL alone. */
export function signedInWebPath(url: string, frontendBase: string): string | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  if (!hostsFor(frontendBase).includes(u.hostname)) return null
  // http only for a local-dev frontend that is itself http.
  const local = u.protocol === 'http:' && (() => {
    try { const b = new URL(frontendBase); return b.protocol === 'http:' && b.hostname === u.hostname } catch { return false }
  })()
  if (u.protocol !== 'https:' && !local) return null
  if (!SIGNED_IN_PATHS.some(re => re.test(u.pathname))) return null
  return `${u.pathname}${u.search}${u.hash}`
}

export type SignedInOpener = (path: string, parent: BrowserWindow | null) => Promise<boolean>

let opener: SignedInOpener | null = null

/** Set once at startup: opens a path in the web shell when signed in; false = could not. */
export function setSignedInWebOpener(fn: SignedInOpener | null): void {
  opener = fn
}

/**
 * Open an upforge.gg link: signed-in pages in the web shell, everything else (or a failed shell)
 * in the system browser. Same result shape as openExternalSafe.
 */
export async function openUpforgeLink(
  url: string,
  frontendBase: string,
  parent: BrowserWindow | null = null,
  external: (url: string) => Promise<{ ok: boolean; error?: string }> = openExternalSafe,
): Promise<{ ok: boolean; error?: string }> {
  const path = opener ? signedInWebPath(url, frontendBase) : null
  if (path && opener && await opener(path, parent).catch(() => false)) return { ok: true }
  let devHost: string[] = []
  try { devHost = [new URL(frontendBase).hostname] } catch { /* https only */ }
  if (!isSafeExternalUrl(url, devHost)) return { ok: false, error: 'Blocked URL' }
  return external(url)
}
