import { APP_VERSION } from './app-version'
/**
 * Error reporter for the Electron main process.
 * Captures uncaught exceptions and unhandled rejections,
 * then POSTs them to the UpForge API for monitoring.
 *
 * Also exports reportError() for manual reporting throughout the codebase.
 */

import { app } from 'electron'
import log from 'electron-log'
import { showAppNotification } from './app-notifications'
import type { AuthManager } from './auth-manager'
import { isBenignObsWebSocketError } from './obs-errors'
import { redactSensitiveString, redactSensitiveValue } from './error-redaction'
import { recentErrorActivity } from './error-activity'
import { ERROR_REPORTING_KEY } from './error-reporting-key'
import { getApiBaseUrl } from './api-base'
import { isDiskFullError } from './disk-space'

const API_URL = getApiBaseUrl()
const ERROR_KEY = ERROR_REPORTING_KEY

// Session-level deduplication
const reportedThisSession = new Set<string>()

let _authManager: AuthManager | null = null

export function initErrorReporter(authManager: AuthManager): void {
  _authManager = authManager
}

function reportingDisabled(): boolean {
  // Packaged self-tests (CI) must never post to the production API.
  return process.env['UPFORGE_SELFTEST'] === '1'
}

async function postReport(body: Record<string, unknown>): Promise<void> {
  if (reportingDisabled()) return
  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)
    const response = await fetch(`${API_URL}/api/errors`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(ERROR_KEY ? { 'X-Error-Key': ERROR_KEY } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    clearTimeout(timeout)
    if (!response.ok) {
      log.warn(
        `[ErrorReporter] API rejected report (${response.status}) — ` +
        `${ERROR_KEY ? 'check ERROR_REPORTING_KEY' : 'VITE_ERROR_REPORTING_KEY missing at build time'}`,
      )
    }
  } catch (err) {
    log.debug('[ErrorReporter] Failed to POST error report:', err)
  }
}

/**
 * Low-volume diagnostics (e.g. `[MainLag]`). Unlike reportError it sends no user id/email/name
 * and skips session dedupe: callers rate-limit (see diagnostic-reporter.ts).
 */
export async function reportDiagnostic(payload: {
  message: string
  component: string
  extra: Record<string, unknown>
}): Promise<void> {
  await postReport({
    platform: 'desktop',
    message: redactSensitiveString(payload.message).slice(0, 1000),
    component: payload.component.slice(0, 255),
    app_version: APP_VERSION,
    extra: {
      ...(redactSensitiveValue(payload.extra) as Record<string, unknown>),
      electron: process.versions.electron,
    },
  })
}

export async function reportError(payload: {
  message: string
  stack?: string
  component?: string
  extra?: Record<string, unknown>
}): Promise<void> {
  const safeMessage = redactSensitiveString(payload.message)
  const dedupeKey = `${safeMessage}|${payload.component ?? ''}`
  if (reportedThisSession.has(dedupeKey)) return
  reportedThisSession.add(dedupeKey)

  const user = _authManager?.getUser() ?? null

  const body = {
    platform: 'desktop',
    message: safeMessage.slice(0, 1000),
    stack: payload.stack ? redactSensitiveString(payload.stack).slice(0, 5000) : undefined,
    component: payload.component,
    app_version: APP_VERSION,
    user_id: user?.id,
    user_email: user?.email,
    user_name: user?.name,
    extra: {
      ...(redactSensitiveValue(payload.extra) as Record<string, unknown> | undefined),
      recent_activity: recentErrorActivity(),
      os: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      node: process.versions.node,
    },
  }

  await postReport(body)
}

/** Plain-English storage action shown when a write fails because the drive is full. */
export const DISK_FULL_NOTICE = {
  title: 'UpForge — Drive Full',
  body: 'Your drive is full, so UpForge cannot save new files. Recordings already saved are kept. Free up space, or pick another drive in Settings → Recording.',
} as const

/** One toast per this window; the report goes once per session. */
export const DISK_FULL_NOTICE_COOLDOWN_MS = 10 * 60 * 1000

let lastDiskFullNoticeAt: number | null = null
let diskFullReported = false
let diskFullAction: (() => void) | null = null

/** Main sets this to open Settings → Recording when the player clicks the drive-full notice. */
export function setDiskFullAction(action: (() => void) | null): void {
  diskFullAction = action
}

/** Tests only. */
export function resetDiskFullStateForTests(): void {
  lastDiskFullNoticeAt = null
  diskFullReported = false
  diskFullAction = null
  reportedThisSession.clear()
}

/** Coarse writer category for intake — the full path is redacted, the extension is not personal. */
function diskFullWriterHint(error: unknown): { syscall: string | null; writer: string } {
  const err = error as NodeJS.ErrnoException | null
  const syscall = typeof err?.syscall === 'string' ? err.syscall : null
  const path = typeof err?.path === 'string' ? err.path : ''
  const ext = /\.([A-Za-z0-9]{1,8})$/.exec(path)?.[1]?.toLowerCase() ?? null
  let writer = 'unknown'
  if (ext && ['mkv', 'mp4', 'mov', 'flv', 'ts', 'webm'].includes(ext)) writer = 'video'
  else if (ext === 'log') writer = 'log'
  else if (ext && ['json', 'tmp', 'db', 'sqlite'].includes(ext)) writer = 'app-data'
  else if (ext) writer = `other:${ext}`
  return { syscall, writer }
}

/**
 * A write failed because the drive is full. Never deletes anything: it tells the player
 * what to do (at most once per cooldown) and reports to error intake once per session.
 * The app keeps running — a full drive is not a crash.
 */
export function handleDiskFullError(
  error: unknown,
  source: string,
  options: { notify?: boolean; now?: number } = {},
): void {
  const now = options.now ?? Date.now()
  const notify = options.notify !== false
  if (notify && (lastDiskFullNoticeAt === null || now - lastDiskFullNoticeAt >= DISK_FULL_NOTICE_COOLDOWN_MS)) {
    lastDiskFullNoticeAt = now
    // Console only: the log file is on the same full drive, and a failing log write
    // must not raise another ENOSPC for this handler to log again.
    console.error(`[Main] Drive full (${source}):`, error instanceof Error ? error.message : String(error))
    try {
      showAppNotification({
        ...DISK_FULL_NOTICE,
        silent: true,
        // Shown once the match recording ends instead of over the game.
        deferWhileRecording: true,
        onClick: () => { try { diskFullAction?.() } catch { /* window gone */ } },
      })
    } catch { /* notifications not available */ }
  }
  if (diskFullReported) return
  diskFullReported = true
  const { syscall, writer } = diskFullWriterHint(error)
  void reportError({
    // Fixed text: the raw message can carry a path, which would split one problem into many reports.
    message: 'ENOSPC: no space left on device',
    stack: error instanceof Error ? error.stack : undefined,
    component: 'main:diskFull',
    extra: { source, syscall, writer, fatal: false },
  })
}

export function setupMainProcessErrorHandlers(authManager: AuthManager): void {
  initErrorReporter(authManager)

  process.on('uncaughtException', (error: Error) => {
    if (isDiskFullError(error)) {
      handleDiskFullError(error, 'main:uncaughtException')
      return
    }
    log.error('[Main] Uncaught exception:', error)

    reportError({
      message: error.message,
      stack: error.stack,
      component: 'main:uncaughtException',
      extra: { fatal: true },
    })
  })

  process.on('unhandledRejection', (reason: unknown) => {
    const error = reason instanceof Error ? reason : new Error(String(reason))
    if (isBenignObsWebSocketError(error)) {
      log.debug('[Main] Ignoring benign OBS WebSocket rejection:', error.message)
      return
    }
    // electron-updater can reject before latest.yml is uploaded to a new GitHub release
    if (
      (/latest\.yml/i.test(error.message) || /UpForge-Setup-.*\.exe/i.test(error.message))
      && /404|not found|cannot find|httperror|cannot download/i.test(error.message)
    ) {
      log.warn('[Main] Ignoring transient updater rejection:', error.message)
      return
    }
    if (isDiskFullError(error)) {
      handleDiskFullError(error, 'main:unhandledRejection')
      return
    }
    log.error('[Main] Unhandled rejection:', error)
    reportError({
      message: error.message,
      stack: error.stack,
      component: 'main:unhandledRejection',
    })
  })
}
