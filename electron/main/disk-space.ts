/** Refuse to start recording below this threshold. */
export const CRITICAL_FREE_DISK_BYTES = 500 * 1024 * 1024

/** Warn user — recordings may fail or truncate. */
export const LOW_FREE_DISK_BYTES = 2 * 1024 * 1024 * 1024

/** Softer warning before match start. */
export const WARN_FREE_DISK_BYTES = 5 * 1024 * 1024 * 1024

/**
 * Stop a running recording below this threshold so OBS can close the file cleanly
 * before the drive is completely full (a write that hits ENOSPC can leave a broken file).
 */
export const STOP_RECORDING_FREE_DISK_BYTES = 300 * 1024 * 1024

/**
 * Free bytes on the drive holding `dir`, or null when it cannot be measured.
 * A folder that does not exist yet (fresh install) is measured at its nearest existing parent.
 */
export async function getFreeDiskSpaceIfKnown(dir: string): Promise<number | null> {
  const { statfs } = await import('fs/promises')
  const { dirname } = await import('path')
  let target = dir
  for (let depth = 0; depth < 64; depth++) {
    try {
      const { bavail, bsize } = await statfs(target)
      const free = Number(bavail) * Number(bsize)
      return Number.isFinite(free) && free >= 0 ? free : null
    } catch (err) {
      const parent = dirname(target)
      if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT' || parent === target) return null
      target = parent
    }
  }
  return null
}

/** Free bytes, or 0 when unknown — start gates stay conservative. */
export async function getFreeDiskSpace(dir: string): Promise<number> {
  return (await getFreeDiskSpaceIfKnown(dir)) ?? 0
}

/** True for a Node/OBS "drive is full" error (ENOSPC, or Windows' ERROR_DISK_FULL text). */
export function isDiskFullError(error: unknown): boolean {
  if (!error) return false
  const code = (error as NodeJS.ErrnoException).code
  if (code === 'ENOSPC') return true
  const message = error instanceof Error ? error.message : String(error)
  return /\bENOSPC\b|no space left on device|not enough space on the disk|disk is full/i.test(message)
}

export function formatFreeDiskLabel(freeBytes: number): string {
  if (freeBytes < 1024 * 1024) return `${Math.max(0, Math.round(freeBytes / 1024))} KB free`
  if (freeBytes < 1024 * 1024 * 1024) return `${(freeBytes / (1024 * 1024)).toFixed(0)} MB free`
  return `${(freeBytes / (1024 ** 3)).toFixed(1)} GB free`
}
