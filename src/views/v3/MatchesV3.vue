<script setup lang="ts">
/**
 * UI v3 · Matches (board 17). Every recording on this PC and in the cloud as hairline rows,
 * grouped by match date (This week / Last week / month), filtered by game and status.
 * Valorant matches that were not recorded are listed too (they open their free match report).
 * Under Analysed, AI-analysed matches with no video on this PC are listed too (they open the review).
 * The Coaching reviews tab renders CoachingHistoryView embedded under the same header.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import type { AnalysisItem } from '../../env.d.ts'
import { loadGameAnalyses } from '../../lib/game-modules'
import type { PrimaryGame } from '../../lib/games'
import { useRoute, useRouter } from 'vue-router'
import MatchesTabsV3 from '../../components/v3/matches/MatchesTabsV3.vue'
import MatchRowV3 from '../../components/v3/matches/MatchRowV3.vue'
import ReportRowV3 from '../../components/v3/matches/ReportRowV3.vue'
import AnalysisRowV3 from '../../components/v3/matches/AnalysisRowV3.vue'
import { analysisOnlyRows, analysisRowPlayedAt, showAnalysisRows, type AnalysisOnlyRow } from '../../components/v3/matches/analysis-rows'
import { openGameAnalysis } from '../../lib/open-game-analysis'
import { fallBackFromActionRequired, insightByMatchId, matchListCount, matchListGroups, mergeReportPages, notRecordedReason, oldestPlayedAt, reportOnlyRows, showReportRows, type MatchReportRow, type RecordingSettingsLike } from '../../components/v3/matches/report-rows'
import { statusFilters, useFootageLibrary } from '../../components/v3/matches/useFootageLibrary'
import UfButton from '../../components/v3/UfButton.vue'
import UfIcon from '../../components/v3/UfIcon.vue'
import EmptyArt from '../../components/v3/empty/EmptyArt.vue'
import UfSkeleton from '../../components/v3/UfSkeleton.vue'
import UfDialog from '../../components/v3/UfDialog.vue'
import UfTabs from '../../components/v3/UfTabs.vue'
import CoachingHistoryView from '../CoachingHistoryView.vue'
import { recordingGameTitle } from '../../lib/recording-display'
import { formatRecordingBytes } from '../../lib/recording-library'
import { cloudBytes } from '../../lib/cloud-storage'
import { useAccountUsage } from '../../composables/useAccountUsage'
import { useReloadWhenBackOnline } from '../../composables/useReloadWhenBackOnline'
import { useCloudRetention } from '../../composables/useCloudRetention'
import { matchDateMs } from '../../components/v3/matches/match-meta'

import { storageSummary } from '../../components/v3/matches/match-row'
import { ARCHIVE_DATES_KEY } from '../../components/v3/reviews/reviews-v3'
import type { LibraryRecording } from '../../lib/footage-library'
import { matchMapLabel } from '../../components/v3/matches/match-meta'
import { matchRowSummary } from '../../components/v3/matches/match-row'
import { recordingPlayerLabel } from '../../lib/recording-display'
import { deadlockRecordingHero } from '../../lib/deadlock-hero-names'
import { modeQueueLabel } from '../../lib/game-queue'
import { footageExpired } from '../../lib/match-lifecycle'
import {
  DEFAULT_MATCH_SEARCH, matchesSearch, periodItems, readMatchSearch, saveMatchSearch, searchActive, SEARCH_HISTORY_PAGES,
  type MatchSearchState, type SearchableRow,
} from '../../components/v3/matches/match-search'

const route = useRoute()
const router = useRouter()
const coaching = computed(() => route.query.view === 'coaching')
// Confirmations go through UfDialog in v3 (the old screen keeps the native dialog).
const confirmState = ref<{ text: string; resolve: (ok: boolean) => void } | null>(null)
function askConfirm(text: string): Promise<boolean> {
  confirmState.value?.resolve(false)
  return new Promise(resolve => { confirmState.value = { text, resolve } })
}
function answerConfirm(ok: boolean) {
  const state = confirmState.value
  confirmState.value = null
  state?.resolve(ok)
}
const lib = useFootageLibrary({ confirm: askConfirm })
const {
  recordings, filtered, chipFiltered, gamesPresent, gameFilter, statusChip, accountFilter, hasAltRows, loading, cloudLoading, libraryError, cloudError,
  message, busyId, obsConnected, recordingsBytes, selecting, selectedIds, pendingDelete,
} = lib
// Footage / cloud load errors clear by themselves when the connection comes back (UXQ1225-B05).
const SIGNED_OUT_CLOUD = 'Sign in to load cloud footage.'
useReloadWhenBackOnline(
  () => Boolean(libraryError.value) || (Boolean(cloudError.value) && cloudError.value !== SIGNED_OUT_CLOUD),
  () => Promise.allSettled([libraryError.value ? lib.load() : null, cloudError.value ? lib.loadCloud() : null]),
)
const { usage } = useAccountUsage()
// Cloud retention warning (one quiet line): saves paused when full, else videos leaving the cloud soon.
const { savesPausedMessage, expiringLine } = useCloudRetention()
const cloudNotice = computed(() => savesPausedMessage.value
  ? { text: savesPausedMessage.value, action: 'Add space' }
  : expiringLine.value ? { text: expiringLine.value, action: 'Keep them in the cloud' } : null)

// Scores for analysed rows whose own timeline has none: the server's analysis of the same match, joined by id.
const analysisById = ref(new Map<number, AnalysisItem>())
const analysesSettled = ref(false)
const ANALYSIS_GAMES: readonly PrimaryGame[] = ['valorant', 'cs2', 'deadlock', 'lol']
watch(() => [...new Set(filtered.value.filter(r => r.analysisId != null).map(r => r.game))].sort().join(','), async (games) => {
  for (const game of games.split(',').filter((g): g is PrimaryGame => (ANALYSIS_GAMES as readonly string[]).includes(g))) {
    try {
      const rows = await loadGameAnalyses(game, 50)
      const next = new Map(analysisById.value)
      for (const a of rows) next.set(a.id, a)
      analysisById.value = next
    } catch { /* score stays from the timeline */ }
  }
  if (games) analysesSettled.value = true
}, { immediate: true })

/** The match date: earliest of recorded/uploaded and the joined analysis (an analysis can be re-run weeks later). */
function playedAt(rec: LibraryRecording): number {
  const analysis = rec.analysisId != null ? analysisById.value.get(rec.analysisId) : null
  if (analysis?.played_at && Number.isFinite(Date.parse(analysis.played_at))) return Date.parse(analysis.played_at)
  return matchDateMs(rec.recordedAt, analysis?.created_at)
}

// Every synced Valorant match has a free report, recorded or not: list the unrecorded ones as plain rows.
const reports = ref<MatchReportRow[]>([])
const REPORT_PAGE = 50
// Older pages are only fetched for a search (capped), so "Abyss" or "22 Nov" finds matches past the latest 50.
const olderPages = ref(0)
const historyDone = ref(false)
const historyLoading = ref(false)
async function loadReports(): Promise<void> {
  const res = await window.api?.app?.listMatchReports?.(REPORT_PAGE, { everyQueue: true }).catch(() => null)
  if (!res?.ok) return
  // Keep older pages already fetched for a search; the fresh first page replaces the newest rows.
  reports.value = olderPages.value ? mergeReportPages(res.reports, reports.value) : res.reports
  if (res.reports.length < REPORT_PAGE) historyDone.value = true
}
async function loadSearchHistory(): Promise<void> {
  if (historyLoading.value) return
  historyLoading.value = true
  try {
    // Opened with a saved search: the first page may not be here yet.
    if (!reports.value.length) await loadReports()
    if (!reports.value.length) return
    while (!historyDone.value && olderPages.value < SEARCH_HISTORY_PAGES) {
      const before = oldestPlayedAt(reports.value)
      if (!before) { historyDone.value = true; break }
      const res = await window.api?.app?.listMatchReports?.(REPORT_PAGE, { everyQueue: true, before }).catch(() => null)
      if (!res?.ok) break
      olderPages.value += 1
      reports.value = mergeReportPages(reports.value, res.reports)
      if (res.reports.length < REPORT_PAGE) historyDone.value = true
    }
  } finally {
    historyLoading.value = false
  }
}
let stopReports: (() => void) | null = null
// Recorded modes, so a "Not recorded" row can say when its mode is switched off.
const recordingSettings = ref<RecordingSettingsLike | null>(null)
onMounted(() => {
  void loadReports()
  void window.api?.settings?.get?.().then(s => { recordingSettings.value = s }).catch(() => {})
  // A new report arrives a couple of minutes after each match.
  stopReports = window.api?.app?.onFocusUpdated?.(() => { void loadReports() }) ?? null
})
onBeforeUnmount(() => { stopReports?.() })
// The coach's headline per Valorant match: a recorded match shows it as its row's one insight line.
const insights = computed(() => insightByMatchId(reports.value))
function insightFor(rec: LibraryRecording): string | null {
  const id = (rec as { matchId?: string | null }).matchId
  return id ? insights.value.get(id) ?? null : null
}
/** Unrecorded matches exist at all (any filter): keeps the "Recorded or not" filter in place when a status is picked. */
const hasUnrecorded = computed(() => reportOnlyRows(reports.value, recordings.value).length > 0)
// Opened on Action required (e.g. a link) with nothing waiting: switch to All once, with one quiet line.
const nothingWaitingNotice = ref(false)
let checkOpenedOnWaiting = statusChip.value === 'action_required'
watch([loading, () => chipFiltered.value.length, () => recordings.value.length, () => reports.value.length, statusChip], () => {
  if (!checkOpenedOnWaiting) return
  if (statusChip.value !== 'action_required') { checkOpenedOnWaiting = false; return }
  if (fallBackFromActionRequired({ status: statusChip.value, loading: loading.value, waiting: chipFiltered.value.length, recordings: recordings.value.length, reportOnly: reportOnlyRows(reports.value, recordings.value).length })) {
    checkOpenedOnWaiting = false
    setStatus('all')
    nothingWaitingNotice.value = true
  }
}, { immediate: true })
watch(statusChip, (s) => { if (s !== 'all') nothingWaitingNotice.value = false })
const reportRows = computed(() => showReportRows({ game: gameFilter.value, status: statusChip.value, account: accountFilter.value, selecting: selecting.value })
  ? reportOnlyRows(reports.value, recordings.value)
  : [])

// Analysed: every finished AI analysis (same list as Coaching reviews, 100 per game), so matches whose
// video is not on this PC are listed too as "No video on this PC" rows that open the review.
const analysedLoaded = ref<AnalysisOnlyRow[]>([])
const analysedGames = computed((): PrimaryGame[] => gameFilter.value === 'all'
  ? [...ANALYSIS_GAMES]
  : (ANALYSIS_GAMES as readonly string[]).includes(gameFilter.value) ? [gameFilter.value as PrimaryGame] : [])
watch(() => statusChip.value === 'analysed' ? analysedGames.value.join(',') : '', async (key) => {
  if (!key) return
  const out: AnalysisOnlyRow[] = []
  for (const game of key.split(',') as PrimaryGame[]) {
    try { out.push(...(await loadGameAnalyses(game, 100)).map(analysis => ({ game, analysis }))) } catch { /* that game's rows stay out */ }
  }
  if (statusChip.value === 'analysed' && analysedGames.value.join(',') === key) analysedLoaded.value = out
}, { immediate: true })
const analysisRows = computed(() => showAnalysisRows({ status: statusChip.value, account: accountFilter.value, selecting: selecting.value })
  ? analysisOnlyRows(analysedLoaded.value.filter(r => analysedGames.value.includes(r.game)), recordings.value)
  : [])
function openAnalysisRow(row: AnalysisOnlyRow) { void openGameAnalysis(row.game, row.analysis, router) }

// Search + filters (map, agent, mode, result, date words; played-date window; mode; recorded or not).
// Kept for the app session, so coming back from a match finds the list as it was left.
const session = typeof sessionStorage === 'undefined' ? null : sessionStorage
const savedSearch = readMatchSearch(session)
const search = ref<MatchSearchState>({ query: savedSearch.query, period: savedSearch.period, mode: savedSearch.mode, recorded: savedSearch.recorded })
if (route.query.status == null && savedSearch.status) setStatus(savedSearch.status)
watch([search, statusChip], () => saveMatchSearch(session, { ...search.value, status: statusChip.value }), { deep: true })
function clearSearch() { search.value = { ...DEFAULT_MATCH_SEARCH } }

function recordingFacts(rec: LibraryRecording): SearchableRow {
  const analysis = rec.analysisId != null ? analysisById.value.get(rec.analysisId) ?? null : null
  const result = matchRowSummary(rec, analysis).result
  return {
    map: matchMapLabel(rec.game, rec.map),
    agent: rec.game === 'deadlock' ? deadlockRecordingHero(rec.agent) : recordingPlayerLabel(rec),
    mode: modeQueueLabel(rec.game, rec.gameMode || analysis?.game_mode) || null,
    result: result === 'win' ? 'victory win' : result === 'loss' ? 'defeat loss' : null,
    game: recordingGameTitle(rec),
    playedMs: playedAt(rec),
  }
}
function reportFacts(r: MatchReportRow): SearchableRow {
  const played = r.played_at ? Date.parse(r.played_at) : NaN
  return {
    map: matchMapLabel('valorant', r.map),
    agent: r.agent,
    mode: modeQueueLabel('valorant', r.game_mode) || null,
    result: r.won === true ? 'victory win' : r.won === false ? 'defeat loss' : null,
    game: 'Valorant',
    playedMs: Number.isFinite(played) ? played : 0,
  }
}
function analysisFacts(row: AnalysisOnlyRow): SearchableRow {
  const a = row.analysis
  return {
    map: matchMapLabel(row.game, a.map),
    agent: a.agent,
    mode: modeQueueLabel(row.game, a.game_mode) || null,
    result: a.won === true ? 'victory win' : a.won === false ? 'defeat loss' : null,
    game: recordingGameTitle({ game: row.game }),
    playedMs: analysisRowPlayedAt(row),
  }
}
const searchedRecordings = computed(() => chipFiltered.value.filter(rec => matchesSearch({ ...recordingFacts(rec), recorded: true }, search.value)))
const searchedReports = computed(() => reportRows.value.filter(r => matchesSearch({ ...reportFacts(r), recorded: false }, search.value)))
// Analysed from a recording or demo, so they count as recorded for the "Recorded or not" filter.
const searchedAnalyses = computed(() => analysisRows.value.filter(r => matchesSearch({ ...analysisFacts(r), recorded: true }, search.value)))
/**
 * Modes present for this game (any status), for the Mode filter. Built from the game view, not the
 * status view, so the dropdown stays put when a status filter is picked.
 */
const modeItems = computed(() => {
  const modes = new Set<string>()
  for (const rec of filtered.value) { const m = recordingFacts(rec).mode; if (m) modes.add(m) }
  for (const r of reports.value) { const m = reportFacts(r).mode; if (m) modes.add(m) }
  if (search.value.mode) modes.add(search.value.mode)
  return [...modes].sort((a, b) => a.localeCompare(b))
})
const isSearching = computed(() => searchActive(search.value))
watch(isSearching, (on) => { if (on) void loadSearchHistory() }, { immediate: true })
// "Not recorded" rows only show under All: picking them switches the status back to All instead of an empty list.
watch(() => search.value.recorded, (recorded) => { if (recorded === 'not_recorded' && statusChip.value !== 'all') setStatus('all') })

const hasRows = computed(() => searchedRecordings.value.length > 0 || searchedReports.value.length > 0 || searchedAnalyses.value.length > 0)
const dateGroups = computed(() => matchListGroups(searchedRecordings.value, searchedReports.value, playedAt, Date.now(), searchedAnalyses.value))

// A failed-upload toast opens Matches with ?focus=<recording id>: show that row (filters cleared once) and scroll to it.
const focusId = computed(() => typeof route.query.focus === 'string' ? route.query.focus : '')
const focusedId = ref('')
let focusFiltersCleared = ''
watch([focusId, dateGroups], async ([id]) => {
  if (!id || focusedId.value === id) return
  const group = dateGroups.value.find(g => g.items.some(i => i.kind === 'recording' && i.rec.id === id))
  if (!group) {
    if (focusFiltersCleared !== id && recordings.value.some(r => r.id === id)) {
      focusFiltersCleared = id
      setStatus('all')
      gameFilter.value = 'all'
      accountFilter.value = 'all'
      clearSearch()
    }
    return
  }
  focusedId.value = id
  if (!lib.isGroupExpanded(group.label)) lib.toggleGroup(group.label)
  lib.showMoreInGroup(group.label)
  await nextTick()
  document.querySelector(`[data-recording-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}, { immediate: true })

// Coaching reviews (same header) dates each review by its match too: analysis id → archive upload time.
provide(ARCHIVE_DATES_KEY, computed(() => {
  const map = new Map<number, number>()
  for (const r of recordings.value) if (r.analysisId != null && r.recordedAt) map.set(r.analysisId, Math.min(r.recordedAt, map.get(r.analysisId) ?? Infinity))
  return map
}))

const gameItems = computed(() => {
  const games = [...gamesPresent.value]
  if (gameFilter.value !== 'all' && !games.includes(gameFilter.value)) games.unshift(gameFilter.value)
  return [{ key: 'all', label: 'All games' }, ...games.map(g => ({ key: g, label: recordingGameTitle({ game: g }) }))]
})
const gameName = computed(() => gameFilter.value === 'all' ? '' : recordingGameTitle({ game: gameFilter.value }))
const statusItems = statusFilters.map(s => ({ key: s.value, label: s.label }))
const accountItems = [{ key: 'all', label: 'All accounts' }, { key: 'main', label: 'Main' }, { key: 'alt', label: 'Alts' }]
function setStatus(key: string) {
  const match = statusFilters.find(s => s.value === key)
  if (match) statusChip.value = match.value
}

const countLine = computed(() => {
  if (coaching.value) return ''
  const cloud = usage.value?.cloud_storage
  return storageSummary({
    // The list can hold matches that weren't recorded: count what's shown, and say how many were recorded.
    count: matchListCount(dateGroups.value),
    noun: searchedReports.value.length || searchedAnalyses.value.length
      ? (gameName.value ? [`${gameName.value} match`, `${gameName.value} matches`] : ['match', 'matches'])
      : (gameName.value ? [`${gameName.value} recording`, `${gameName.value} recordings`] : ['recording', 'recordings']),
    recorded: searchedReports.value.length ? searchedRecordings.value.length : null,
    withVideo: searchedAnalyses.value.length ? searchedRecordings.value.filter(r => !footageExpired(r)).length : null,
    localBytes: recordingsBytes.value > 0 ? formatRecordingBytes(recordingsBytes.value) : null,
    cloudUsed: cloud ? cloudBytes(cloud.used_bytes) : null,
    cloudCapacity: cloud?.capacity_bytes != null ? cloudBytes(cloud.capacity_bytes) : null,
    full: cloud?.remaining_bytes === 0,
  })
})
</script>

<template>
  <div class="uf-matches">
    <MatchesTabsV3 :active="coaching ? 'coaching' : 'matches'" :count="countLine">
      <button v-if="!coaching" type="button" class="uf-link" @click="lib.openFolder()">Open folder</button>
      <button type="button" class="uf-link" @click="router.push('/cloud-storage')">Cloud storage</button>
    </MatchesTabsV3>

    <CoachingHistoryView v-if="coaching" embedded />

    <template v-else>
      <!-- One secondary filter bar: smaller than the view tabs, no red, one line. -->
      <div v-if="recordings.length > 0" class="uf-filters">
        <UfTabs :items="statusItems" :model-value="statusChip" size="filter" label="Status" @update:model-value="setStatus" />
        <span style="flex: 1" />
        <span class="uf-filter-opt"><span class="uf-t4">Game</span><UfTabs :items="gameItems" :model-value="gameFilter" size="filter" label="Game" @update:model-value="gameFilter = $event" /></span>
        <span v-if="hasAltRows" class="uf-filter-opt"><span class="uf-t4">Account</span><UfTabs :items="accountItems" :model-value="accountFilter" size="filter" label="Account" @update:model-value="accountFilter = $event as 'all' | 'main' | 'alt'" /></span>
        <button type="button" class="uf-link" @click="lib.toggleSelectMode()">{{ selecting ? 'Done selecting' : 'Select to delete' }}</button>
      </div>
      <!-- Find a known match: free text over map, agent, mode, result and date, plus date / mode / recorded filters. -->
      <div v-if="recordings.length > 0 || reportRows.length > 0" class="uf-filters uf-search" role="search">
        <input v-model="search.query" type="search" class="uf-input uf-search-box" placeholder="Search map, agent, mode or date (e.g. Bind Jett 22 Nov)" aria-label="Search matches" maxlength="120">
        <select v-model="search.period" class="uf-select is-inline is-compact" aria-label="Played">
          <option v-for="p in periodItems" :key="p.key" :value="p.key">{{ p.label }}</option>
        </select>
        <select v-if="modeItems.length > 1 || search.mode" v-model="search.mode" class="uf-select is-inline is-compact" aria-label="Mode">
          <option value="">All modes</option>
          <option v-for="m in modeItems" :key="m" :value="m">{{ m }}</option>
        </select>
        <select v-if="hasUnrecorded || search.recorded !== 'all'" v-model="search.recorded" class="uf-select is-inline is-compact" aria-label="Recording">
          <option value="all">Recorded or not</option>
          <option value="recorded">Recorded</option>
          <option value="not_recorded">Not recorded</option>
        </select>
        <button v-if="isSearching" type="button" class="uf-link" @click="clearSearch">Clear search</button>
        <span v-if="isSearching && historyLoading" class="uf-t4" role="status">Searching older matches…</span>
      </div>

      <p v-if="statusChip === 'analysed' && !selecting" class="uf-t4 uf-filter-help">
        Every match the AI coach analysed. Rows marked "No video on this PC" open the review without video. Sessions still running or failed are in
        <button type="button" class="uf-link" @click="router.push({ path: '/recordings', query: { view: 'coaching' } })">Coaching reviews →</button>
      </p>
      <p v-if="statusChip === 'action_required' && !selecting" class="uf-t4 uf-filter-help">Matches waiting on you: each row says what to do (get AI coaching, retry a step, or attach a demo).</p>

      <div v-if="gameFilter === 'lol'" class="uf-note">
        <p class="uf-t3" style="margin: 0">League recordings play here even before your Riot ID is linked.</p>
        <p class="uf-t4" style="margin: 4px 0 0">Keep UpForge and OBS running while you play to capture gameplay. Video review watches up to 3 short clips from your recording alongside the captured League stats. Riot stats coaching (lane CS and gold vs your opponent, deaths, objectives, vision) is separate and appears on the match page. Screenshots and .rofl replay imports are not supported.</p>
      </div>

      <div class="uf-body">
        <p v-if="cloudError" role="alert" class="uf-t4 uf-msg">{{ cloudError }} <button type="button" class="uf-link" @click="lib.loadCloud()">Retry cloud footage</button></p>
        <p v-if="message" class="uf-t4 uf-msg" role="status">{{ message }}</p>
        <p v-if="nothingWaitingNotice && statusChip === 'all'" class="uf-t4 uf-msg" role="status">Nothing needs you — showing all matches</p>
        <p v-if="cloudNotice && !loading" class="uf-t4 uf-msg" role="status">{{ cloudNotice.text }} <button type="button" class="uf-link" @click="router.push({ path: '/cloud-storage', query: { keep: '1' } })">{{ cloudNotice.action }}</button></p>

        <div v-if="loading || (cloudLoading && !filtered.length)" class="uf-skel-rows" role="status" aria-label="Loading matches">
          <div v-for="i in 6" :key="i" class="uf-skel-row">
            <UfSkeleton :w="'100%'" :h="68" />
            <UfSkeleton :w="70" :h="26" />
            <span class="uf-skel-who"><UfSkeleton :lines="2" :w="'70%'" /></span>
            <UfSkeleton :w="70" :h="22" />
            <UfSkeleton :w="40" :h="16" />
            <UfSkeleton :w="'70%'" :h="14" />
            <span class="uf-skel-act"><UfSkeleton :w="96" :h="36" /></span>
          </div>
        </div>
        <div v-else-if="libraryError" role="alert" class="uf-state">
          <p class="uf-t3">{{ libraryError }}</p>
          <UfButton variant="secondary" @click="lib.load()">Retry loading footage</UfButton>
        </div>
        <EmptyArt v-else-if="!hasRows && !filtered.length && recordings.length" :game="gameFilter === 'all' ? undefined : gameFilter"
          :title="`No ${gameName} matches yet`"
          :text="`Play a ${gameName} match with UpForge open to record it here. Your other games' recordings are under All games.`">
          <UfButton variant="secondary" @click="gameFilter = 'all'">Show all games</UfButton>
        </EmptyArt>
        <EmptyArt v-else-if="!hasRows && !filtered.length" :game="gameFilter === 'all' ? undefined : gameFilter" title="No matches yet"
          :text="obsConnected === false
            ? 'Connect OBS to record new matches on this device. Cloud recordings appear here too.'
            : 'Play a match to record footage on this device, or browse your cloud recordings.'">
          <UfButton variant="primary" icon="matches" @click="router.push('/cloud-storage?kind=recording')">Browse cloud footage</UfButton>
          <UfButton v-if="obsConnected === false" variant="secondary" icon="settings" @click="router.push('/settings?tab=recording')">Open recording settings</UfButton>
        </EmptyArt>
        <div v-else-if="!hasRows && isSearching" class="uf-state">
          <p class="uf-t3">No matches found</p>
          <p class="uf-t4">Nothing matches "{{ search.query || 'these filters' }}" here. Try fewer words, another date range, or All games.</p>
          <button type="button" class="uf-link" @click="clearSearch">Clear search</button>
        </div>
        <div v-else-if="!hasRows" class="uf-state">
          <p class="uf-t3">No footage matches this filter</p>
          <p class="uf-t4">Try another status or clear the game filter.</p>
        </div>

        <div v-else class="uf-groups">
          <section v-for="(group, gi) in dateGroups" :key="group.label" class="uf-group uf-rise" :class="`uf-d${Math.min(gi + 1, 6)}s`">
            <button type="button" class="uf-group-head" :aria-expanded="lib.isGroupExpanded(group.label)" @click="lib.toggleGroup(group.label)">
              <span class="uf-label">{{ group.label }}</span>
              <span class="uf-t4">{{ group.items.length }}<template v-if="!lib.isGroupExpanded(group.label)"> · hidden, click to show</template></span>
            </button>
            <template v-if="lib.isGroupExpanded(group.label)">
              <template v-for="item in lib.groupVisibility(group).shown" :key="item.key">
                <AnalysisRowV3 v-if="item.kind === 'analysis'" :row="item.analysis" @open="openAnalysisRow(item.analysis)" />
                <ReportRowV3 v-else-if="item.kind === 'report'" :report="item.report" :reason="notRecordedReason(item.report.game_mode, recordingSettings)" @open="router.push(`/report/${item.report.match_id}`)" @fix="router.push($event)" />
                <MatchRowV3
                  v-else
                  :rec="item.rec"
                  :data-recording-id="item.rec.id"
                  :class="{ 'uf-row-focus': focusedId === item.rec.id }"
                  :busy="busyId === item.rec.id"
                  :selecting="selecting"
                  :selected="selectedIds.has(item.rec.id)"
                  :hint="lib.attentionHint(item.rec)"
                  :analysis="item.rec.analysisId != null ? analysisById.get(item.rec.analysisId) ?? (analysesSettled ? null : undefined) : null"
                  :played-at="playedAt(item.rec)"
                  :insight="insightFor(item.rec)"
                  @open="lib.openBest(item.rec)"
                  @prefetch="lib.prefetchRow(item.rec)"
                  @watch="lib.watchRecording(item.rec)"
                  @continue="lib.continueInMatches(item.rec)"
                  @delete="lib.deleteRecording(item.rec)"
                  @toggle="lib.toggleSelected(item.rec.id)"
                />
              </template>
              <button v-if="lib.groupVisibility(group).hiddenCount > 0" type="button" class="uf-link uf-more" @click="lib.showMoreInGroup(group.label)">
                Show {{ lib.groupVisibility(group).hiddenCount }} more
              </button>
            </template>
          </section>
        </div>
      </div>

      <div v-if="selecting && selectedIds.size > 0" class="uf-bulk">
        <span class="uf-t3">{{ selectedIds.size }} selected</span>
        <button type="button" class="uf-btn-secondary uf-danger uf-bulk-del" :disabled="busyId === '__bulk__'" @click="lib.deleteSelected()"><UfIcon name="trash" :size="15" />Delete {{ selectedIds.size }} from this PC</button>
        <button type="button" class="uf-link" @click="lib.toggleSelectMode()">Cancel</button>
      </div>

      <UfDialog :open="pendingDelete?.variant === 'cloud'" title="Delete recording from this PC?" :width="480" @close="pendingDelete = null">
        <template v-if="pendingDelete">
          <p v-if="lib.isRecordingInFlight(pendingDelete.rec)" class="uf-t2" style="margin: 0">This recording is still uploading or analysing. Deleting stops that.</p>
          <p class="uf-t2" style="margin: 0">This recording is on this PC and in the cloud. Both choices delete the video file on this PC. Neither deletes the cloud copy: manage that in Cloud storage.</p>
          <p class="uf-t4" style="margin: 0">Keep in list: the match stays here and plays from the cloud. Automatic stats sync pauses until you press Retry sync.</p>
        </template>
        <template v-if="pendingDelete" #actions>
          <button type="button" class="uf-link" :disabled="busyId === pendingDelete.rec.id" @click="pendingDelete = null">Cancel</button>
          <UfButton variant="secondary" :disabled="busyId === pendingDelete.rec.id" @click="lib.runDismiss(pendingDelete.rec.id, 'localOnly')">Delete PC copy, keep in list</UfButton>
          <button type="button" class="uf-btn-secondary uf-danger" :disabled="busyId === pendingDelete.rec.id" @click="lib.runDismiss(pendingDelete.rec.id, 'remove')">Delete PC copy and remove from list</button>
        </template>
      </UfDialog>

      <UfDialog :open="!!confirmState" title="Confirm delete" :width="460" @close="answerConfirm(false)">
        <p class="uf-t2" style="margin: 0">{{ confirmState?.text }}</p>
        <template #actions>
          <button type="button" class="uf-link" @click="answerConfirm(false)">Cancel</button>
          <button type="button" class="uf-btn-secondary uf-danger" @click="answerConfirm(true)">Delete</button>
        </template>
      </UfDialog>
    </template>
  </div>
</template>

<style scoped>
/* Same grid as MatchRowV3 so rows replace their skeletons without moving. */
.uf-skel-rows { display: flex; flex-direction: column; }
/* Rows size their columns against the list width (container query in MatchRowV3). */
.uf-groups, .uf-skel-rows { container: uf-matches / inline-size; }
.uf-skel-row { display: grid; grid-template-columns: 150px 104px minmax(150px, 1fr) 104px 96px 140px 320px; gap: 18px; align-items: center; padding: 10px 16px 10px 0; min-height: 88px; border-top: 1px solid var(--uf-line); }
@container uf-matches (max-width: 1040px) {
  .uf-skel-row { grid-template-columns: 110px 92px minmax(120px, 1fr) 88px 84px 112px 270px; gap: 14px; }
}
.uf-skel-who { display: flex; gap: 12px; align-items: center; min-width: 0; }
.uf-skel-act { display: flex; justify-content: flex-end; padding-right: 54px; }
.uf-matches { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden; background: var(--uf-bg); }
.uf-filters { flex: none; display: flex; align-items: center; gap: 22px; flex-wrap: wrap; padding: 14px 40px 4px; }
.uf-search { gap: 12px; padding-top: 8px; }
.uf-search-box { flex: 1 1 320px; max-width: 460px; height: 32px; font-size: 13px; }
.uf-filter-opt { display: inline-flex; align-items: baseline; gap: 10px; }
/* Filters are secondary to the view tabs above: muted, and the active one is bone with a thin bone line (no red). */
.uf-filter-help { margin: 6px 40px 0; color: var(--uf-muted); }
.uf-note { margin: 12px 40px 0; padding: 12px 0; border-top: 1px solid var(--uf-line); border-bottom: 1px solid var(--uf-line); }
.uf-body { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 40px 32px; }
.uf-msg { margin: 10px 0; color: var(--uf-gold); }
/* The row a failure toast opened: a quiet marker on its left edge. */
.uf-row-focus { box-shadow: inset 3px 0 0 var(--uf-red); background: var(--uf-hover); }
.uf-state { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; padding: 40px 0; }
.uf-groups { display: flex; flex-direction: column; gap: 26px; padding-top: 12px; }
.uf-group-head { width: 100%; display: flex; justify-content: space-between; align-items: baseline; background: none; border: 0; padding: 0 0 10px; cursor: pointer; }
.uf-more { margin-top: 12px; }
.uf-bulk { flex: none; display: flex; align-items: center; justify-content: center; gap: 18px; padding: 12px 40px; border-top: 1px solid var(--uf-line); background: var(--uf-chrome); }
.uf-danger { color: var(--uf-loss); border-color: rgba(232, 80, 91, 0.5); }
.uf-bulk-del { display: inline-flex; align-items: center; gap: 8px; }
</style>
