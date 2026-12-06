/**
 * App-wide "your disk is filling up" warning. The local budget is only a guide, so the
 * warning is about the disk itself: free space divided by how fast recordings have been landing.
 * It never deletes anything; it points to Settings → Recording → Free up space.
 */

export const DISK_OUTLOOK_WARN_DAYS = 14
const LOW_FREE_BYTES = 2 * 1024 ** 3
const CRITICAL_FREE_BYTES = 500 * 1024 ** 2
const DAY_MS = 24 * 60 * 60 * 1000

export interface DiskOutlook {
  show: boolean
  tone: 'warn' | 'bad'
  /** Whole days until the disk is full at the recent pace; null when there is no recent pace. */
  daysLeft: number | null
  text: string
}

export function diskOutlook(
  opts: { freeBytes: number | null; bytesPerDay: number | null },
  formatBytes: (n: number) => string,
): DiskOutlook {
  const free = opts.freeBytes
  if (free == null || !Number.isFinite(free)) return { show: false, tone: 'warn', daysLeft: null, text: '' }
  const pace = opts.bytesPerDay != null && opts.bytesPerDay > 0 ? opts.bytesPerDay : null
  const daysLeft = pace ? Math.floor(free / pace) : null
  const low = free < LOW_FREE_BYTES
  const soon = daysLeft != null && daysLeft < DISK_OUTLOOK_WARN_DAYS
  if (!low && !soon) return { show: false, tone: 'warn', daysLeft, text: '' }
  const bad = free < CRITICAL_FREE_BYTES || (daysLeft != null && daysLeft <= 3)
  const freeText = `${formatBytes(free)} free`
  let text: string
  if (daysLeft != null && daysLeft < 1) text = `Your disk is nearly full (${freeText}). New recordings may be cut short.`
  else if (daysLeft != null && soon) {
    text = `Your disk fills up in about ${daysLeft} day${daysLeft === 1 ? '' : 's'} at your current pace (${freeText}, ~${formatBytes(pace!)} a day).`
  } else text = `Your disk is low on space (${freeText}). New recordings may be cut short.`
  return { show: true, tone: bad ? 'bad' : 'warn', daysLeft, text }
}

/** "Later" hides the warning for a day; a critical warning comes back sooner (after 2 hours). */
export function diskOutlookSnoozed(snoozedAt: number | null, tone: DiskOutlook['tone'], now = Date.now()): boolean {
  if (snoozedAt == null || !Number.isFinite(snoozedAt)) return false
  return now - snoozedAt < (tone === 'bad' ? 2 * 60 * 60 * 1000 : DAY_MS)
}

/** "1.2 GB" / "640 MB": the same units Settings → Recording uses. */
export function formatDiskBytes(bytes: number): string {
  if (bytes < 1024 ** 2) return `${Math.max(0, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(0)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}
