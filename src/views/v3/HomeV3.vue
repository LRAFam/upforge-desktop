<script setup lang="ts">
import { drillDisplayName } from '../../lib/trainer-scenarios'
import { plural } from '../../lib/plural'
import { recentFormMatches, recentFormStats } from '../../components/v3/home/recent-form'
import { newestPlayedFirst } from '../../lib/match-stats'
/**
 * UI v3 Home (Coach) — board 4. Reading order: last match score → the coach's sentence →
 * one red action → recent form → focus → evidence. Real data only; honest empty states.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { readCache, writeCache } from '../../lib/stale-cache'
import type { MatchReportRow } from '../../components/v3/matches/report-rows'
import { REPORT_ROW_ID, heroInsightMatch, heroRow, recentRows, type RecentRow } from '../../components/v3/home/synced-home'
import { useRouter } from 'vue-router'
import { useDashboard } from '../../composables/useDashboard'
import { useReloadWhenBackOnline } from '../../composables/useReloadWhenBackOnline'
import HomePregameV3 from '../../components/v3/home/HomePregameV3.vue'
import { recordingsWaiting } from '../../lib/count-defs'
import { formatMapLabel, getAgentImage, getMapImage } from '../../lib/valorant'
import { decidedStats, focusSyncMessage, type FocusUpdate } from '../../lib/focus'
import { useGameScopedFocus } from '../../components/v3/home/use-game-focus'
import UfHeroBand from '../../components/v3/UfHeroBand.vue'
import UfButton from '../../components/v3/UfButton.vue'
import UfStatRow from '../../components/v3/UfStatRow.vue'
import UfIcon from '../../components/v3/UfIcon.vue'
import UfRoundsLine from '../../components/v3/UfRoundsLine.vue'
import UfSkeleton from '../../components/v3/UfSkeleton.vue'
import HomeFocusPanel from '../../components/v3/home/HomeFocusPanel.vue'
import FocusesV3 from '../../components/v3/focus/FocusesV3.vue'
import { hasFocusLoop } from '../../lib/focuses'
import HomeLiveStatus from '../../components/v3/home/HomeLiveStatus.vue'
import { useReadyAnalyses } from '../../composables/useReadyAnalyses'
import { openAnalysisInApp } from '../../lib/open-analysis-in-app'
import HomeRankStrip from '../../components/v3/home/HomeRankStrip.vue'
import StartingReportCardV3 from '../../components/v3/starting/StartingReportCardV3.vue'
import SessionPickV3 from '../../components/v3/home/SessionPickV3.vue'
import SessionCoachV3 from '../../components/v3/ideas/SessionCoachV3.vue'
import DashboardBanners from '../../components/dashboard/DashboardBanners.vue'
import GameSetup from '../../components/v3/games/GameSetup.vue'
import GameHomeSummary from '../../components/v3/games/GameHomeSummary.vue'
import GameFiles from '../../components/v3/games/GameFiles.vue'
import { useGameData } from '../../components/v3/games/useGameData'
import { GAME_NAME, type DemoGame } from '../../components/v3/games/game-data'
import DashboardDevTools from '../../components/dashboard/DashboardDevTools.vue'
import {
  analysedThisWeek,
  homeVerdictGame,
  liveStatus,
  PRIMARY_LABEL, agentFullPortrait, coachLine, dedupeByMatch, formSquareLabel, heroMetaParts, heroMismatchNote, heroScore, homeMapLabel, homeStateNote,
  insightMatch, matchTime, pickPrimaryAction, recentWhen, resultTone, resultWord, shortDate, showRecordingSetupSecondary, syncedMatch,
} from '../../components/v3/home/home-v3'
import upforgeIcon from '../../assets/upforge-icon.webp'
import cs2Art from '../../assets/games/cs2-card-bg.webp'
import deadlockArt from '../../assets/games/deadlock-card-bg.webp'
import lolArt from '../../assets/games/lol-card-bg.webp'
import valorantArt from '../../assets/games/valorant-card-bg.webp'
import CoachRepliesV3 from '../../components/v3/roster-flow/CoachRepliesV3.vue'
import CoachInvitePromptV3 from '../../components/v3/roster-flow/CoachInvitePromptV3.vue'
import FocusLoopV3 from '../../components/v3/home/FocusLoopV3.vue'
import { useActiveFocus } from '../../composables/useActiveFocus'
import { useDrillRulebook } from '../../lib/drill-rulebook'
import { focusMetricScenario } from '../../components/v3/practice/focus-drills'
import { warmupFor } from '../../components/v3/home/focus-loop'

const d = useDashboard()
// "Couldn't refresh" clears by itself when the connection comes back (UXQ1225-B05).
useReloadWhenBackOnline(() => d.refreshFailed.value, () => d.retryRefresh())
const router = useRouter()
// Focus note for the selected game only: cleared on game switch (no Valorant note on CS2).
const focus = useGameScopedFocus<FocusUpdate>(d.primaryGame)
const focusLatest = focus.latest
/** The focus panel has answered at least once (cache or network). Until then the coach line waits. */
const focusAnswered = focus.answered
function onFocusLatest(latest: FocusUpdate | null) {
  focus.set(latest)
}
// One active focus (UXR1206-D1): Valorant's Coach page leads with it; the old focus panels step aside.
const activeFocus = useActiveFocus()
const loopShown = ref(false)
/** The loop has the screen's one red action (Start drill). */
const loopAction = ref(false)
const loopOn = computed(() => d.isValorant.value && loopShown.value)
const rulebook = useDrillRulebook(typeof window === 'undefined' ? undefined : window.api?.trainer)
const warmup = computed(() => {
  const f = loopOn.value ? activeFocus.result.value.focus : null
  const s = focusMetricScenario(f?.habit.metric, rulebook.value)
  return warmupFor(f, s ? drillDisplayName(s) : null)
})
/** One row per real match (re-analyses of the same Riot match collapse to the newest). */
// Newest PLAYED first: the API lists by analysis time, so an old match analysed late would jump the queue.
const matches = computed(() => newestPlayedFirst(dedupeByMatch(d.dashboardAnalyses.value)))
/** Nothing to draw yet: first-ever load for this game. Cached data skips this entirely. */
const homeLoading = computed(() => d.analysesLoading.value && !matches.value.length)
/** Sections that were skeletons fade in once; cached screens draw without animation. */
const fromSkeleton = homeLoading.value

// CS2 / Deadlock / League: setup steps until the game is set up, then its real stats (old game panels).
const gd = useGameData(d.primaryGame)
const demoGame = computed<DemoGame | null>(() => (d.isValorant.value ? null : d.primaryGame.value as DemoGame))
const gameSetupShown = computed(() => !!demoGame.value && gd.loaded.value && !gd.error.value && gd.setup.value?.ready === false)

// Valorant: every synced match has a free report. The hero is the newest synced match (the one the
// coach line and rounds describe) when it is newer than the newest analysis; Recent lists both.
const REPORTS_KEY = 'home:valorant-reports'
const reports = ref<MatchReportRow[]>(readCache<MatchReportRow[]>(REPORTS_KEY)?.value ?? [])
async function loadReports(): Promise<void> {
  if (!d.isValorant.value) return
  const res = await window.api?.app?.listMatchReports?.(10).catch(() => null)
  if (res?.ok) {
    reports.value = res.reports
    writeCache(REPORTS_KEY, res.reports)
  }
}
let stopReports: (() => void) | null = null
onMounted(() => {
  void loadReports()
  // A new report lands a couple of minutes after each match.
  stopReports = window.api?.app?.onFocusUpdated?.(() => { void loadReports() }) ?? null
})
onBeforeUnmount(() => { stopReports?.() })
watch(() => d.primaryGame.value, () => { void loadReports() })
const syncedReports = computed(() => (d.isValorant.value ? reports.value : []))

const last = computed(() => heroRow(matches.value, syncedReports.value))
const lastIsReport = computed(() => last.value?.id === REPORT_ROW_ID)
const recent = computed<RecentRow[]>(() => recentRows(matches.value, syncedReports.value, 4))
function openRecent(r: RecentRow): void {
  if (r.analysis) void d.openAnalysisRow(r.analysis)
  else if (r.matchId) router.push(`/report/${r.matchId}`).catch(() => {})
}
const mapLabel = (map: string | null | undefined) => homeMapLabel(d.primaryGame.value, map, formatMapLabel)
const score = computed(() => heroScore(last.value))
const tone = computed(() => resultTone(last.value?.won))
const gameArt = computed(() => ({ valorant: valorantArt, cs2: cs2Art, deadlock: deadlockArt, lol: lolArt })[d.primaryGame.value])
const heroArt = computed(() => (d.isValorant.value && last.value?.map ? getMapImage(last.value.map) : '') || gameArt.value)
const heroAgent = computed(() => (d.isValorant.value ? agentFullPortrait(getAgentImage(last.value?.agent)) : ''))
const heroMeta = computed(() => {
  const a = last.value
  if (!a) return ''
  const parts = heroMetaParts(d.primaryGame.value, a, mapLabel(a.map), d.formatMode)
  if (lastIsReport.value) parts.push('Not analysed')
  return parts.join(' · ')
})
const heroStats = computed(() => {
  const a = last.value
  if (!a) return []
  const out: Array<{ v: string; l: string }> = []
  if (a.kills != null && a.deaths != null) out.push({ v: `${a.kills}/${a.deaths}/${a.assists ?? 0}`, l: 'K/D/A' })
  if (a.hs_pct != null) out.push({ v: `${Math.round(a.hs_pct)}%`, l: 'headshots' })
  const acs = d.displayAcs(a)
  if (acs != null) out.push({ v: String(acs), l: 'ACS' })
  return out
})

// The AI verdict of the hero match ("what decided it"). Valorant only (homeVerdictGame).
const verdictGame = computed(() => homeVerdictGame(d.primaryGame.value))
const lastVerdict = computed(() => (last.value && !lastIsReport.value && verdictGame.value ? d.coachingVerdicts.value[last.value.id] : undefined))
const coach = computed(() => coachLine(focusLatest.value, d.lastInsight.value, last.value
  ? { verdict: lastVerdict.value ?? null }
  : null))
// Which match each insight describes: the hero is the last analysed match; a focus note and its
// rounds come from the last synced Riot match, which can be newer and not analysed yet.
const heroMatch = computed(() => heroInsightMatch(last.value, m => mapLabel(m)))
const focusMatch = computed(() => syncedMatch(focusLatest.value, matches.value, m => mapLabel(m)))
const coachMatch = computed(() => {
  const src = coach.value?.source
  if (src === 'focus_note') return focusMatch.value
  if (src === 'insight') return insightMatch(d.lastInsight.value, matches.value, m => mapLabel(m))
  return src ? heroMatch.value : null
})
const coachMismatch = computed(() => heroMismatchNote(coachMatch.value, heroMatch.value))
// Board 13: an early read (under 10 matches) or a welcome back after 14+ days away.
const stateNote = computed(() => (homeLoading.value ? null : homeStateNote(d.dashboardAnalyses.value)))
const coachPending = computed(() => {
  if (!coach.value) return homeLoading.value || (d.isValorant.value && !focusAnswered.value)
  // First load: wait for the match verdict instead of drawing the fallback and swapping it.
  return coach.value.source === 'last_match' && !lastIsReport.value && verdictGame.value && lastVerdict.value === undefined && d.coachingSnippetsLoading.value
})
const primaryInput = computed(() => ({ hasMatch: !!last.value, obsConnected: d.status.value.obsConnected, isValorant: d.isValorant.value }))
const primary = computed(() => pickPrimaryAction(primaryInput.value))
const recordingSecondary = computed(() => showRecordingSetupSecondary(primaryInput.value))
// "Check my matches": say what happened (e.g. "Open Valorant…") instead of failing silently.
const checking = ref(false)
const checkMessage = ref('')
const { count: readyCount, newest: readyNewest } = useReadyAnalyses()
// Live pipeline: one quiet line while something is happening (old dashboard: Live ops panel).
const live = computed(() => {
  const s = d.status.value
  const uploading = d.pendingRecordings.value.find(r => d.recInFlight(r) && d.recUploadProgress(r) != null)
  const analysing = d.pendingRecordings.value.filter(r => r.pipelineStatus === 'analysing')
  const p = analysing.length === 1 ? analysing[0].analysisProgress : null
  return liveStatus({
    recording: s.recording,
    recordingStarting: s.recordingStarting,
    waitingForMatch: s.waitingForMatch,
    elapsed: d.recordingElapsed.value,
    uploadPct: uploading ? d.recUploadProgress(uploading) : null,
    uploads: d.inFlightUploadCount.value,
    analysisPct: typeof p === 'number' && Number.isFinite(p) ? p : null,
    analyses: d.inFlightAnalysisCount.value,
    ready: readyNewest.value ? { count: readyCount.value, label: readyNewest.value.label, map: readyNewest.value.map } : null,
  })
})
// Several ready → Coaching reviews list; one → straight to it.
function openReadyCoaching() {
  const r = readyNewest.value
  if (!r) return
  if (readyCount.value > 1) d.router.push({ path: '/recordings', query: { view: 'coaching' } }).catch(() => {})
  else void openAnalysisInApp(d.router, r.analysisId, { source: 'desktop_home_ready' })
}
const reviewedMatches = computed(() => d.dashboardAnalyses.value.map(a => a.match_id))
const playingNow = computed(() => d.status.value.recording || d.status.value.recordingStarting || d.status.value.waitingForMatch)
const weekCount = computed(() => analysedThisWeek(d.dashboardAnalyses.value))

// Round shape of the last synced match (derived on the PC from the Riot match; Valorant focus loop).
const rounds = computed(() => focusLatest.value?.rounds ?? null)
const reportMatchId = computed(() => (d.isValorant.value ? focusLatest.value?.match_id ?? null : null))
// Adding or dropping a focus changes which one is newest: redraw the detailed panel from the server.
const focusPanelKey = ref(0)
function openReport(): void { if (reportMatchId.value) router.push(`/report/${reportMatchId.value}`).catch(() => {}) }
const roundsTitle = computed(() => {
  const r = rounds.value
  if (!r) return ''
  return [focusMatch.value?.label ?? (r.map ? formatMapLabel(r.map) : null), `${r.ally}–${r.enemy}`].filter(Boolean).join(' · ')
})
const decided = computed(() => decidedStats(rounds.value))

const devToolsShown = computed(() => import.meta.env.DEV && d.isAdmin.value)
// Same count as Matches → Action required for this game (count-defs.ts), so the two never disagree.
const needsAction = computed(() => recordingsWaiting(d.pendingRecordings.value, d.primaryGame.value).length)

// Recent form: the last 5 real matches (deduped, this game only), newest played first.
// Recent form + its averages: ranked/main modes only (Wingman, Deathmatch, Swiftplay… left out — game-queue.ts).
const formMatches = computed(() => recentFormMatches(matches.value, d.primaryGame.value))
const formSquares = computed(() => formMatches.value.map(a => ({
  key: a.id,
  cls: a.won === true ? 'is-w' : a.won === false ? 'is-l' : '',
  label: formSquareLabel(a, m => mapLabel(m)),
})))
const formStats = computed(() => recentFormStats(formMatches.value, {
  game: d.primaryGame.value, acs: d.displayAcs, coachRatingFallback: verdictGame.value || d.primaryGame.value === 'lol',
}))

// Game switch keeps this view mounted: start the new game's Home at the top (the hero), not
// wherever the last game was scrolled to (League showed a hero cut off at the top).
const homeEl = ref<HTMLElement | null>(null)
watch(() => d.primaryGame.value, () => { void nextTick(() => { homeEl.value?.scrollTo({ top: 0 }) }) })

const nextSteps = computed(() => [
  d.status.value.obsConnected
    ? { title: 'Play a match', text: 'Recording starts by itself when the match loads.' }
    : { title: 'Set up recording', text: 'Two minutes in Settings. Recording is optional for match notes.' },
  { title: 'Get your coach note', text: 'Straight after the match: what cost you rounds, in one sentence.' },
  { title: 'Work on one habit', text: 'Your focus is checked automatically over your next games.' },
])

async function runPrimary() {
  if (primary.value === 'open_last_match' && last.value && lastIsReport.value) await router.push(`/report/${last.value.match_id}`).catch(() => {})
  else if (primary.value === 'open_last_match' && last.value) await d.openAnalysisRow(last.value)
  else if (primary.value === 'setup_recording') await d.router.push('/settings?tab=recording')
  else {
    checking.value = true
    checkMessage.value = ''
    try {
      checkMessage.value = focusSyncMessage((await window.api.app.syncFocus?.()) ?? null)
    } catch {
      checkMessage.value = focusSyncMessage({ ok: false, reason: 'sync_failed', uploaded: 0, skipped: 0, latest: null })
    } finally {
      checking.value = false
    }
  }
}
</script>

<template>
  <div ref="homeEl" class="home3">
    <DashboardBanners />
    <FocusLoopV3 v-if="d.isValorant.value" :last-drill="d.trainerLastSession.value" @shown="loopShown = $event" @action="loopAction = $event" />

    <UfHeroBand :art="heroArt" :agent="heroAgent" :tone="tone" :result="last ? resultWord(last.won) : ''"
      :meta="last ? heroMeta : homeLoading ? '' : 'No analysed matches yet'" :art-position="d.isValorant.value ? 'center 40%' : 'center'">
      <div v-if="homeLoading" role="status" aria-label="Loading your last match"><UfSkeleton :w="320" :h="112" /></div>
      <div v-else-if="score" class="uf-d1" :class="{ 'uf-reveal': fromSkeleton }" :aria-label="`${score.won} to ${score.lost}`">
        {{ score.won }}<span class="home3-dash">–</span>{{ score.lost }}
      </div>
      <div v-else-if="last" class="uf-d2">{{ mapLabel(last.map) || d.theme.value.name }}</div>
      <div v-else class="uf-d2">Your coach is ready</div>
      <template #stats>
        <template v-if="homeLoading"><UfSkeleton v-for="i in 3" :key="i" :w="110" :h="26" /></template>
        <span v-for="s in heroStats" :key="s.l" class="home3-stat" :class="{ 'uf-reveal': fromSkeleton }"><span class="uf-d4">{{ s.v }}</span><span class="uf-t4">{{ s.l }}</span></span>
      </template>
    </UfHeroBand>

    <HomeRankStrip v-if="d.isValorant.value" class="home3-rank" />

    <div class="home3-body" :class="{ 'uf-refreshing': d.refreshing.value }">
      <div class="home3-main">
        <SessionCoachV3 v-if="d.isValorant.value" @warmup="d.router.push('/training')" />
        <p v-if="d.refreshFailed.value && !homeLoading" class="uf-t4 home3-stale" role="status">
          Couldn't refresh · showing your last data
          <button type="button" class="uf-link" @click="d.retryRefresh()">Retry</button>
        </p>
        <HomePregameV3 />
        <StartingReportCardV3 :game="d.primaryGame.value" mode="home" />
        <HomeLiveStatus v-if="live" :status="live" :busy="d.stopping.value" @stop="d.stopRecording()" @open="d.router.push('/recordings')" @review="openReadyCoaching" />
        <section v-if="!loopOn" class="uf-rise uf-d2s home3-coach" aria-label="Coach">
          <p class="home3-coach-k"><img :src="upforgeIcon" alt="" width="16" height="16"><span class="uf-t4" style="color: var(--uf-muted)">Your coach</span></p>
          <p v-if="stateNote" class="home3-state uf-t4" :data-kind="stateNote.kind"><span class="uf-label">{{ stateNote.label }}</span> {{ stateNote.line }}</p>
          <div v-if="coachPending" class="home3-coach-skel" role="status" aria-label="Loading your coach">
            <UfSkeleton :w="'min(760px, 100%)'" :h="30" />
            <UfSkeleton :w="'min(520px, 80%)'" :h="30" />
            <UfSkeleton :w="'min(420px, 60%)'" :h="16" />
          </div>
          <template v-else-if="coach">
            <p v-if="coachMatch" class="uf-t4 home3-source">About: {{ coachMatch.label }}</p>
            <p class="uf-t1" :class="{ 'uf-reveal': fromSkeleton }">{{ coach.headline }}</p>
            <p v-if="coach.next" class="uf-t2">{{ coach.next }}</p>
            <p v-if="coachMismatch" class="uf-t4 home3-source">{{ coachMismatch }}</p>
            <!-- Match report: the full free data report for the last synced match (named, as it can differ from the hero) -->
            <button v-if="reportMatchId" type="button" class="uf-link" style="align-self: flex-start" @click="openReport">Open match report{{ focusMatch ? ` · ${focusMatch.label}` : '' }} →</button>
          </template>
          <template v-else>
            <p class="uf-t1">{{ d.status.value.obsConnected ? 'Play a match and your coach will read it.' : d.isValorant.value ? 'Check your recent matches and your coach reads them.' : 'Set up recording and play a match. Your coach reads it straight after.' }}</p>
            <p class="uf-t2">{{ d.isValorant.value ? 'For Valorant, your recent matches can be checked now — no recording needed.' : d.emptyCoachingMessage.value }}</p>
          </template>
        </section>

        <div v-if="homeLoading" class="home3-actions" aria-hidden="true">
          <UfSkeleton :w="210" :h="46" /><UfSkeleton :w="150" :h="46" />
        </div>
        <div v-else class="uf-rise uf-d3s home3-actions">
          <UfButton :variant="(gameSetupShown && primary !== 'open_last_match') || (loopOn && loopAction) ? 'secondary' : 'primary'" :icon="primary === 'open_last_match' ? 'play' : primary === 'setup_recording' ? 'settings' : 'analyse'"
            :disabled="checking" @click="runPrimary">{{ checking ? 'Checking…' : PRIMARY_LABEL[primary] }}</UfButton>
          <UfButton v-if="recordingSecondary" variant="secondary" icon="settings" title="Recording is only needed for video review"
            @click="d.router.push('/settings?tab=recording')">Set up recording for video review</UfButton>
          <UfButton variant="secondary" icon="matches" @click="d.router.push('/recordings')">All matches</UfButton>
        </div>

        <p v-if="checkMessage && primary === 'check_matches'" class="uf-t3 home3-check-msg" role="status">{{ checkMessage }}</p>

        <!-- After a session: the one match worth an AI review, by the player's focus. A suggestion; nothing starts by itself. -->
        <SessionPickV3 v-if="d.isValorant.value" :recordings="d.pendingRecordings.value" :samples="activeFocus.samples.value" :habit="activeFocus.result.value.focus?.habit ?? null"
          :reviewed="reviewedMatches" :playing="playingNow" :analysing="d.analysingIds.value" @analyse="d.analyseRecording($event)" />

        <button v-if="needsAction" type="button" class="home3-attention" @click="d.router.push({ path: '/recordings', query: { status: 'action_required' } })">
          <span class="home3-dot" />
          <span class="uf-t3">{{ needsAction }} recording{{ needsAction === 1 ? '' : 's' }} waiting for you</span>
          <span class="uf-t4">Upload or analyse in Matches →</span>
        </button>

        <!-- Roster flow: newest unopened coach reply (hidden when there is none). -->
        <CoachRepliesV3 />
        <CoachInvitePromptV3 />

        <template v-if="demoGame">
          <div v-if="!gd.loaded.value" class="home3-block" role="status" :aria-label="`Checking your ${GAME_NAME[demoGame]} setup`">
            <UfSkeleton :w="180" :h="12" /><UfSkeleton :w="'min(520px, 100%)'" :lines="3" />
          </div>
          <section v-else-if="gd.error.value && !gd.setup.value?.ready" class="home3-block" aria-label="Game setup">
            <p class="uf-t2">Couldn't check your {{ GAME_NAME[demoGame] }} setup right now.</p>
            <button type="button" class="uf-link" @click="gd.load(true)">Try again →</button>
          </section>
          <GameSetup v-else-if="gameSetupShown && gd.setup.value" :game="demoGame" :setup="gd.setup.value"
            :busy="gd.cs2.detecting" :error="gd.cs2.detectError" @run="gd.runSetup" />
          <GameHomeSummary v-else :game="demoGame" :data="gd" />
        </template>

        <section v-if="rounds" class="home3-rounds uf-rise uf-d4s" aria-label="Rounds in your last synced match">
          <div class="home3-form-head">
            <p class="uf-label">Rounds · {{ roundsTitle }}</p>
            <span class="home3-legend uf-t4">
              <span><i class="is-w" />Won</span><span><i class="is-l" />Lost</span><span v-if="decided.length"><i class="is-df" />You died first</span>
            </span>
          </div>
          <UfRoundsLine :rounds="rounds.rounds.map(r => ({ won: r.won, marked: r.diedFirst }))" />
          <template v-if="decided.length">
            <p class="uf-label home3-decided">What decided it</p>
            <UfStatRow :items="decided" />
          </template>
        </section>

        <section v-if="homeLoading" class="home3-form" aria-hidden="true">
          <UfSkeleton :w="120" :h="12" />
          <div class="home3-form-skel"><UfSkeleton v-for="i in 4" :key="i" :h="64" /></div>
        </section>
        <section v-else-if="formStats.length" class="home3-form uf-rise uf-d4s" aria-label="Recent form">
          <div class="home3-form-head">
            <p class="uf-label">Form · analysed matches</p>
            <ol class="home3-wl" aria-label="Results, newest first">
              <li v-for="sq in formSquares" :key="sq.key" :class="sq.cls" :title="sq.label" :aria-label="sq.label" />
            </ol>
          </div>
          <UfStatRow :items="formStats" />
        </section>
        <section v-else-if="!demoGame" class="home3-form" aria-label="What happens next">
          <p class="uf-label">What happens next</p>
          <ol class="home3-steps">
            <li v-for="(s, i) in nextSteps" :key="i" class="home3-step">
              <span class="uf-d3" style="color: var(--uf-faint)">{{ String(i + 1).padStart(2, '0') }}</span>
              <span class="uf-t3">{{ s.title }}</span><span class="uf-t4">{{ s.text }}</span>
            </li>
          </ol>
        </section>
      </div>

      <aside class="home3-side" aria-label="Focus, practice and recent matches">
        <!-- Stays mounted under the loop (match sync, focus results, streak badges) but out of sight: one focus on screen. -->
        <HomeFocusPanel v-if="d.isValorant.value" v-show="!loopOn" :key="focusPanelKey" @latest="onFocusLatest" />
        <!-- Every focus the player is working on in this game, with add / drop (Valorant, League, Deadlock). -->
        <FocusesV3 v-if="hasFocusLoop(d.primaryGame.value) && !loopOn" :game="d.primaryGame.value" :skip-newest="d.isValorant.value"
          :heading="d.isValorant.value ? 'More focuses' : 'Your focuses'" @changed="focusPanelKey++" />
        <div v-if="hasFocusLoop(d.primaryGame.value) && !loopOn" class="uf-hair" />

        <template v-if="demoGame === 'cs2' || demoGame === 'deadlock'">
          <GameFiles :game="demoGame" :data="gd" />
          <div class="uf-hair" />
        </template>

        <section v-if="d.isValorant.value" class="home3-block" aria-label="Practice">
          <div class="home3-row-head"><p class="uf-label">Warm-up</p><span v-if="d.trainerSessionCount.value" class="uf-t4">{{ plural(d.trainerSessionCount.value, 'drill') }} done</span></div>
          <template v-if="warmup">
            <p class="uf-t3">{{ warmup.title }}</p>
            <p class="uf-t4" style="color: var(--uf-muted)">{{ warmup.sub }}</p>
          </template>
          <template v-else-if="d.weeklyFocus.value">
            <p class="uf-t3">This week: {{ d.weeklyFocus.value.goal }}</p>
            <p v-if="d.weeklyFocus.value.basis" class="uf-t4" style="color: var(--uf-muted)">Based on: {{ d.weeklyFocus.value.basis }}</p>
          </template>
          <p v-if="d.trainerLastSession.value" class="uf-t4">Last drill: {{ drillDisplayName(d.trainerLastSession.value.scenario) }} · {{ d.trainerLastSession.value.score }}</p>
          <p v-else-if="!d.weeklyFocus.value && !warmup" class="uf-t4" style="color: var(--uf-muted)">A few minutes of aim drills before you queue.</p>
          <span class="home3-links">
            <button type="button" class="uf-link" @click="d.router.push('/training')">Open practice →</button>
          </span>
        </section>
        <div v-if="d.isValorant.value" class="uf-hair" />

        <section class="home3-block" aria-label="Recent matches, newest played first">
          <div class="home3-row-head"><p class="uf-label">Recent</p><button type="button" class="uf-link" @click="d.router.push('/recordings')">All →</button></div>
          <p v-if="weekCount" class="uf-t4">{{ weekCount }} analysed this week</p>
          <template v-if="homeLoading">
            <div v-for="i in 4" :key="i" class="home3-recent home3-recent--skel" aria-hidden="true">
              <span class="home3-recent-text"><UfSkeleton :w="90" :h="14" /><UfSkeleton :w="130" :h="11" /></span>
              <UfSkeleton :w="46" :h="22" />
            </div>
          </template>
          <p v-else-if="!recent.length" class="uf-t4">{{ d.isValorant.value ? 'No matches synced yet.' : 'No analysed matches yet.' }}</p>
          <button v-for="a in recent" :key="a.key" type="button" class="home3-recent" :class="{ 'uf-reveal': fromSkeleton }"
            :title="shortDate(a.playedAt) ? `Played ${shortDate(a.playedAt)}` : undefined" @click="openRecent(a)">
            <span class="home3-recent-text"><span class="uf-t3">{{ mapLabel(a.map) || 'Match' }}</span>
              <span class="uf-t4">{{ [a.agent, recentWhen(a.playedAt), a.analysed ? 'analysed' : null].filter(Boolean).join(' · ') }}</span></span>
            <span v-if="a.score" class="uf-d4"
              :style="{ color: a.won === true ? 'var(--uf-win)' : a.won === false ? 'var(--uf-loss)' : 'var(--uf-bone)' }">{{ a.score.won }}–{{ a.score.lost }}</span>
            <UfIcon v-else name="play" :size="14" />
          </button>
        </section>
      </aside>
    </div>

    <!-- Dev builds only, admins only; quiet, at the very bottom (never in a production build). -->
    <div v-if="devToolsShown" class="home3-dev"><DashboardDevTools /></div>
  </div>
</template>

<style scoped>
.home3 { height: 100%; display: flex; flex-direction: column; overflow-y: auto; background: var(--uf-bg); container-type: inline-size; }
.home3-dash { color: #2a3038; padding: 0 14px; }
.home3-stat { display: inline-flex; gap: 8px; align-items: baseline; }
.home3-rank { padding-left: 40px; padding-right: 40px; }
.home3-body { flex: 1 0 auto; display: flex; }
.home3-main { flex: 1; min-width: 0; padding: 28px 40px 24px; display: flex; flex-direction: column; gap: 22px; }
.home3-coach { display: flex; flex-direction: column; gap: 10px; max-width: 820px; }
.home3-coach p { margin: 0; }
.home3-coach-k { display: flex; gap: 8px; align-items: center; }
.home3-actions { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
.home3-check-msg { margin: 0; }
.home3-attention { display: flex; gap: 12px; align-items: center; padding: 12px 0; background: none; border: 0; border-top: 1px solid var(--uf-line); border-bottom: 1px solid var(--uf-line); cursor: pointer; text-align: left; }
.home3-dot { width: 8px; height: 8px; background: var(--uf-gold); flex: none; }
.home3-form { display: flex; flex-direction: column; gap: 14px; }
.home3-form p { margin: 0; }
.home3-form-head { display: flex; justify-content: space-between; align-items: center; }
.home3-wl { display: flex; gap: 4px; margin: 0; padding: 0; list-style: none; }
.home3-wl li { width: 14px; height: 14px; background: rgba(236, 232, 225, 0.18); }
.home3-wl li.is-w { background: var(--uf-win); }
.home3-wl li.is-l { background: #e8505b; }
.home3-steps { display: flex; margin: 0 -24px; padding: 0; list-style: none; }
.home3-step { flex: 1; display: flex; flex-direction: column; gap: 6px; padding: 0 24px; border-left: 1px solid var(--uf-line); }
.home3-step:first-child { border-left: 0; }
.home3-side { width: 360px; flex: none; border-left: 1px solid var(--uf-line); padding: 26px 30px 18px; display: flex; flex-direction: column; gap: 18px; overflow-y: auto; }
.home3-block { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
.home3-block p { margin: 0; }
.home3-links { display: flex; gap: 18px; }
.home3-row-head { display: flex; justify-content: space-between; align-items: baseline; width: 100%; }
.home3-recent { width: 100%; display: flex; align-items: center; gap: 12px; padding: 9px 0; background: none; border: 0; border-top: 1px solid var(--uf-line); cursor: pointer; text-align: left; color: var(--uf-muted); }
.home3-recent:hover .uf-t3 { color: #fff; }
.home3-recent-text { flex: 1; display: flex; flex-direction: column; gap: 1px; min-width: 0; }
@container (max-width: 1000px) { .home3-body { flex-direction: column; } .home3-side { width: auto; border-left: 0; border-top: 1px solid var(--uf-line); } }
.home3-rounds { display: flex; flex-direction: column; gap: 12px; }
.home3-legend { display: flex; gap: 16px; }
.home3-legend > span { display: inline-flex; align-items: center; gap: 6px; }
.home3-legend i { display: inline-block; width: 9px; height: 9px; }
.home3-legend i.is-w { background: var(--uf-win); }
.home3-legend i.is-l { background: rgba(236, 232, 225, 0.4); }
.home3-legend i.is-df { width: 12px; height: 3px; background: var(--uf-red); }
.home3-decided { margin-top: 14px; }
.home3-coach-skel { display: flex; flex-direction: column; gap: 10px; }
.home3-form-skel { display: grid; grid-template-columns: repeat(4, 1fr); gap: 24px; }
.home3-recent--skel { cursor: default; }
.home3-recent-text :deep(.uf-skel) + :deep(.uf-skel) { margin-top: 5px; }
.home3-stale { margin: 0; display: flex; gap: 10px; align-items: baseline; }
.home3-source { color: var(--uf-muted); }
.home3-state { margin: 0 0 10px; color: var(--uf-muted); display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
.home3-state .uf-label { color: var(--uf-faint); }
.home3-dev { flex: none; padding: 0 40px 20px; opacity: 0.7; }
</style>
