import { OPEN_AI_COACHING } from '../../../lib/analyse-labels'
import type { AnalysisItem, PendingRecording } from '../../../env.d.ts'

export interface MatchRowSummary {
  /** 'win' | 'loss' only when the match data says so; null otherwise (never guessed). */
  result: 'win' | 'loss' | null
  /** "9–13" from the ally/enemy final score, or null. */
  score: string | null
  /** "11/18/3", or null when stats are missing. */
  kda: string | null
}

type RowAnalysis = Pick<AnalysisItem, 'won' | 'rounds_won' | 'rounds_lost' | 'kills' | 'deaths' | 'assists'>

/**
 * Real result data for a row: the recording's own match timeline first, then the server's analysis of
 * the same match (joined by analysis id) for rows whose timeline has no score (e.g. analysed cloud rows).
 */
export function matchRowSummary(rec: Pick<PendingRecording, 'timeline'>, analysis?: RowAnalysis | null): MatchRowSummary {
  const t = rec.timeline
  const fs = t?.finalScore
  const st = t?.finalStats
  const num = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
  let score = fs && num(fs.allyScore) && num(fs.enemyScore) ? `${fs.allyScore}–${fs.enemyScore}` : null
  let result: MatchRowSummary['result'] = null
  if (typeof st?.won === 'boolean') result = st.won ? 'win' : 'loss'
  else if (fs && fs.allyScore !== fs.enemyScore) result = fs.allyScore > fs.enemyScore ? 'win' : 'loss'
  let kda = st && [st.kills, st.deaths, st.assists].every(num) ? `${st.kills}/${st.deaths}/${st.assists}` : null
  if (analysis) {
    if (!score && num(analysis.rounds_won) && num(analysis.rounds_lost)) score = `${analysis.rounds_won}–${analysis.rounds_lost}`
    if (!result && typeof analysis.won === 'boolean') result = analysis.won ? 'win' : 'loss'
    if (!kda && [analysis.kills, analysis.deaths, analysis.assists].every(num)) kda = `${analysis.kills}/${analysis.deaths}/${analysis.assists}`
  }
  return { result, score, kda }
}

/** Where the full video can be watched, in plain words (players couldn't tell "Cloud" from "On this PC"). */
export function storageLine(hasLocalFile: boolean, inCloud: boolean): string {
  if (hasLocalFile && inCloud) return 'Video on this PC and in cloud'
  if (hasLocalFile) return 'Video on this PC'
  if (inCloud) return 'Video in cloud'
  return ''
}

/** "Footage expired on 12 Dec": auto-delete removed the video after its warnings; the match stays. */
export function footageExpiredLine(expiredAt: number | null | undefined): string | null {
  if (!expiredAt) return null
  return `Footage expired on ${new Date(expiredAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
}

/** One status line ("Analysed · Video in cloud"); a bare "Cloud" status is replaced by the storage words. */
export function rowStatusText(status: string, hasLocalFile: boolean, inCloud: boolean): string {
  const storage = storageLine(hasLocalFile, inCloud)
  const keepStatus = !(storage && status.trim().toLowerCase() === 'cloud')
  return [keepStatus ? status : '', storage].filter(Boolean).join(' · ')
}

const ANALYSIS_WORDS: Record<string, string> = {
  Analysed: 'Analysed',
  Analysing: 'Analysing',
  Uploading: 'Uploading',
  Failed: 'Analysis failed',
  Paused: 'Stats sync paused',
  Syncing: 'Syncing match data',
}

/**
 * The row's state as two separate facts, the same shape on every row: where the video is, then the
 * analysis ("Video on this PC · Not analysed", "Video in cloud · Analysed", "No video · Analysed").
 * `badge` is recordingStatusBadge(rec).label.
 */
export function rowStateLine(badge: string, hasLocalFile: boolean, inCloud: boolean, expiredAt?: number | null): string {
  const capture = storageLine(hasLocalFile, inCloud) || footageExpiredLine(expiredAt) || 'No video'
  return `${capture} · ${ANALYSIS_WORDS[badge] ?? 'Not analysed'}`
}

/**
 * The state line split into its two facts, one per line, so the narrow status column never truncates
 * ("Video on this PC · Not …" on every row).
 */
export function rowStateParts(line: string): string[] {
  return line.split(' · ').map(p => p.trim()).filter(Boolean)
}

/**
 * What a row that needs the player must have done, said plainly ("To do: Get AI coaching"). The Action
 * required filter used to list rows that looked the same as All. null when nothing is needed.
 */
export function rowTodoLine(actionLabel: string | null): string | null {
  return actionLabel ? `To do: ${actionLabel}` : null
}

/** "Deletes from this PC in 3 days" for a local-only recording auto-delete will remove, or null. */
export function localExpiryLine(localExpiresAt: number | null | undefined, now = Date.now()): string | null {
  if (!localExpiresAt) return null
  const days = Math.ceil((localExpiresAt - now) / (24 * 60 * 60 * 1000))
  if (days <= 1) return 'Deletes from this PC within a day'
  return `Deletes from this PC in ${days} days`
}

/** "Just now", "12m ago", "3h ago", "2d ago", then a short date. */
export function relativeTime(ms: number, now = Date.now()): string {
  if (!ms) return ''
  const mins = Math.round((now - ms) / 60_000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

/**
 * The ONE quiet storage line under the Matches/Clips header:
 * "30 recordings · 36.10 GB cloud storage used" (+ "· 2.1 GB on this PC" only when there is some).
 * When the list also holds matches that were not recorded, `recorded` says how many were:
 * "79 matches · 61 recorded · …". Cloud storage is account-wide, so it is named as such.
 */
export function storageSummary(opts: { count: number; noun: [string, string]; recorded?: number | null; withVideo?: number | null; localBytes?: string | null; cloudUsed?: string | null; cloudCapacity?: string | null; full?: boolean }): string {
  const parts = [`${opts.count} ${opts.count === 1 ? opts.noun[0] : opts.noun[1]}`]
  if (opts.recorded != null) parts.push(`${opts.recorded} recorded`)
  if (opts.withVideo != null) parts.push(`${opts.withVideo} with video`)
  if (opts.localBytes) parts.push(`${opts.localBytes} on this PC`)
  if (opts.full) parts.push('cloud storage full')
  else if (opts.cloudUsed) parts.push(`${opts.cloudUsed}${opts.cloudCapacity ? ` of ${opts.cloudCapacity}` : ''} cloud storage used`)
  return parts.join(' · ')
}

/**
 * The row's one cloud line (status column): a countdown that opens "Keep it in the cloud",
 * "Save to cloud" for a match only on this PC, or "Full video no longer stored". null = nothing to add.
 * `line` comes from `retentionLine(parseRetention(rec.cloudFile?.retention))`.
 */
export type RowCloudAction =
  | { kind: 'keep'; text: string; warn: boolean; detail: string | null }
  | { kind: 'save'; text: string }
  | { kind: 'saving'; text: string }
  | { kind: 'removed'; text: string }
export function rowCloudAction(
  rec: Pick<PendingRecording, 'hasLocalFile' | 'archiveId' | 'cloudUploaded' | 'pipelineStatus' | 'pipelineArchiveOnly'> & { cloudOnly?: boolean },
  line: import('../../../lib/cloud-retention').RetentionLine | null,
): RowCloudAction | null {
  // A keep time (no removal date yet) is said softly, with the action in the same line.
  if (line?.keepTime) return { kind: 'keep', text: `${line.text} · Keep it in the cloud`, warn: false, detail: line.detail }
  if (line?.countdown) return { kind: 'keep', text: line.text, warn: line.tone === 'warn', detail: line.detail }
  // Removed with a copy on this PC: the PC copy still plays, so the row stays quiet.
  if (line?.removed) return rec.hasLocalFile ? null : { kind: 'removed', text: line.text }
  const inCloud = !!rec.archiveId || !!rec.cloudUploaded || !!rec.cloudOnly
  // The save runs in the app, not the page: the row keeps saying so after you navigate away.
  if (rec.pipelineArchiveOnly && !inCloud) return { kind: 'saving', text: 'Saving to cloud…' }
  if (rec.hasLocalFile && !inCloud && !rec.pipelineStatus) return { kind: 'save', text: 'Save to cloud' }
  return null
}

/**
 * The row's main button. A match the AI has coached says so ("AI coaching") so players can find
 * what the coach said; a recording without coaching stays "Review" (timeline) or "Watch" (video only).
 */
export function rowOpenAction(rec: { analysisId?: number | null; cloudOnly?: boolean }, opts: { unavailable: boolean; timeline: boolean }): {
  label: string; icon: 'notes' | 'map' | 'play'; ai: boolean; title: string
} {
  if (!opts.unavailable && rec.analysisId != null) {
    return { label: OPEN_AI_COACHING, icon: 'notes', ai: true, title: 'Read what the AI coach said about this match' }
  }
  const review = opts.unavailable || rec.cloudOnly || opts.timeline
  return review
    ? { label: 'Open timeline', icon: 'map', ai: false, title: 'Open the match timeline (no AI coaching yet)' }
    : { label: 'Watch video', icon: 'play', ai: false, title: 'Watch the recording (no AI coaching yet)' }
}

/** The saving row's text from the live stage: "Compressing 34%" then "Uploading 12%". */
export function cloudSavingText(progress: { stage: 'preparing' | 'uploading'; percent: number | null } | null | undefined): string {
  if (!progress) return 'Saving to cloud…'
  const pct = progress.percent != null ? ` ${progress.percent}%` : '…'
  return progress.stage === 'preparing' ? `Compressing for cloud${pct}` : `Uploading to cloud${pct}`
}

/** Confirmation before a cloud save: the size and what happens first. */
export function cloudSaveConfirmText(
  plan: { sizeBytes: number; step: 'none' | 'remux' | 'compress'; uploadBytes: number | null },
  formatBytes: (n: number) => string,
): string {
  const size = formatBytes(plan.sizeBytes)
  if (plan.step === 'compress') {
    return `This recording is ${size}. UpForge compresses it first, which can take 10 minutes or more for a big file, then uploads the smaller copy. You can keep using the app while it runs.`
  }
  if (plan.step === 'remux') return `This recording is ${size}. UpForge converts it to MP4 first (usually under a minute), then uploads it.`
  return `UpForge uploads ${formatBytes(plan.uploadBytes ?? plan.sizeBytes)} to your cloud storage.`
}
