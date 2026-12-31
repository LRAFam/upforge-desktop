<script setup lang="ts">
import { useAppointmentReportVisit } from '../../composables/useAppointmentReportVisit'
/**
 * Match report (v3): the free, data-only coaching page for one match. Opening it uses no credit.
 * Headline (result, score, what decided it) · facts · focus check · coach notes · next steps.
 * Valorant reads the stored report (match-report:get). League and Deadlock read facts the API
 * computes from cached match data (match-report:get-game); CS2 reads the recording's parsed demo.
 * Never generates an AI report on its own. Valorant: when this match was recorded, the page links
 * its rounds to the footage and offers video coaching, which the player starts (uses 1 analysis).
 */
import { useRecoveryReportVisit } from '../../composables/useRecoveryReportVisit'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import UfHeroBand from '../../components/v3/UfHeroBand.vue'
import UfButton from '../../components/v3/UfButton.vue'
import { practiceRouteFromReport } from '../../components/v3/practice/practice-v3'
import { focusMetricScenario } from '../../components/v3/practice/focus-drills'
import { useDrillRulebook } from '../../lib/drill-rulebook'
import UfSkeleton from '../../components/v3/UfSkeleton.vue'
import { formatMapLabel, getAgentImage, getMapImage } from '../../lib/valorant'
import { singleFlight } from '../../lib/single-flight'
import { matchReportView, reportPracticeMetric, valorantNotesPending, type MatchReportState } from '../../lib/match-report'
import {
  activeGameFocus, applyGameNotes, applyMatchChecks, cs2NotesFacts, withFocusStep, type GameNotesResult,
  cs2ReportView, deadlockReportView, lolReportView,
  type Cs2ReportTimeline, type DeadlockReportResponse, type LolReportResponse, type ReportGame,
} from '../../lib/match-report-games'
import { readCache, writeCache } from '../../lib/stale-cache'
import { createReportPoller, NOTES_PENDING, REPORT_RETRY } from '../../lib/report-poller'
import { coachNoteLine } from '../../lib/coach-note-line'
import UfRoundsLine from '../../components/v3/UfRoundsLine.vue'
import ScoreWhyV3 from '../../components/v3/score/ScoreWhyV3.vue'
import { matchScore, scoreToneColor } from '../../lib/upforge-score'
import { averageLine } from '../../lib/upforge-score-breakdown'
import { PRIMARY_GAME_ARTWORK } from '../../lib/games'
import MomentPlayerV3 from '../../components/v3/matchpage/MomentPlayerV3.vue'
import ThisMatchV3 from '../../components/v3/matchpage/ThisMatchV3.vue'
import RoundStripV3 from '../../components/v3/coach-flow/RoundStripV3.vue'
import DeadlockItemBuildV3 from '../../components/v3/games/DeadlockItemBuildV3.vue'
import LolLoadoutStrip from '../../components/v3/games/LolLoadoutStrip.vue'
import NumbersV3 from '../../components/v3/coach-flow/NumbersV3.vue'
import { numbersView, roundCells } from '../../components/v3/coach-flow/coach-visuals'
import { momentsLine, notesLine, type CoachAllowances, type LiveMoment, type LiveUpdate } from '../../lib/coach-allowances'
import type { PendingRecording, ProfileData } from '../../env.d.ts'
import {
  analysesUncapped, firstReportView, pickReportRecording, reportAllowanceLabel, reportVideoAction, reportVideoCopy, reportWatchQuery,
} from '../../lib/report-video'
import { hasAnalysisQuotaRemaining } from '../../lib/tier-features'
import { openAnalysisVodReview } from '../../lib/open-vod-review'
import { openUpgrade } from '../../lib/upgrade'
import { fetchPlanCatalogue, type PlanCatalogue } from '../../lib/plan-offer'
import { roundMoment, type WatchMoment } from '../../lib/watch-moment'
import { claimNotesCapOfferSlot, fetchPlusDailyNotes, notesCapOffer } from '../../lib/notes-cap-offer'
import { matchCheckLine, type FocusItem } from '../../lib/focuses'
import LineVerdictV3 from '../../components/v3/coach-notes/LineVerdictV3.vue'
import { evidenceLineKeys, lineFeedbackState, type LineVerdict } from '../../lib/report-line-feedback'
import DemoAttachPickerModal from '../../components/shared/DemoAttachPickerModal.vue'
import MakeGuideV3 from '../../components/v3/guides/MakeGuideV3.vue'
import { guideFocus } from '../../components/v3/guides/make-guide'

const route = useRoute()
const router = useRouter()
const matchId = computed(() => String(route.params.matchId ?? ''))
/** `?round=N`: the round the player came here for (a focus round from Coach). */
const askedRound = computed(() => { const n = Number(route.query.round); return Number.isInteger(n) && n > 0 ? n : null })
const game = computed<ReportGame>(() => {
  const g = route.query.game
  return g === 'lol' || g === 'deadlock' || g === 'cs2' ? g : 'valorant'
})
const state = ref<MatchReportState | null>(null)
/** CS2 only: the recording exists but its demo isn't parsed yet. */
const needsDemo = ref(false)

type Loaded = { ok: true; state: MatchReportState } | { ok: false; error: string }

async function fetchReport(g: ReportGame, id: string): Promise<Loaded | null> {
  if (g === 'cs2') {
    const t = await window.api?.recordings?.getTimeline?.(id).catch(() => null) as Cs2ReportTimeline | null | undefined
    if (!t) return { ok: false, error: 'not_found' }
    const view = cs2ReportView({ ...t, id })
    if (view) void loadNotes('cs2', id, cs2NotesFacts({ ...t, id }))
    return view ? { ok: true, state: { kind: 'ready', view } } : { ok: false, error: 'needs_demo' }
  }
  if (g === 'lol' || g === 'deadlock') {
    const res = await window.api?.app?.getGameMatchReport?.(g, id).catch(() => null)
    if (!res) return null
    if (!res.ok) return res
    const report = res.report as (LolReportResponse | DeadlockReportResponse) & GameNotesResult
    const base = g === 'lol' ? lolReportView(report as LolReportResponse) : deadlockReportView(report as DeadlockReportResponse)
    // Stored notes come with the report; otherwise ask for them after the facts are on screen.
    const view = report.notes ? applyGameNotes(base, report) : base
    if (!report.notes) void loadNotes(g, id, undefined)
    return { ok: true, state: { kind: 'ready', view } }
  }
  const res = await window.api?.app?.getMatchReport?.(id).catch(() => null)
  if (!res) return null
  if (res.ok) applyLineFeedback(id, res.report)
  if (res.ok && valorantNotesPending(res.report)) waitForValorantNotes(id)
  return res.ok ? { ok: true, state: { kind: 'ready', view: matchReportView(res.report) } } : res
}

/**
 * Valorant, the player's own report: "Helpful" / "Wrong fact" on each coaching line, only when the API
 * sends line_feedback.enabled. Keys match the API's (evidence.N counts the stored notes before blanks drop).
 */
const lineFb = ref<{ matchId: string; evidenceKeys: string[]; hasNextAction: boolean } | null>(null)
const lineVerdicts = ref<Record<string, LineVerdict>>({})
function applyLineFeedback(id: string, report: import('../../lib/match-report').MatchReportResponse): void {
  if (id !== matchId.value) return
  const fb = lineFeedbackState(report)
  lineFb.value = fb ? { matchId: id, evidenceKeys: evidenceLineKeys(report), hasNextAction: !!report.report?.notes?.next_action?.text?.trim() } : null
  lineVerdicts.value = fb ? { ...fb.verdicts } : {}
}
const lineFbOn = computed(() => game.value === 'valorant' && lineFb.value?.matchId === matchId.value)

/**
 * Valorant: the API stores the report with data-only notes and writes the AI notes in the background
 * (notes_status "pending"). Read the stored report again for ~2 minutes and swap the notes in once they're there.
 */
let valorantNotesAsk: (() => Promise<boolean>) | null = null
const valorantNotesPoller = createReportPoller(NOTES_PENDING, () => valorantNotesAsk?.() ?? Promise.resolve(true))
function waitForValorantNotes(id: string): void {
  valorantNotesAsk = async () => {
    const res = await window.api?.app?.getMatchReport?.(id).catch(() => null)
    if (id !== matchId.value || game.value !== 'valorant' || state.value?.kind !== 'ready') return true
    if (!res?.ok || valorantNotesPending(res.report)) return false
    const next = { kind: 'ready' as const, view: matchReportView(res.report) }
    state.value = next
    applyLineFeedback(id, res.report)
    writeCache(`match-report:valorant:${id}`, next)
    return true
  }
  valorantNotesPoller.start()
}

/**
 * AI coach notes arrive after the facts (one call, stored by the API, shared daily cap). The API queues
 * them and answers notes_status "pending" at first, so the page asks again for ~2 minutes until they're in.
 */
const notesLoading = ref(false)
let notesAsk: (() => Promise<boolean>) | null = null
const notesPoller = createReportPoller(NOTES_PENDING, () => notesAsk?.() ?? Promise.resolve(true))
const notesWaiting = computed(() => notesLoading.value || notesPoller.active.value)
/** The notes call failed, or the notes were still being written when the checks ran out. */
const notesFailed = ref(false)
let notesStillPending = false
let lastNotes: { g: 'lol' | 'deadlock' | 'cs2'; id: string; facts: unknown } | null = null
watch(notesWaiting, (waiting) => { if (!waiting && notesStillPending) notesFailed.value = true })
async function loadNotes(g: 'lol' | 'deadlock' | 'cs2', id: string, facts: unknown): Promise<void> {
  notesPoller.stop()
  notesFailed.value = false
  notesStillPending = false
  if (g === 'cs2' && !facts) return
  lastNotes = { g, id, facts }
  /** Returns true when there's nothing left to wait for. */
  const ask = async (): Promise<boolean> => {
    const res = await window.api?.app?.getGameMatchNotes?.(g, id, facts).catch(() => null)
    if (id !== matchId.value || g !== game.value || state.value?.kind !== 'ready') return true
    if (!res?.ok) {
      notesStillPending = false
      notesFailed.value = true
      return true
    }
    const pending = res.notes_status === 'pending' && !res.notes
    notesStillPending = pending
    // CS2 counts the match (and starts a first focus from it) on this call: read the focus again.
    if (g === 'cs2' && !cs2FocusReread) { cs2FocusReread = true; void loadGameFocus(g, id) }
    // This match's focus rows don't wait for the notes (CS2 counts the match on this call).
    if (pending) {
      state.value = { kind: 'ready', view: applyMatchChecks(state.value.view, res) }
      return false
    }
    const next = { kind: 'ready' as const, view: applyGameNotes(state.value.view, res as GameNotesResult) }
    state.value = next
    writeCache(`match-report:${g}:${id}`, next)
    return true
  }
  notesAsk = ask
  notesLoading.value = true
  const done = await ask()
  notesLoading.value = false
  if (!done && notesAsk === ask) notesPoller.start()
}
function retryNotes(): void {
  const n = lastNotes
  if (n && n.id === matchId.value && n.g === game.value) void loadNotes(n.g, n.id, n.facts)
}

/**
 * `quiet` re-checks (the "no report yet" poll) keep the page as it is instead of flashing the skeleton.
 * Returns true when there is nothing left to wait for (report ready, or a state polling can't fix).
 */
async function load(quiet = false): Promise<boolean> {
  const id = matchId.value
  const g = game.value
  const key = `match-report:${g}:${id}`
  if (!quiet) {
    reportPoller.stop()
    notesPoller.stop()
    valorantNotesPoller.stop()
    notesFailed.value = false
    notesStillPending = false
    const cached = readCache<MatchReportState>(key)
    state.value = cached?.value ?? null
    needsDemo.value = false
    lineFb.value = null
    lineVerdicts.value = {}
  }
  const res = await fetchReport(g, id)
  if (id !== matchId.value || g !== game.value) return true
  if (!res) { if (!state.value) state.value = { kind: 'error' } }
  else if (res.ok) {
    state.value = res.state
    writeCache(key, res.state)
  } else if (!state.value || state.value.kind !== 'ready') {
    needsDemo.value = res.error === 'needs_demo'
    state.value = res.error === 'not_found' || res.error === 'needs_demo' ? { kind: 'not_found' } : { kind: 'error' }
  }
  const waiting = canWaitForReport()
  if (!quiet && waiting) reportPoller.start()
  return !waiting
}
/** "No report yet" can fix itself (the API builds it, the demo gets parsed); a missing CS2 recording can't. */
function canWaitForReport(): boolean {
  return state.value?.kind === 'not_found' && !(game.value === 'cs2' && !needsDemo.value)
}

/**
 * CS2 "needs the demo": pick it right here (UXQ1225-B07). The report id is the recording id; the picker
 * pre-selects the auto-found demo, and the report reloads in place once it's attached.
 */
const demoPickerOpen = ref(false)
const demoRecording = ref<PendingRecording | null>(null)
watch([needsDemo, matchId], async ([needs, id]) => {
  if (!needs || game.value !== 'cs2') { demoRecording.value = null; return }
  const rows = await window.api?.recordings?.listAll?.().catch(() => []) ?? []
  if (id === matchId.value) demoRecording.value = rows.find(r => r.id === id) ?? null
})
function onDemoAttached(): void {
  demoPickerOpen.value = false
  void load()
}

const reportPoller = createReportPoller(REPORT_RETRY, () => load(true))
const reportChecking = reportPoller.active
function retry(): void { void load() }
onMounted(() => { void load() })
watch([matchId, game], () => { void load() })

/**
 * League / CS2 / Deadlock: the player's active focus and its number for the "Next game" list, as the
 * Valorant report lists its focus. The first ranked match in a game starts the first focus.
 */
const gameFocus = ref<FocusItem | null>(null)
let cs2FocusReread = false
let focusRead = 0
async function loadGameFocus(g: ReportGame, id: string): Promise<void> {
  const read = ++focusRead
  if (g === 'valorant') { gameFocus.value = null; return }
  const res = await window.api?.app?.listFocuses?.(g).catch(() => null)
  // Only the newest read counts (the re-read after a CS2 match counts must not lose to the first one).
  if (read !== focusRead || id !== matchId.value || g !== game.value) return
  gameFocus.value = activeGameFocus(res)
}
function resetGameFocus(): void {
  gameFocus.value = null
  cs2FocusReread = false
  void loadGameFocus(game.value, matchId.value)
}
onMounted(resetGameFocus)
watch([matchId, game], resetGameFocus)

/**
 * Valorant: when the match's recording is on this PC, its timeline (round summaries, every kill,
 * position snapshots) drives the visuals: rounds line, round strip and numbers. Otherwise the
 * report keeps its plain facts list.
 */
const localTimeline = ref<Record<string, unknown> | null>(null)
/** Valorant: this match's recording, when there is one. Drives the round links and the video coaching action. */
const recording = ref<PendingRecording | null>(null)
/** The recording lookup for this match has answered (straight away for games without one). */
const recordingChecked = ref(false)
let recordingAsk = 0
async function loadRecording(): Promise<PendingRecording[]> {
  const id = matchId.value
  const ask = ++recordingAsk
  if (game.value !== 'valorant' || !id) { recording.value = null; recordingChecked.value = true; return [] }
  const rows = await window.api?.recordings?.listAll?.().catch(() => []) ?? []
  // Only the latest answer counts: an older list arriving late must not undo a newer state.
  if (ask === recordingAsk && id === matchId.value && game.value === 'valorant') {
    recording.value = pickReportRecording(rows, id)
    recordingChecked.value = true
  }
  return rows
}
async function loadLocalTimeline(): Promise<void> {
  localTimeline.value = null
  recording.value = null
  recordingChecked.value = false
  if (game.value !== 'valorant' || !matchId.value) { recordingChecked.value = true; return }
  const id = matchId.value
  const rows = await loadRecording()
  const rec = rows.find(r => r.matchId === id)
  if (!rec) return
  const t = await window.api?.recordings?.getTimeline?.(rec.id).catch(() => null)
  if (id === matchId.value && t) localTimeline.value = t as unknown as Record<string, unknown>
}
onMounted(loadLocalTimeline)
watch([matchId, game], loadLocalTimeline)
const cells = computed(() => roundCells(localTimeline.value))
/** A round clicked on the strip: your death or first kill in it, in the pop-out. */
const watching = ref<WatchMoment | null>(null)
function watchMoment(round: number): void {
  const cell = cells.value.find(c => c.round === round)
  if (cell) watching.value = roundMoment(matchId.value, cell)
}
const numbers = computed(() => (cells.value.length ? numbersView(localTimeline.value) : null))

// Video coaching for this match (Valorant): the step up from the free report, started by the player.
const profileUser = ref<ProfileData['user'] | null>(readCache<ProfileData['user']>('sidebar:user')?.value ?? null)
// UXQ1225-D05: personal guides are written from Valorant stats, so the offer shows on Valorant reports only.
const guideTarget = computed<{ label: string; metric?: string } | null>(() => {
  if (game.value !== 'valorant') return null
  const v = view.value
  if (!v) return null
  if (v.focusChecks?.length) return guideFocus(v.focusChecks)
  return v.focusCheck ? { label: v.focusCheck.label } : null
})
const videoBusy = ref(false)
const videoError = ref<string | null>(null)
/** Recording the player just sent from here: holds "sending" until its row reports the upload. */
const startedId = ref<string | null>(null)
let startedTimer: ReturnType<typeof setTimeout> | null = null
function holdStarted(id: string | null): void {
  if (startedTimer) clearTimeout(startedTimer)
  startedTimer = null
  startedId.value = id
  // If nothing has moved after a minute, show what the recording really says again.
  if (id) startedTimer = setTimeout(() => { holdStarted(null); void loadRecording() }, 60_000)
}
const quotaLeft = computed<boolean | null>(() => {
  const u = profileUser.value
  return u ? hasAnalysisQuotaRemaining(u.analysis_stats, u.tier, u.is_admin) : null
})
const videoAction = computed(() => reportVideoAction(recording.value, {
  quotaLeft: quotaLeft.value,
  justStarted: !!recording.value && startedId.value === recording.value.id,
}))
const videoCopy = computed(() => reportVideoCopy(videoAction.value, reportAllowanceLabel(profileUser.value?.analysis_stats), analysesUncapped(profileUser.value?.analysis_stats)))
function trackReport(kind: 'opened' | 'video_clicked'): void {
  void window.api?.funnel?.trackMatchReport?.(kind, { game: game.value, video: videoAction.value.kind, ...(game.value === 'cs2' ? { result_id: matchId.value } : {}) })?.catch(() => {})
}
async function videoPress(): Promise<void> {
  const action = videoAction.value
  if (videoBusy.value) return
  videoError.value = null
  if (action.kind !== 'upgrade' && action.kind !== 'open' && action.kind !== 'start') return
  trackReport('video_clicked')
  if (action.kind === 'upgrade') { openUpgrade('match_report_video'); return }
  videoBusy.value = true
  try {
    if (action.kind === 'open') {
      const opened = await openAnalysisVodReview(router, action.analysisId, { source: 'match_report' }).catch(() => false)
      if (!opened) videoError.value = 'Couldn’t open the video coaching. Check your connection and try again.'
      return
    }
    // Opens the after-match window, which shows the upload and the coach's progress.
    const res = await window.api.recordings.analyse(action.recordingId).catch(() => null)
    if (!res || res.error) videoError.value = res?.error || 'Couldn’t start video coaching. Try again.'
    else holdStarted(action.recordingId)
    await loadRecording()
  } finally {
    videoBusy.value = false
  }
}
function watchRound(round: number): void {
  const query = reportWatchQuery(recording.value, round)
  if (query) router.push({ path: '/vod-review', query }).catch(() => {})
}
const canWatchRounds = computed(() => !!reportWatchQuery(recording.value, 1))
const stopVideoWatch: Array<() => void> = []
onMounted(() => {
  // The recording's state moves on its own (upload, analysis, a failure): keep the action current.
  // Single-flight: a burst of pushes runs one list fetch plus one follow-up, never a stack of them.
  const reloadOnUpdate = singleFlight(async () => { await loadRecording() })
  const off = window.api?.on?.('recordings:updated', () => { void reloadOnUpdate() })
  const offFailed = window.api?.on?.('dashboard:analysis-failed', () => { holdStarted(null); void loadRecording() })
  for (const stop of [off, offFailed]) if (typeof stop === 'function') stopVideoWatch.push(stop)
  void window.api?.profile?.get?.().then((p) => { if (p?.user) profileUser.value = p.user }).catch(() => {})
})
onBeforeUnmount(() => { holdStarted(null); stopVideoWatch.forEach(stop => stop()); valorantNotesPoller.stop() })
watch(matchId, () => { videoError.value = null; holdStarted(null) })

const notFoundText = computed(() => {
  if (needsDemo.value) return 'We\'re looking for this match\'s demo. Pick it here if it\'s already downloaded.'
  switch (game.value) {
    case 'lol': return 'Reports are made from your Riot match data for Ranked Solo/Duo, Flex and Normal Draft games on your linked League accounts.'
    case 'deadlock': return 'Reports are made from the match data Deadlock publishes a few minutes after the match. Link your Steam account in Settings if you haven’t.'
    case 'cs2': return 'This recording couldn’t be found on this PC.'
    default: return 'Reports are made from your Riot match a minute or two after it ends.'
  }
})

const view = computed(() => (state.value?.kind === 'ready' ? state.value.view : null))
const nextSteps = computed(() => {
  const v = view.value
  if (!v) return []
  return game.value === 'valorant' ? v.nextSteps : withFocusStep(v.nextSteps, gameFocus.value)
})
useRecoveryReportVisit(computed(() => view.value && game.value === 'valorant' && recordingChecked.value ? { result: 'match_report', result_id: matchId.value } : null))
useAppointmentReportVisit(computed(() => view.value && game.value === 'valorant' && recordingChecked.value ? { result: 'match_report', result_id: matchId.value } : null))
// One "opened" per match per app session, sent once the page knows what it offers for the recording.
watch([view, recordingChecked], () => {
  if (view.value && recordingChecked.value && firstReportView(game.value, matchId.value)) trackReport('opened')
})
/** Line under the headline about the coach note (Valorant notes come with the report, so never "loading"). */
const noteLine = computed(() => {
  const v = view.value
  if (!v) return null
  const otherGame = (v.game ?? 'valorant') !== 'valorant'
  return coachNoteLine({
    hasCoachNote: !!v.hasCoachNote,
    recurrence: !!v.recurrence,
    notesCapped: v.notesCapped,
    waiting: otherGame && notesWaiting.value,
    failed: otherGame && notesFailed.value,
  })
})
// Free player out of today's coach notes: one plain Plus line with live numbers, on one report a day.
const planCatalogue = ref<PlanCatalogue | null>(null)
const plusDailyNotes = ref<number | null>(null)
const capOfferSlot = ref(false)
const capOffer = computed(() => (noteLine.value === 'capped' && capOfferSlot.value
  ? notesCapOffer(profileUser.value, planCatalogue.value, plusDailyNotes.value)
  : null))
watch([noteLine, matchId, () => profileUser.value?.tier], () => {
  capOfferSlot.value = false
  if (noteLine.value !== 'capped' || !notesCapOffer(profileUser.value, null, null)) return
  let storage: Storage | null = null
  try { storage = window.localStorage } catch { storage = null }
  capOfferSlot.value = claimNotesCapOfferSlot(matchId.value, storage)
  if (capOfferSlot.value) {
    void fetchPlanCatalogue().then(c => { planCatalogue.value = c })
    void fetchPlusDailyNotes().then(n => { plusDailyNotes.value = n })
  }
}, { immediate: true })
function getPlusForNotes(): void {
  openUpgrade('match_report_notes_cap', { kind: 'plan', tier: 'plus' })
}
/** Stats-based UpForge score only: this report has no coach rating to fall back to. */
const ufScore = computed(() => {
  const s = matchScore({ upforge_score: view.value?.upforgeScore })
  return s?.kind === 'stats' ? s : null
})
/** "500 is average for Gold" / "… across all ranks": names the baseline the API actually used. */
const ufAverageLine = computed(() => averageLine(view.value?.upforgeScoreBreakdown?.baseline))
const resultWord = computed(() => (view.value?.result === 'win' ? 'Victory' : view.value?.result === 'loss' ? 'Defeat' : 'Match'))
const meta = computed(() => view.value?.metaLine
  ?? [view.value?.map ? formatMapLabel(view.value.map) : null, view.value?.agent].filter(Boolean).join(' · '))
const isValorant = computed(() => (view.value?.game ?? 'valorant') === 'valorant')
/** The band's one image: Valorant map; Deadlock hero art (API `hero_art`), else the game's key art. */
const bandArt = computed(() => {
  const v = view.value
  if (!v) return undefined
  if (isValorant.value) return v.map ? getMapImage(v.map) || undefined : undefined
  if (game.value === 'deadlock') return v.bandArt || PRIMARY_GAME_ARTWORK.deadlock
  return undefined
})

// After-match coach flow: key-moment reviews (video, within the allowance) + allowance lines.
const allowances = ref<CoachAllowances | null>(null)
const moments = ref<LiveMoment[]>([])
const flowState = ref<LiveUpdate['state'] | null>(null)
const shownMoments = computed(() => moments.value.filter(m => m.status === 'completed' && m.fixes.length > 0))
const pendingMoments = computed(() => moments.value.filter(m => m.status === 'queued' || m.status === 'processing').length
  || (flowState.value && ['planning', 'cutting', 'uploading', 'reviewing'].includes(flowState.value) ? 1 : 0))
const allowanceLines = computed(() => [notesLine(allowances.value?.notes), momentsLine(allowances.value?.key_moments)].filter((x): x is string => !!x))
function fixTitle(f: LiveMoment['fixes'][number]): string { return typeof f === 'string' ? f : (f.title ?? '') }
function fixDetail(f: LiveMoment['fixes'][number]): string { return typeof f === 'string' ? '' : (f.detail ?? '') }
function momentLabel(m: LiveMoment): string {
  const kind = m.kind === 'death' ? 'Your death' : m.kind === 'kill' ? 'Your kill' : 'Your decision'
  return `Round ${m.round_number} · ${kind}`
}
async function loadCoachFlow(): Promise<void> {
  const id = matchId.value
  allowances.value = await window.api?.coachFlow?.allowances?.().catch(() => null) ?? null
  if (game.value !== 'valorant') return
  const res = await window.api?.coachFlow?.moments?.(id).catch(() => null)
  if (res && id === matchId.value) moments.value = res.moments
}
let stopUpdates: (() => void) | null = null
onMounted(() => {
  void loadCoachFlow()
  stopUpdates = window.api?.coachFlow?.onUpdate?.((u) => {
    if (u.matchId !== matchId.value) return
    flowState.value = u.state
    if (u.moments.length) moments.value = u.moments
    if (u.state === 'done') void loadCoachFlow()
  }) ?? null
})
onBeforeUnmount(() => { stopUpdates?.(); reportPoller.stop(); notesPoller.stop() })
watch(matchId, () => { moments.value = []; flowState.value = null; void loadCoachFlow() })

// Practice opens on this report's drill ("Do this next"), not a generic page.
const rulebook = useDrillRulebook(typeof window === 'undefined' ? undefined : window.api?.trainer)
function practise(): void {
  const v = view.value
  router.push(practiceRouteFromReport(v?.drill ?? null, focusMetricScenario(reportPracticeMetric(v), rulebook.value))).catch(() => {})
}
function back(): void { if (window.history.length > 1) router.back(); else router.push('/dashboard').catch(() => {}) }
</script>

<template>
  <div class="mr3">
    <!-- First load: skeleton in the page's shape -->
    <template v-if="!state">
      <UfSkeleton :h="220" />
      <div class="mr3-body"><UfSkeleton :w="520" :h="28" /><UfSkeleton :lines="3" :w="420" /></div>
    </template>

    <div v-else-if="state.kind !== 'ready'" class="mr3-empty uf-rise">
      <span class="uf-label">Match review</span>
      <h1 class="uf-d3">{{ needsDemo ? 'This report needs the demo' : state.kind === 'not_found' ? 'No report for this match yet' : 'Couldn’t load this report' }}</h1>
      <p class="uf-t2">{{ state.kind === 'not_found' ? notFoundText : 'Check your connection and try again.' }}</p>
      <p v-if="reportChecking" class="uf-t4" aria-live="polite">Checking again every 30 seconds.</p>
      <div class="mr3-actions">
        <UfButton v-if="needsDemo && demoRecording" variant="primary" @click="demoPickerOpen = true">Attach demo</UfButton>
        <UfButton :variant="needsDemo && demoRecording ? 'secondary' : 'primary'" @click="retry">Try again</UfButton>
        <UfButton variant="secondary" @click="back">Back</UfButton>
      </div>
      <DemoAttachPickerModal
        v-if="needsDemo && demoRecording"
        :show="demoPickerOpen"
        :recording-id="demoRecording.id"
        :game="demoRecording.game"
        :map="demoRecording.map ?? null"
        :recorded-at="demoRecording.recordedAt"
        @close="demoPickerOpen = false"
        @attached="onDemoAttached"
      />
    </div>

    <template v-else-if="view">
      <UfHeroBand
        :art="bandArt"
        :art-position="game === 'deadlock' && view.bandArt ? 'center 22%' : undefined"
        :agent="isValorant && view.agent ? getAgentImage(view.agent) || undefined : undefined"
        :tone="view.result ?? 'none'"
        :result="resultWord"
        :meta="meta"
        :height="220"
      >
        <span v-if="view.score" class="uf-d2">{{ view.score }}</span>
        <template v-if="cells.length" #stats>
          <div class="mr3-hero-rounds"><UfRoundsLine :rounds="cells.map(c => ({ won: c.result === 'won', marked: c.marked }))" :height="22" /></div>
        </template>
        <template v-else-if="game === 'lol' && view.loadout" #stats>
          <LolLoadoutStrip :match="view.loadout" :size="28" />
        </template>
      </UfHeroBand>

      <div class="mr3-body uf-reveal">
        <button type="button" class="uf-link mr3-back" @click="back">← Back</button>

        <section class="mr3-coach">
          <span class="uf-label">{{ view.headlineLabel ?? 'What decided it' }}</span>
          <p v-if="view.headline" class="uf-t1">{{ view.headline }}<LineVerdictV3 v-if="lineFbOn" :match-id="matchId" line="headline" :verdict="lineVerdicts.headline" @update="lineVerdicts = $event" /></p>
          <p v-if="noteLine === 'recurrence' && view.recurrence" class="uf-t4 mr3-recur" :class="`mr3-recur--${view.recurrence.tone}`">{{ view.recurrence.text }}</p>
          <p v-else-if="noteLine === 'capped'" class="uf-t2">Today’s free coach notes are used. The facts below are still yours, and notes come back tomorrow.</p>
          <p v-if="capOffer" class="uf-t4 mr3-cap-offer">{{ capOffer.line }} <button type="button" class="uf-link" @click="getPlusForNotes">{{ capOffer.label }}</button></p>
          <p v-else-if="noteLine === 'loading'" class="uf-t4" aria-live="polite">Your coach is reading this match…</p>
          <p v-else-if="noteLine === 'failed'" class="uf-t2" aria-live="polite">The coach note didn’t load. <button type="button" class="uf-link" @click="retryNotes">Try again</button></p>
          <p v-else-if="noteLine === 'none'" class="uf-t2">No coach note for this match. The facts below come straight from your match data.</p>
          <p v-if="view.subline" class="uf-t2">{{ view.subline }}<LineVerdictV3 v-if="lineFbOn" :match-id="matchId" line="subline" :verdict="lineVerdicts.subline" @update="lineVerdicts = $event" /></p>
          <ul v-if="view.evidence?.length" class="mr3-evidence">
            <li v-for="(line, i) in view.evidence" :key="i" class="uf-t3">{{ line }}<LineVerdictV3 v-if="lineFbOn && lineFb?.evidenceKeys[i]" :match-id="matchId" :line="lineFb.evidenceKeys[i]" :verdict="lineVerdicts[lineFb.evidenceKeys[i]]" @update="lineVerdicts = $event" /></li>
          </ul>
          <p v-if="view.isAlt" class="uf-t4">Played on an alt account: coached, not counted for your focus.</p>
        </section>

        <section v-if="isValorant && (shownMoments.length || pendingMoments)" class="mr3-moments" aria-live="polite">
          <span class="uf-label">Key moments your coach watched</span>
          <article v-for="m in shownMoments" :key="m.id" class="mr3-moment uf-reveal">
            <p class="uf-t4">{{ momentLabel(m) }}</p>
            <p v-if="m.story" class="uf-t2">{{ m.story }}</p>
            <ol class="mr3-fixes">
              <li v-for="(f, i) in m.fixes" :key="i"><span class="uf-t3">{{ fixTitle(f) }}</span><span v-if="fixDetail(f)" class="uf-t4"> {{ fixDetail(f) }}</span></li>
            </ol>
          </article>
          <div v-if="pendingMoments" class="mr3-moment mr3-moment--pending">
            <UfSkeleton :lines="2" />
            <p class="uf-t4">Your coach is watching the key moments…</p>
          </div>
        </section>

        <section v-if="videoCopy" class="mr3-video" aria-live="polite">
          <span class="uf-label">Video coaching</span>
          <p class="uf-t2">{{ videoCopy.text }}</p>
          <UfButton v-if="videoCopy.button" :variant="videoAction.kind === 'open' ? 'secondary' : 'primary'" :disabled="videoBusy" @click="videoPress">{{ videoCopy.button }}</UfButton>
          <p v-if="videoError" class="uf-t4" role="alert">{{ videoError }}</p>
        </section>

        <ThisMatchV3 :key="`${game}:${matchId}`" :game="game" :match-id="game === 'cs2' ? null : matchId" :recording-id="game === 'cs2' ? matchId : null" />

        <DeadlockItemBuildV3 v-if="game === 'deadlock' && view.itemBuild !== undefined" :steps="view.itemBuild" />

        <p v-if="askedRound" class="uf-t3 mr3-asked" data-testid="report-asked-round">
          You opened round {{ askedRound }}.
          <button v-if="canWatchRounds" type="button" class="uf-link" @click="watchRound(askedRound)">Watch round {{ askedRound }} →</button>
        </p>
        <section v-if="cells.length" class="mr3-visual">
          <span class="uf-label">Your match, round by round</span>
          <RoundStripV3 :cells="cells" @select="watchMoment" />
          <p class="uf-t4" style="margin: 0">Click a round to watch it.</p>
          <MomentPlayerV3 :moment="watching" @close="watching = null" />
          <NumbersV3 v-if="numbers" :numbers="numbers" />
        </section>

        <div class="mr3-cols">
          <section v-if="!cells.length" class="mr3-facts">
            <span class="uf-label">The match</span>
            <dl>
              <div v-for="row in view.facts" :key="row.label" class="mr3-row">
                <dt class="uf-t4">{{ row.label }}</dt><dd class="uf-t3 uf-num">{{ row.value }}</dd>
              </div>
            </dl>
            <p v-if="!view.facts.length" class="uf-t4">No match facts were recorded.</p>
          </section>

          <section class="mr3-side">
            <div v-if="ufScore" class="mr3-focus">
              <span class="uf-label">UpForge score</span>
              <p class="mr3-uf"><span class="uf-d3 uf-num" :style="{ color: scoreToneColor(ufScore.tone) }">{{ ufScore.text }}</span><span class="uf-t4">{{ ufScore.label }} · {{ ufAverageLine }}</span></p>
              <ScoreWhyV3 v-if="view.upforgeScoreBreakdown" :score="ufScore.value" :breakdown="view.upforgeScoreBreakdown" />
            </div>
            <div v-if="view.focusChecks?.length" class="mr3-focus">
              <span class="uf-label">{{ view.focusChecks.length === 1 ? 'Your focus' : 'Your focuses' }}</span>
              <ul class="mr3-checks">
                <li v-for="(c, i) in view.focusChecks.map(matchCheckLine)" :key="i">
                  <span class="uf-t3">{{ c.label }}</span>
                  <span class="uf-t4">{{ c.detail }}</span>
                  <span class="uf-t4" :style="{ color: c.hit ? 'var(--uf-win)' : 'var(--uf-loss)' }">{{ c.hit ? 'On target this match' : 'Missed this match' }}</span>
                </li>
              </ul>
              <MakeGuideV3 v-if="guideTarget" :focus-area="guideTarget.label" :metric="guideTarget.metric" :tier="profileUser?.tier" />
            </div>
            <div v-else-if="view.focusCheck" class="mr3-focus">
              <span class="uf-label">Your focus</span>
              <p class="uf-t3">{{ view.focusCheck.label }}</p>
              <p class="uf-t4" :style="{ color: view.focusCheck.hit ? 'var(--uf-win)' : 'var(--uf-loss)' }">
                {{ view.focusCheck.hit ? 'On target this match' : 'Missed this match' }}
              </p>
              <MakeGuideV3 v-if="guideTarget" :focus-area="guideTarget.label" :tier="profileUser?.tier" />
            </div>
            <div v-if="view.positive" class="mr3-focus">
              <span class="uf-label">What went well</span>
              <p class="uf-t3">{{ view.positive }}<LineVerdictV3 v-if="lineFbOn" :match-id="matchId" line="positive" :verdict="lineVerdicts.positive" @update="lineVerdicts = $event" /></p>
            </div>
            <div v-if="nextSteps.length" class="mr3-next">
              <span class="uf-label">Next game</span>
              <ol>
                <li v-for="(step, i) in nextSteps" :key="i" class="uf-t3">{{ step.text }}<LineVerdictV3 v-if="lineFbOn && i === 0 && lineFb?.hasNextAction && !step.fromFocus" :match-id="matchId" line="next_action" :verdict="lineVerdicts.next_action" @update="lineVerdicts = $event" /></li>
              </ol>
              <p v-if="view.drill" class="uf-t3 mr3-drill">
                <span class="uf-t4">Drill</span> {{ view.drill.text }}<span v-if="view.drill.why" class="uf-t4"> · {{ view.drill.why }}</span><LineVerdictV3 v-if="lineFbOn" :match-id="matchId" line="drill" :verdict="lineVerdicts.drill" @update="lineVerdicts = $event" />
              </p>
              <UfButton v-if="view.drill || view.nextSteps.some(s => s.drillMetric)" variant="secondary" icon="practice" @click="practise">Practise this</UfButton>
            </div>
            <div v-if="view.enemyRead" class="mr3-focus">
              <span class="uf-label">How they played</span>
              <p class="uf-t3">{{ view.enemyRead }}<LineVerdictV3 v-if="lineFbOn" :match-id="matchId" line="enemy_read" :verdict="lineVerdicts.enemy_read" @update="lineVerdicts = $event" /></p>
            </div>
            <div v-if="view.watchRounds?.length" class="mr3-next">
              <span class="uf-label">Rounds to rewatch</span>
              <ul class="mr3-watch">
                <li v-for="w in view.watchRounds" :key="w.round">
                  <span class="uf-t3 uf-num">R{{ w.round }}</span>
                  <span class="uf-t4">{{ w.why }}</span>
                  <button v-if="canWatchRounds" type="button" class="uf-link" :aria-label="`Watch round ${w.round}`" @click="watchRound(w.round)">Watch →</button>
                </li>
              </ul>
            </div>
            <!-- Reserved: "Review a round" (paid, visual). Hidden until round-review pricing is decided. -->
          </section>
        </div>
        <p v-for="line in allowanceLines" :key="line" class="uf-t4 mr3-allowance">{{ line }}</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.mr3 { display: flex; flex-direction: column; min-height: 100%; }
.mr3-body { display: flex; flex-direction: column; gap: 28px; padding: 24px 40px 48px; }
.mr3-back { align-self: flex-start; }
.mr3-coach { display: flex; flex-direction: column; gap: 10px; max-width: 760px; }
.mr3-evidence { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; }
.mr3-cols { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 48px; }
.mr3-asked { margin: 0; display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: baseline; }
.mr3-visual { display: flex; flex-direction: column; gap: 16px; }
.mr3-hero-rounds { width: min(520px, 100%); }
.mr3-facts dl { margin: 12px 0 0; }
.mr3-row { display: flex; justify-content: space-between; gap: 16px; padding: 10px 0; border-top: 1px solid var(--uf-line); }
.mr3-row dd { margin: 0; }
.mr3-side { display: flex; flex-direction: column; gap: 24px; }
.mr3-uf { margin: 0; display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.mr3-moments { display: flex; flex-direction: column; gap: 14px; padding-top: 18px; border-top: 1px solid var(--uf-line); }
.mr3-moment { display: flex; flex-direction: column; gap: 6px; max-width: 72ch; }
.mr3-moment + .mr3-moment { padding-top: 14px; border-top: 1px solid var(--uf-line); }
.mr3-fixes { margin: 4px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; }
.mr3-allowance { margin: 0; }
.mr3-focus, .mr3-next { display: flex; flex-direction: column; gap: 8px; padding-top: 12px; border-top: 1px solid var(--uf-line); }
.mr3-next ol { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; }
.mr3-drill { margin: 0; }
.mr3-checks { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 10px; }
.mr3-checks li { display: flex; flex-direction: column; gap: 2px; }
.mr3-watch { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
.mr3-watch li { display: grid; grid-template-columns: 40px minmax(0, 1fr) auto; gap: 8px; align-items: baseline; }
.mr3-watch .uf-link { margin-top: 0; white-space: nowrap; }
.mr3-video { display: flex; flex-direction: column; gap: 10px; max-width: 760px; padding-top: 18px; border-top: 1px solid var(--uf-line); }
.mr3-video p { margin: 0; }
.mr3-video :deep(button) { align-self: flex-start; }
.mr3-next :deep(button) { align-self: flex-start; margin-top: 6px; }
.mr3-empty { display: flex; flex-direction: column; gap: 12px; padding: 64px 40px; max-width: 640px; }
.mr3-actions { display: flex; gap: 12px; margin-top: 8px; }
@media (max-width: 900px) { .mr3-cols { grid-template-columns: minmax(0, 1fr); } .mr3-body { padding: 20px; } }
.mr3-recur { margin: 0; color: var(--uf-muted); }
.mr3-cap-offer { margin: 0; color: var(--uf-muted); }
.mr3-recur--habit { color: var(--uf-gold); }
.mr3-recur--new { color: var(--uf-bone); }
</style>
