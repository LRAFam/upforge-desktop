<script setup lang="ts">
/**
 * UI v3 match page (VOD review). A v3 shell around the existing, working review pieces:
 * the review context is provided by VODReviewView; this file only changes layout and look.
 * The player, timeline, round log, minimap, notes, comparison and trim logic are unchanged.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useVodReview } from '../../composables/useVodReview'
import { matchRouteKey, recallMatchSummary, rememberMatchSummary, summaryFromTimeline } from '../../composables/vod/match-summary'
import { roundFromQuery } from '../../components/v3/matchpage/valorant/round-link'
import MatchPageHeaderV3 from '../../components/v3/matchpage/MatchPageHeaderV3.vue'
import MatchPageSkeletonV3 from '../../components/v3/matchpage/MatchPageSkeletonV3.vue'
import VodReviewStates from '../../components/vod-review/VodReviewStates.vue'
import VodReviewBody from '../../components/vod-review/VodReviewBody.vue'
import VodComparisonAccess from '../../components/vod-review/VodComparisonAccess.vue'
import VodReviewComparison from '../../components/vod-review/VodReviewComparison.vue'
import VodReviewShortcuts from '../../components/vod-review/VodReviewShortcuts.vue'
import CloudVodActions from '../../components/vod-review/CloudVodActions.vue'
import CloudRetentionBarV3 from '../../components/v3/matchpage/CloudRetentionBarV3.vue'
import TrimRangeModal from '../../components/shared/TrimRangeModal.vue'
import SendToCoachV3 from '../../components/v3/roster-flow/SendToCoachV3.vue'
import SendMatchToCoachV3 from '../../components/v3/roster-flow/SendMatchToCoachV3.vue'
import CoachNotesV3 from '../../components/v3/coach-notes/CoachNotesV3.vue'
import ThisMatchV3 from '../../components/v3/matchpage/ThisMatchV3.vue'
import MatchStatsDrawerV3 from '../../components/v3/matchpage/MatchStatsDrawerV3.vue'
import EnemyHabitsV3 from '../../components/v3/matchpage/EnemyHabitsV3.vue'
import RoundReviewV3 from '../../components/v3/matchpage/RoundReviewV3.vue'
import ReplayViewerV3 from '../../components/v3/matchpage/ReplayViewerV3.vue'
import WhereLookingV3 from '../../components/v3/matchpage/WhereLookingV3.vue'
import ReplayStatsMatchV3 from '../../components/v3/matchpage/ReplayStatsMatchV3.vue'
import EnemyPeeksV3 from '../../components/v3/matchpage/EnemyPeeksV3.vue'
import MatchRoundsStripV3 from '../../components/v3/matchpage/MatchRoundsStripV3.vue'
import { initialSummaryOpen, saveSummaryOpen, summaryContents } from '../../components/v3/matchpage/match-summary-panel'
import { markAnalysisSeen } from '../../composables/useReadyAnalyses'

defineProps<{
  accessOpen: boolean
  savedComparisonId?: string
  activeComparisonId?: string
  trialComparison: boolean
}>()
const workspace = defineModel<boolean>('workspace', { required: true })
const roundsWidth = defineModel<number>('roundsWidth', { required: true })
const detailsWidth = defineModel<number>('detailsWidth', { required: true })
const emit = defineEmits<{
  compare: []
  allowed: [id?: string, trial?: boolean]
  'close-access': []
  'close-comparison': []
  'reset-layout': []
}>()

const route = useRoute()
const {
  comparisonActive,
  videoSrc,
  timelineLoading,
  timelineError,
  trimModalOpen,
  trimStartSec,
  trimEndSec,
  trimLoading,
  trimError,
  trimHint,
  duration,
  confirmVodTrim,
  timeline,
  roundGroups,
  seekToRound,
  updateVideoFrameSize,
  roundLogCollapsed,
  theaterMode,
  toggleTheaterMode,
  setSidePanelTab,
  showInsightsPanel,
} = useVodReview()

// `?round=N` (1-based, as shown on screen) opens the match at that round, e.g. from the post-game
// "Review this round". Seeks once, after the video knows its length.
let roundSeekDone = false
watch([() => route.query.round, roundGroups, duration], ([q, groups, dur]) => {
  if (roundSeekDone || !dur) return
  const wanted = roundFromQuery(q)
  if (wanted == null) return
  const g = groups.find(r => r.roundNumber === wanted)
  if (!g) return
  roundSeekDone = true
  seekToRound(g)
}, { immediate: true })

// Post-game "Review round N" adds `review=1`: offer that round's AI review straight away (1-based).
const autoReviewRound = computed(() => {
  if (route.query.review !== '1') return null
  const r = roundFromQuery(route.query.round)
  return r == null ? null : r + 1
})

// Match summary panel: closed by default so the replay gets the height; the choice is remembered.
const summaryOpen = ref(initialSummaryOpen(typeof localStorage === 'undefined' ? null : localStorage, { autoReview: autoReviewRound.value != null }))
watch(summaryOpen, open => {
  saveSummaryOpen(typeof localStorage === 'undefined' ? null : localStorage, open)
  void nextTick(() => updateVideoFrameSize())
})
// Name what is inside from the sections that rendered (each child root carries data-summary).
const summaryBody = ref<HTMLElement | null>(null)
const summaryNames = ref('')
function readSummaryNames() {
  const el = summaryBody.value
  summaryNames.value = el ? summaryContents(Array.from(el.children, c => (c as HTMLElement).dataset.summary)) : ''
}
let summaryObserver: MutationObserver | null = null
watch(summaryBody, el => {
  summaryObserver?.disconnect()
  summaryObserver = null
  if (!el) { summaryNames.value = ''; return }
  readSummaryNames()
  if (typeof MutationObserver !== 'undefined') {
    summaryObserver = new MutationObserver(readSummaryNames)
    summaryObserver.observe(el, { childList: true })
  }
})
// The toggle row appearing or disappearing changes the video's room too.
watch(summaryNames, () => { void nextTick(() => updateVideoFrameSize()) })
onBeforeUnmount(() => summaryObserver?.disconnect())

// Skip links (keyboard): jump straight to the player, the round log or the notes instead of tabbing
// through every round and event. Panels that are hidden are opened first.
const pageEl = ref<HTMLElement | null>(null)
async function skipTo(target: 'video' | 'rounds' | 'notes') {
  if (theaterMode.value && target !== 'video') toggleTheaterMode()
  if (target === 'rounds') roundLogCollapsed.value = false
  if (target === 'notes' && !showInsightsPanel.value) setSidePanelTab('notes')
  await nextTick()
  const root = pageEl.value
  const el = target === 'video'
    ? root?.querySelector<HTMLElement>('.vb3-ib--play')
    : target === 'rounds'
      ? root?.querySelector<HTMLElement>('.vod-round-log [data-rove][tabindex="0"]') ?? root?.querySelector<HTMLElement>('.vod-round-log button')
      : root?.querySelector<HTMLElement>('.vod-notes-panel')
  el?.focus()
}

// Header facts before the timeline lands: the clicked row, or the last visit to this match.
const routeKey = computed(() => matchRouteKey(route.query))
const summary = computed(() => recallMatchSummary(routeKey.value))
/** Riot match id for Valorant matches (the per-match insight blocks key on it). */
const valorantMatchId = computed(() => {
  const t = timeline.value as unknown as { game?: string; matchId?: string | null } | null
  return t?.game === 'valorant' ? t.matchId ?? null : null
})
watch(timeline, t => { if (t) rememberMatchSummary(routeKey.value, summaryFromTimeline(t)) })

/** What the "This match" links need. `timeline.id` is the recording row, when it is on this PC. */
const thisMatch = computed(() => {
  const t = timeline.value as unknown as { game?: string; matchId?: string | null; id?: string | null } | null
  if (!t) return null
  const id = typeof route.query.id === 'string' ? route.query.id : t.id ?? null
  return { game: t.game ?? 'valorant', matchId: t.matchId ?? null, recordingId: id }
})

// Roster flow: which analysis this page shows, for "Send to coach".
const coachAnalysisId = computed(() => {
  if (timeline.value?.analysisId != null) return timeline.value.analysisId
  const q = Number(route.query.timelineId)
  return Number.isInteger(q) && q > 0 ? q : null
})
watch(coachAnalysisId, id => markAnalysisSeen(id), { immediate: true })
// Coach notes: the coach opened this match from their review queue.
const coachReviewId = computed(() => {
  const q = Number(route.query.coachReviewId)
  return Number.isInteger(q) && q > 0 ? q : null
})
const coachMatchLabel = computed(() => {
  const t = timeline.value as { map?: string | null; agent?: string | null } | null
  return [t?.map, t?.agent].filter(Boolean).join(' · ') || 'This match'
})
</script>

<template>
  <div ref="pageEl" class="vod-review uf-matchpage">
    <nav v-if="!timelineLoading && !timelineError && !comparisonActive && !accessOpen" class="uf-mp-skip" aria-label="Skip to">
      <button type="button" @click="skipTo('video')">Skip to video</button>
      <button v-if="roundGroups.length" type="button" @click="skipTo('rounds')">Skip to round log</button>
      <button type="button" @click="skipTo('notes')">Skip to notes</button>
    </nav>
    <MatchPageSkeletonV3 v-if="timelineLoading" :summary="summary" :workspace="workspace" :rounds-width="roundsWidth" :details-width="detailsWidth" :cloud="!!route.query.archiveId" />
    <MatchPageHeaderV3
      v-if="!timelineLoading && !timelineError"
      v-show="!comparisonActive && !accessOpen"
      class="uf-reveal"
      :workspace="workspace"
      :can-compare="workspace && !!videoSrc"
      @compare="emit('compare')"
      @toggle-workspace="workspace = !workspace"
      @reset-layout="emit('reset-layout')"
    />

    <div v-if="!timelineLoading && !timelineError && coachReviewId != null" v-show="!comparisonActive && !accessOpen" class="uf-mp-coachrow">
      <CoachNotesV3 :review-id="coachReviewId" />
    </div>
    <div v-else-if="!timelineLoading && !timelineError && coachAnalysisId != null" v-show="!comparisonActive && !accessOpen" class="uf-mp-coachrow">
      <SendToCoachV3 :analysis-id="coachAnalysisId" :match-label="coachMatchLabel" />
    </div>
    <!-- Paid coach review of this match (upforge.gg): saves the recording and clips for the coach first. Renders nothing when it is off. -->
    <div v-if="!timelineLoading && !timelineError && coachReviewId == null && thisMatch?.matchId" v-show="!comparisonActive && !accessOpen" class="uf-mp-coachrow">
      <SendMatchToCoachV3 :key="thisMatch.matchId" :game="thisMatch.game" :match-id="thisMatch.matchId" :recording-id="thisMatch.recordingId" />
    </div>
    <ThisMatchV3 v-if="!timelineLoading && !timelineError && thisMatch" v-show="!comparisonActive && !accessOpen" compact :game="thisMatch.game" :match-id="thisMatch.matchId" :recording-id="thisMatch.recordingId" />
    <!-- Match summary: rounds strip, game stats, enemy habits, AI round review and the 2D replay, in one
         collapsible section so the video keeps its height. Children stay mounted (v-show) so their data loads
         and the toggle can name what is inside; empty sections render nothing and are not listed. -->
    <section v-if="!timelineLoading && !timelineError" v-show="!comparisonActive && !accessOpen && summaryNames" class="uf-mp-summary" aria-label="Match summary">
      <button type="button" class="uf-mp-summary-toggle" :aria-expanded="summaryOpen" aria-controls="uf-mp-summary-body" @click="summaryOpen = !summaryOpen">
        <span class="uf-label">Match summary</span>
        <span class="uf-t4">{{ summaryNames }}</span>
        <span class="uf-t4 uf-mp-summary-act">{{ summaryOpen ? 'Hide' : 'Show' }}</span>
      </button>
      <div v-show="summaryOpen" id="uf-mp-summary-body" ref="summaryBody" class="uf-mp-summary-body">
        <MatchRoundsStripV3 data-summary="rounds" />
        <!-- CS2 deep tabs / Valorant rounds-duels-economy / Deadlock replay review (renders nothing for other games). -->
        <MatchStatsDrawerV3 :data-summary="timeline?.game === 'deadlock' ? 'replay review' : 'match stats'" />
        <template v-if="timeline?.game === 'valorant'">
          <!-- Enemy habits this match, from Riot position snapshots. Renders nothing without enough data. -->
          <EnemyHabitsV3 :recording-id="timeline?.id ?? null" data-summary="enemy habits" />
          <!-- Your deaths this match on the minimap and which way you faced (renders nothing without data). -->
          <WhereLookingV3 data-summary="where you were looking" />
          <!-- First bullet, running near enemies this match, from the replay (renders nothing without data). -->
          <ReplayStatsMatchV3 data-summary="shooting and movement" />
          <!-- What the other team kept doing: repeat first peeks by enemy agent, from the replay (renders nothing without lines). -->
          <EnemyPeeksV3 :match-id="valorantMatchId" data-summary="what the other team kept doing" />
          <!-- 2D round viewer from the match replay (only when the app uploaded and the server parsed it). -->
          <ReplayViewerV3 data-summary="2D replay" />
        </template>
        <!-- AI round review (Valorant; CS2 from the demo): hidden unless enabled (flag + API) and the match was analysed. -->
        <RoundReviewV3 v-if="timeline?.game === 'valorant' || timeline?.game === 'cs2'" :auto-round="autoReviewRound" data-summary="AI round review" />
      </div>
    </section>
    <CloudVodActions v-if="route.query.archiveId && !timelineLoading && !timelineError" v-show="!comparisonActive && !accessOpen" />
    <!-- Cloud retention: countdown (keep / download) or "Full video no longer stored"; silent when playing from this PC. -->
    <CloudRetentionBarV3 v-if="!timelineLoading && !timelineError" v-show="!comparisonActive && !accessOpen" />
    <VodReviewStates v-if="timelineError && !timelineLoading" />
    <VodReviewBody v-else-if="!timelineLoading" v-show="!comparisonActive && !accessOpen" v-model:rounds-width="roundsWidth" v-model:details-width="detailsWidth" :workspace="workspace" class="uf-reveal" />

    <VodComparisonAccess v-if="accessOpen" :comparison-id="savedComparisonId" @allowed="(id?: string, trial?: boolean) => emit('allowed', id, trial)" @close="emit('close-access')" />
    <VodReviewComparison v-if="comparisonActive" :initial-comparison-id="activeComparisonId" :trial="trialComparison" @close="emit('close-comparison')" />

    <VodReviewShortcuts v-if="!comparisonActive && !accessOpen" />

    <TrimRangeModal
      :show="trimModalOpen"
      title="Trim VOD"
      confirm-label="Trim VOD"
      :duration="duration"
      :start-sec="trimStartSec"
      :end-sec="trimEndSec"
      :loading="trimLoading"
      :error="trimError"
      :hint="trimHint"
      @close="trimModalOpen = false"
      @confirm="confirmVodTrim"
      @update:start-sec="trimStartSec = $event"
      @update:end-sec="trimEndSec = $event"
    />
  </div>
</template>

<style scoped>
@import '../../components/vod-review/vod-review.css';

/* Layout: same container contract as the classic view (the workspace layout queries it). */
.uf-matchpage { position: relative; display: flex; flex-direction: column; height: 100%; overflow: hidden; color: var(--uf-bone); container-type: inline-size; container-name: review-workspace; }

/* v3 restyle of the shared review pieces — surfaces flat, square, hairlines, no glow. */
.uf-matchpage.vod-review { background: var(--uf-bg); }
.uf-matchpage :deep(.vod-round-log),
.uf-matchpage :deep(.vod-side-panel),
.uf-matchpage :deep(.vod-intel-panel),
.uf-matchpage :deep(.vod-notes-panel) { background: var(--uf-chrome); box-shadow: inset 1px 0 0 var(--uf-line); }
.uf-matchpage :deep(.vod-cinema) { background: #07090c; }
.uf-matchpage :deep(.vod-cinema-frame) { box-shadow: 0 0 0 1px var(--uf-line); }
.uf-matchpage :deep(.vod-transport) { background: var(--uf-chrome); border-top: 1px solid var(--uf-line); }
.uf-matchpage :deep(.vod-transport-inner) { border-radius: 0; border-color: var(--uf-line); background: transparent; box-shadow: none; }
.uf-matchpage :deep(.vod-toolbar-btn),
.uf-matchpage :deep(.vod-side-tab) { border-radius: 0; font-family: var(--uf-body); font-size: 13px; letter-spacing: 0; text-transform: none; }
.uf-matchpage :deep(.vod-toolbar-btn--active),
.uf-matchpage :deep(.vod-side-tab--active) { border-color: transparent; background: transparent; color: var(--uf-bone); box-shadow: inset 0 -2px 0 var(--uf-red); }
.uf-matchpage :deep(.vod-round-card) { border-radius: 0; }
.uf-matchpage :deep(.vod-round-event + .vod-round-event) { border-top-color: var(--uf-line); }
.uf-matchpage :deep(.vod-intel-brief) { box-shadow: none; border-radius: 0; }
.uf-matchpage :deep(.rounded-lg),
.uf-matchpage :deep(.rounded-xl),
.uf-matchpage :deep(.rounded-2xl) { border-radius: 2px; }
.uf-mp-coachrow:empty { display: none; }
/* Skip links: off-screen until focused, then a bar over the top of the page. */
.uf-mp-skip { position: absolute; z-index: 60; top: 0; left: 0; display: flex; gap: 8px; padding: 8px 40px; transform: translateY(-120%); background: var(--uf-raised); border-bottom: 1px solid var(--uf-line-2); }
.uf-mp-skip:focus-within { transform: none; }
.uf-mp-skip button { padding: 6px 10px; background: none; border: 1px solid var(--uf-line-2); color: var(--uf-bone); font: 500 13px/1 var(--uf-body); cursor: pointer; }
.uf-mp-skip button:focus-visible { outline: 2px solid var(--uf-bone); outline-offset: 2px; }
.uf-mp-summary { flex: none; border-bottom: 1px solid var(--uf-line); }
.uf-mp-summary-toggle { display: flex; align-items: center; gap: 12px; width: 100%; padding: 9px 40px; background: none; border: 0; color: var(--uf-faint); cursor: pointer; text-align: left; }
.uf-mp-summary-toggle .uf-label { color: var(--uf-bone); }
.uf-mp-summary-toggle:hover, .uf-mp-summary-toggle:focus-visible { background: var(--uf-hover); }
.uf-mp-summary-toggle:hover .uf-mp-summary-act { color: var(--uf-bone); }
.uf-mp-summary-act { margin-left: auto; }
/* Open: scrolls inside its own box so the replay below never drops off the screen. */
.uf-mp-summary-body { max-height: 42vh; overflow-y: auto; overscroll-behavior: contain; padding-bottom: 8px; }
.uf-mp-summary-body > :not(.msd) { margin-left: 40px; margin-right: 40px; }
.uf-mp-summary-body > .msd { border-bottom: 0; border-top: 1px solid var(--uf-line); }
.uf-mp-coachrow { padding: 8px 40px 0; }
</style>
