<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue'
import type { PendingRecording } from '../../env.d.ts'
import { useDashboard } from '../../composables/useDashboard'
import { usePrimaryGame } from '../../composables/usePrimaryGame'
import { MOCK_NEEDS_YOU_RECORDINGS } from '../../lib/dashboard-needs-you-mock'
import {
  formatRelativeTime,
  formatFileSize,
  recordingRowStats,
} from '../../lib/dashboard-match-row'
import {
  recordingMapImage,
  recordingMapLabel,
  recordingPlayerAccent,
  recordingPlayerImage,
  recordingPlayerLabel,
} from '../../lib/recording-display'
import { isDisplayableGameMode } from '../../lib/valorant'
import { analyseDeferredTitle } from '../../lib/analyse-gate'
import {
  canOpenTimeline,
  canWatchRawRecording,
  recordingDemoBadge,
  recordingDemoPending,
  demoPendingSectionHint,
  demoPendingSectionTitle,
  timelineBlockedShortLabel,
} from '../../lib/recording-demo-status'
import { demoDownloadProgressLabel, demoDownloadBadgeLabel } from '../../lib/demo-download-progress'
import { recordingStatusBadge } from '../../lib/recording-status'
import { recordingNeedsUserAction } from '../../lib/recording-library'
import DemoAttachGuide from '../DemoAttachGuide.vue'
import DemoAttachPickerModal from '../shared/DemoAttachPickerModal.vue'
import { uiV3 } from '../../lib/ui-v3'
import UfButton from '../v3/UfButton.vue'
import { formatMatchDate, matchMapArt, matchMapLabel } from '../v3/matches/match-meta'

const props = defineProps<{ preview?: boolean }>()

const { primaryGame } = usePrimaryGame()
const {
  pendingRecordings,
  analysingIds,
  recIsSyncingMatchStats,
  savingIds,
  bulkAnalysablePending,
  analyseOldestPending,
  analyseRecording,
  saveRecording,
  dismissRecording,
  openRecordingReview,
  recAnalysisReady,
  recCanRetryMatchStats,
  recAnalysisActionLabel,
  recInFlight,
  recIsDeferred,
  recAnalysisBlockedLabel,
  recAnalysisStatusShort,
  recUploadProgress,
  recPipelineLabel,
  formatMode,
  demoDownloadProgress,
  router,
} = useDashboard()

const badgeTick = ref(Date.now())
let badgeTimer: ReturnType<typeof setInterval> | undefined

onMounted(() => {
  badgeTimer = setInterval(() => { badgeTick.value = Date.now() }, 60_000)
})

onUnmounted(() => {
  if (badgeTimer) clearInterval(badgeTimer)
})

/** Re-evaluate demo-pending badges every minute. */
function demoBadge(rec: PendingRecording): string | null {
  void badgeTick.value
  if (
    (rec.game === 'cs2' || rec.game === 'deadlock')
    && demoDownloadProgress.value
    && recordingDemoPending(rec)
  ) {
    return demoDownloadBadgeLabel(
      demoDownloadProgress.value,
      rec.game as 'cs2' | 'deadlock',
    ) ?? recordingDemoBadge(rec)
  }
  return recordingDemoBadge(rec)
}

const rows = computed(() => {
  const source = props.preview ? MOCK_NEEDS_YOU_RECORDINGS : pendingRecordings.value
  return source.filter((rec) => rec.game === primaryGame.value)
})

const actionableRows = computed(() => rows.value.filter(recordingNeedsUserAction))
const readyNowRows = computed(() => actionableRows.value.filter((rec) => !recordingDemoPending(rec)))
const demoPendingRows = computed(() => actionableRows.value.filter((rec) => recordingDemoPending(rec)))

const demoSectionHint = computed(() => {
  if (demoDownloadProgress.value) {
    return demoDownloadProgressLabel(
      demoDownloadProgress.value,
      primaryGame.value === 'deadlock' ? 'deadlock' : primaryGame.value === 'cs2' ? 'cs2' : undefined,
    )
  }
  return demoPendingSectionHint(primaryGame.value)
})

const sectionedRows = computed(() => {
  const sections: Array<{ key: string; title: string; hint?: string; tone: string; rows: PendingRecording[] }> = []
  if (readyNowRows.value.length) {
    sections.push({
      key: 'ready',
      title: 'Ready now',
      tone: 'text-emerald-400/90',
      rows: readyNowRows.value.slice(0, 2),
    })
  }
  if (demoPendingRows.value.length) {
    sections.push({
      key: 'demo',
      title: demoPendingSectionTitle(primaryGame.value),
      hint: demoSectionHint.value,
      tone: 'text-blue-300/90',
      rows: demoPendingRows.value.slice(0, 2),
    })
  }
  return sections
})

const shownActionCount = computed(() =>
  sectionedRows.value.reduce((total, section) => total + section.rows.length, 0),
)
const hiddenActionCount = computed(() => Math.max(0, actionableRows.value.length - shownActionCount.value))

function openAllActions() {
  if (props.preview) return
  void router.push('/history')
}

function scoreLine(rec: PendingRecording): string {
  const ally = rec.timeline?.finalScore?.allyScore
  const enemy = rec.timeline?.finalScore?.enemyScore
  if (ally != null && enemy != null) return `${ally} – ${enemy}`
  return '-'
}

function canReviewVod(rec: PendingRecording): boolean {
  return canWatchRawRecording(rec)
}

function onWatchRecording(rec: PendingRecording) {
  if (props.preview) return
  openRecordingReview(rec, 'raw')
}

function onOpenTimeline(rec: PendingRecording) {
  if (props.preview) return
  openRecordingReview(rec, 'timeline')
}

function showSaveToCloud(rec: PendingRecording): boolean {
  return !rec.clipsOnly && !rec.cloudArchived && !rec.jobId && !recInFlight(rec) && !rec.pipelineArchiveOnly
}

function statusLabel(rec: PendingRecording): string {
  if (recInFlight(rec) || recIsDeferred(rec)) return recPipelineLabel(rec) || 'Working…'
  if (rec.lastAnalysisError) return 'Analysis failed. Retry or review the VOD.'
  if (recAnalysisReady(rec)) return 'Ready for AI coaching'
  if (recordingDemoPending(rec)) return recAnalysisStatusShort(rec)
  return recAnalysisStatusShort(rec)
}

function statusTone(rec: PendingRecording): string {
  if (recInFlight(rec)) return 'text-blue-300/90'
  if (rec.lastAnalysisError) return 'text-amber-300/90'
  if (rec.matchStatsSyncPaused) return 'text-amber-300/90'
  if (recAnalysisReady(rec)) return 'text-emerald-300/90'
  if (rec.analysisReadiness?.state === 'syncing' || rec.analysisReadiness?.state === 'waiting_match_data' || rec.analysisReadiness?.state === 'finalizing') {
    return 'text-blue-300/90'
  }
  return 'text-gray-400'
}

const demoScans = ref(new Set<string>())
const demoScanErrors = ref<Record<string, string>>({})

async function checkSteam(rec: PendingRecording) {
  if (props.preview || demoScans.value.has(rec.id)) return
  demoScans.value.add(rec.id)
  delete demoScanErrors.value[rec.id]
  try {
    const result = await window.api.recordings.refreshDemoTimeline(rec.id)
    if (!result.ok) {
      demoScanErrors.value[rec.id] = result.analysisReadiness?.message || 'Demo not found. Check Steam and try again.'
    }
  } catch {
    demoScanErrors.value[rec.id] = 'Could not check Steam. Try again.'
  } finally {
    demoScans.value.delete(rec.id)
  }
}

const demoPickerRec = ref<PendingRecording | null>(null)

function openDemoPicker(rec: PendingRecording) {
  if (props.preview) return
  demoPickerRec.value = rec
}

function closeDemoPicker() {
  demoPickerRec.value = null
}

async function onDemoAttached() {
  demoPickerRec.value = null
}

/** v3: the one primary action is AI analysis, and only when it can run now. */
function canAnalyseNow(rec: PendingRecording): boolean {
  return !rec.clipsOnly && (recAnalysisReady(rec) || recCanRetryMatchStats(rec) || !!rec.lastAnalysisError)
    && !recInFlight(rec) && !recIsSyncingMatchStats(rec) && !recIsDeferred(rec) && !analysingIds.value.has(rec.id)
}
function v3ResultColor(rec: PendingRecording): string | undefined {
  const won = recordingRowStats(rec).won
  return won == null ? undefined : won ? 'var(--uf-win)' : 'var(--uf-loss)'
}

function onAnalyse(rec: PendingRecording) {
  if (props.preview) return
  void analyseRecording(rec.id)
}

function onSave(rec: PendingRecording) {
  if (props.preview) return
  void saveRecording(rec.id)
}

function onRemove(rec: PendingRecording) {
  if (props.preview) return
  void dismissRecording(rec.id)
}

</script>

<template>
  <!-- UI v3: hairline rows, square corners, one red action (Run AI analysis), the rest secondary or links. -->
  <section v-if="uiV3" class="aq3" aria-label="Matches that need you">
    <header class="aq3-head">
      <span class="uf-label">Needs you</span>
      <span class="uf-t4">{{ hiddenActionCount > 0 ? `Showing ${shownActionCount} of ${actionableRows.length}` : `${actionableRows.length} ${actionableRows.length === 1 ? 'match' : 'matches'}` }}</span>
    </header>
    <p v-if="actionableRows.length === 0" class="uf-t4 aq3-empty">Nothing needs you right now. A match shows up here when it's ready for your next step.</p>
    <template v-else>
      <div v-for="section in sectionedRows" :key="section.key" class="aq3-section">
        <p v-if="sectionedRows.length > 1 || section.hint" class="uf-t4 aq3-section-head">{{ section.title }}<template v-if="section.hint"> · {{ section.hint }}</template></p>
        <article v-for="rec in section.rows" :key="rec.id" class="aq3-row">
          <div class="aq3-thumb"><img v-if="matchMapArt(rec.game, rec.map)" :src="matchMapArt(rec.game, rec.map)" alt=""></div>
          <img v-if="recordingPlayerImage(rec)" :src="recordingPlayerImage(rec)" alt="" class="aq3-agent">
          <div class="aq3-main">
            <span class="uf-t3">{{ matchMapLabel(rec.game, rec.map) }} · {{ recordingPlayerLabel(rec) }}</span>
            <span class="uf-t4">
              {{ formatMatchDate(rec.recordedAt) }}<template v-if="isDisplayableGameMode(rec.gameMode)"> · {{ formatMode(rec.gameMode) }}</template><template v-if="recordingRowStats(rec).kills != null"> · {{ recordingRowStats(rec).kills }}/{{ recordingRowStats(rec).deaths }}/{{ recordingRowStats(rec).assists }} K/D/A</template><template v-if="rec.productionFixture"> · Production fixture</template>
            </span>
            <span class="uf-t4" :class="{ 'uf-live': recInFlight(rec) }" :style="{ color: rec.lastAnalysisError ? 'var(--uf-gold)' : 'var(--uf-muted)' }">
              {{ statusLabel(rec) }}<template v-if="recUploadProgress(rec) != null"> · {{ Math.round(recUploadProgress(rec)!) }}%</template><template v-if="demoBadge(rec)"> · {{ demoBadge(rec) }}</template>
            </span>
            <span v-if="demoScanErrors[rec.id]" role="status" class="uf-t4" style="color: var(--uf-gold)">{{ demoScanErrors[rec.id] }}</span>
          </div>
          <span v-if="scoreLine(rec) !== '-'" class="uf-d4 aq3-score" :style="{ color: v3ResultColor(rec) }">{{ scoreLine(rec).replace(' – ', '–') }}</span>
          <span v-else class="aq3-score" />
          <div class="aq3-actions">
            <UfButton v-if="!rec.clipsOnly" variant="primary" icon="analyse" :disabled="preview || !canAnalyseNow(rec)"
              :title="recIsDeferred(rec) ? analyseDeferredTitle() : recAnalysisReady(rec) ? 'Upload + AI coaching report' : recCanRetryMatchStats(rec) ? 'Fetch Riot match stats again (keep Riot Client open)' : recAnalysisBlockedLabel(rec)"
              @click="onAnalyse(rec)">
              {{ analysingIds.has(rec.id) || recIsSyncingMatchStats(rec) ? 'Working…' : recAnalysisActionLabel(rec) }}
            </UfButton>
            <UfButton v-if="canReviewVod(rec)" icon="play" :disabled="preview" @click="onWatchRecording(rec)">Watch</UfButton>
            <div class="aq3-links">
              <button v-if="canReviewVod(rec) && canOpenTimeline(rec)" type="button" class="uf-link" :disabled="preview" @click="onOpenTimeline(rec)">Open timeline</button>
              <button v-if="rec.game === 'cs2' && recordingDemoPending(rec)" type="button" class="uf-link" :disabled="preview || demoScans.has(rec.id) || rec.analysisReadiness?.state === 'syncing'" @click="checkSteam(rec)">{{ demoScans.has(rec.id) ? 'Checking Steam…' : 'Check Steam' }}</button>
              <button v-if="recordingDemoPending(rec)" type="button" class="uf-link" :disabled="preview" @click="openDemoPicker(rec)">Pick the replay file</button>
              <button v-if="showSaveToCloud(rec)" type="button" class="uf-link" :disabled="preview || savingIds.has(rec.id)" title="Backup only. No AI analysis." @click="onSave(rec)">{{ savingIds.has(rec.id) ? 'Saving…' : 'Save to cloud' }}</button>
              <button type="button" class="uf-link aq3-remove" :disabled="preview || recInFlight(rec)" title="Remove this match and delete the local file" @click="onRemove(rec)">Remove</button>
            </div>
          </div>
        </article>
      </div>
    </template>
    <footer v-if="!preview && (hiddenActionCount > 0 || bulkAnalysablePending.length > 1)" class="aq3-foot">
      <button v-if="hiddenActionCount > 0" type="button" class="uf-link" @click="openAllActions">View all {{ actionableRows.length }} in Matches</button>
      <button v-else type="button" class="uf-link" @click="analyseOldestPending">Analyse next in queue</button>
    </footer>
    <DemoAttachPickerModal
      v-if="demoPickerRec"
      :show="!!demoPickerRec"
      :recording-id="demoPickerRec.id"
      :game="demoPickerRec.game"
      :map="demoPickerRec.map"
      :recorded-at="demoPickerRec.recordedAt"
      @close="closeDemoPicker"
      @attached="onDemoAttached"
    />
  </section>
  <div v-else class="dash-panel overflow-hidden flex-shrink-0 border border-amber-500/15">
    <div class="px-4 py-3 border-b border-white/[0.07] flex items-start justify-between gap-3 bg-amber-500/[0.04]">
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <span class="flex h-5 w-5 items-center justify-center rounded-md bg-amber-500/15 text-amber-300 text-[12px] font-black">!</span>
          <p class="text-[12px] font-bold uppercase tracking-[0.14em] text-amber-300">Action required</p>
        </div>
        <p class="text-[12px] text-gray-500 mt-1 leading-snug max-w-xl">
          Sessions where you can take the next step now.
        </p>
      </div>
      <span class="text-[12px] text-gray-500 flex-shrink-0 pt-0.5">
        {{ hiddenActionCount > 0 ? `Showing ${shownActionCount} of ${actionableRows.length}` : `${actionableRows.length} ${actionableRows.length === 1 ? 'action' : 'actions'}` }}
      </span>
    </div>

    <div v-if="actionableRows.length === 0" class="px-4 py-5 text-[12px] text-gray-500 border-t border-white/[0.05]">
      Nothing needs your attention. UpForge will surface a session here when it is ready for input.
    </div>

    <template v-else>
      <div v-for="section in sectionedRows" :key="section.key">
        <div class="px-4 pt-3 pb-1">
          <p class="text-[12px] font-bold uppercase tracking-[0.14em]" :class="section.tone">{{ section.title }}</p>
          <p v-if="section.hint" class="text-[12px] text-gray-600 mt-1 leading-snug max-w-xl">{{ section.hint }}</p>
        </div>
        <ul class="divide-y divide-white/[0.05] p-3 pt-2 space-y-3">
          <li
            v-for="rec in section.rows"
            :key="rec.id"
            class="needs-you-card relative overflow-hidden rounded-2xl border border-white/[0.09]"
          >
        <img
          v-if="recordingMapImage(rec)"
          :src="recordingMapImage(rec)"
          alt=""
          class="absolute inset-0 w-full h-full object-cover object-center scale-105"
        />
        <div
          class="absolute inset-0 opacity-40"
          :style="recordingPlayerAccent(rec) ? { background: `radial-gradient(ellipse at 72% 38%, ${recordingPlayerAccent(rec)}55, transparent 58%)` } : undefined"
        />
        <div class="absolute inset-0 bg-gradient-to-r from-[#0a0a0a]/96 via-[#0a0a0a]/82 to-[#0a0a0a]/55" />
        <div class="absolute inset-0 bg-gradient-to-b from-[#0a0a0a]/50 via-transparent to-[#0a0a0a]/94" />

        <div class="relative z-10 p-4 flex flex-col gap-3">
          <div class="flex-1 min-w-0 flex flex-col">
            <div class="flex items-start justify-between gap-2">
              <div>
                <p class="text-[12px] font-bold uppercase tracking-[0.16em] text-gray-500">
                  {{ recordingMapLabel(rec) }}
                  <span v-if="isDisplayableGameMode(rec.gameMode)" class="text-gray-600"> · {{ formatMode(rec.gameMode) }}</span>
                </p>
                <p class="text-3xl font-black text-white tabular-nums leading-none mt-1">{{ scoreLine(rec) }}</p>
              </div>
              <span
                v-if="recordingRowStats(rec).won != null"
                class="text-[12px] font-black px-2 py-1 rounded-md uppercase tracking-wide flex-shrink-0"
                :class="recordingRowStats(rec).won ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25' : 'bg-red-500/15 text-red-400 border border-red-500/25'"
              >{{ recordingRowStats(rec).won ? 'Win' : 'Loss' }}</span>
            </div>

            <div class="flex items-end gap-3 mt-3">
              <img
                v-if="recordingPlayerImage(rec)"
                :src="recordingPlayerImage(rec)"
                alt=""
                class="w-[72px] h-[80px] object-cover object-top drop-shadow-[0_8px_20px_rgba(0,0,0,0.55)] flex-shrink-0"
              />
              <div class="min-w-0 pb-1">
                <p class="text-base font-black text-white truncate">{{ recordingPlayerLabel(rec) }}</p>
                <p class="text-[12px] text-gray-500 mt-0.5">
                  {{ formatRelativeTime(new Date(rec.recordedAt).toISOString()) }}
                  <span v-if="rec.fileSizeBytes" class="text-gray-600"> · {{ formatFileSize(rec.fileSizeBytes) }}</span>
                </p>
                <div class="flex flex-wrap items-center gap-2 mt-2">
                  <template v-for="badge in [recordingStatusBadge(rec)]" :key="badge.label">
                    <span
                      class="inline-flex items-center rounded-md px-1.5 py-0.5 text-[12px] font-bold uppercase tracking-wide ring-1"
                      :class="badge.class"
                    >{{ badge.label }}</span>
                  </template>
                  <span
                    v-if="rec.productionFixture"
                    class="rounded-md border border-amber-500/30 bg-amber-500/[0.08] px-1.5 py-0.5 text-[12px] font-bold uppercase tracking-wide text-amber-300"
                  >Production fixture</span>
                  <span
                    v-if="demoBadge(rec)"
                    class="text-[12px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md border"
                    :class="recordingDemoPending(rec)
                      ? 'text-blue-300/90 border-blue-500/25 bg-blue-500/10'
                      : 'text-emerald-300/90 border-emerald-500/25 bg-emerald-500/10'"
                  >{{ demoBadge(rec) }}</span>
                  <span v-if="recordingRowStats(rec).kills != null" class="text-[12px] font-mono font-bold tabular-nums text-gray-200">
                    {{ recordingRowStats(rec).kills }}<span class="text-gray-600 font-semibold">/</span>{{ recordingRowStats(rec).deaths }}<span class="text-gray-600 font-semibold">/</span>{{ recordingRowStats(rec).assists }}
                    <span class="text-[12px] font-bold text-gray-600 ml-1 uppercase">K/D/A</span>
                  </span>
                  <span
                    v-if="recordingRowStats(rec).hs_pct != null"
                    class="text-[12px] font-bold tabular-nums"
                    :class="recordingRowStats(rec).hs_pct! >= 25 ? 'text-orange-400' : 'text-gray-400'"
                  >{{ recordingRowStats(rec).hs_pct }}% HS</span>
                </div>
              </div>
            </div>

            <p class="text-[12px] mt-3 leading-snug" :class="statusTone(rec)">
              <svg
                v-if="!rec.matchStatsSyncPaused && (recInFlight(rec) || rec.analysisReadiness?.state === 'syncing' || (rec.game !== 'cs2' && rec.analysisReadiness?.state === 'waiting_match_data') || rec.analysisReadiness?.state === 'finalizing')"
                class="inline w-3 h-3 mr-1 -mt-px animate-spin"
                fill="none"
                viewBox="0 0 24 24"
              ><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>
              {{ statusLabel(rec) }}
            </p>
            <div
              v-if="recUploadProgress(rec) != null"
              class="mt-2 h-1 w-full max-w-xs overflow-hidden rounded-full bg-white/[0.06]"
            >
              <div
                class="h-full rounded-full bg-blue-500/80 transition-all duration-300"
                :style="{ width: recUploadProgress(rec)! + '%' }"
              />
            </div>

            <div v-if="rec.game === 'cs2' && recordingDemoPending(rec)" class="mt-2">
              <button
                type="button"
                class="rounded border border-white/15 px-3 py-1.5 text-[12px] font-semibold text-blue-200 hover:bg-white/[0.05] disabled:opacity-50"
                :disabled="preview || demoScans.has(rec.id) || rec.analysisReadiness?.state === 'syncing'"
                @click="checkSteam(rec)"
              >{{ demoScans.has(rec.id) ? 'Checking Steam…' : 'Check Steam' }}</button>
              <p v-if="demoScanErrors[rec.id]" role="status" class="mt-1 text-[12px] text-amber-300">{{ demoScanErrors[rec.id] }}</p>
            </div>

            <DemoAttachGuide
              v-if="recordingDemoPending(rec)"
              :game="rec.game"
              compact
              class="mt-3"
            />
          </div>

          <div class="flex flex-wrap gap-2 rounded-xl border border-white/12 bg-black/28 backdrop-blur-sm p-2">
            <button
              v-if="canReviewVod(rec)"
              type="button"
              class="flex-1 min-w-[120px] px-3 py-2 rounded-lg text-[12px] font-semibold text-white bg-[#1b1d22] hover:bg-[#252831] border border-white/20 transition-colors text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
              :disabled="preview"
              @click="onWatchRecording(rec)"
            >
              <span class="block">Watch recording</span>
              <span class="block text-[12px] font-medium text-gray-300/85 mt-0.5">Video only</span>
            </button>

            <button
              v-if="canReviewVod(rec)"
              type="button"
              class="flex-1 min-w-[120px] px-3 py-2 rounded-lg text-[12px] font-semibold transition-colors text-left disabled:opacity-50 disabled:cursor-not-allowed"
              :class="canOpenTimeline(rec)
                ? 'text-white bg-[#1b1d22] hover:bg-[#252831] border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                : 'text-gray-400 bg-[#14161a] border border-white/10'"
              :disabled="preview || !canOpenTimeline(rec)"
              :title="canOpenTimeline(rec) ? 'Kill timeline + map intel' : recAnalysisBlockedLabel(rec)"
              @click="onOpenTimeline(rec)"
            >
              <span class="block">Open timeline</span>
              <span class="block text-[12px] font-medium mt-0.5" :class="canOpenTimeline(rec) ? 'text-gray-300/85' : 'text-gray-600'">
                {{ canOpenTimeline(rec) ? 'Kills + rounds' : timelineBlockedShortLabel(rec.game) }}
              </span>
            </button>

            <button
              v-if="recordingDemoPending(rec)"
              type="button"
              class="flex-1 min-w-[120px] px-3 py-2 rounded-lg text-[12px] font-semibold text-blue-100 bg-blue-500/15 hover:bg-blue-500/25 border border-blue-400/25 transition-colors text-left disabled:opacity-50"
              :disabled="preview"
              @click="openDemoPicker(rec)"
            >
              <span class="block">Match replay</span>
              <span class="block text-[12px] font-medium text-blue-200/70 mt-0.5">Pick the right .dem</span>
            </button>

            <button
              v-if="!rec.clipsOnly"
              type="button"
              class="flex-1 min-w-[140px] px-3 py-2 rounded-lg text-[12px] font-bold text-white transition-colors text-left disabled:opacity-65"
              :class="(recAnalysisReady(rec) || recCanRetryMatchStats(rec) || rec.lastAnalysisError) && !recInFlight(rec) && !recIsSyncingMatchStats(rec)
                ? 'bg-gradient-to-r from-[#ff4d55] to-[#ff6a3d] hover:from-[#ff5d65] hover:to-[#ff7b4f] border border-white/20 shadow-[0_8px_18px_rgba(255,85,85,0.35)]'
                : 'bg-[#1c1f25] border border-white/15 text-gray-300/70 cursor-not-allowed'"
              :disabled="preview || analysingIds.has(rec.id) || recIsSyncingMatchStats(rec) || recInFlight(rec) || recIsDeferred(rec) || (!recAnalysisReady(rec) && !rec.lastAnalysisError && !recCanRetryMatchStats(rec))"
              :title="recIsDeferred(rec)
                ? analyseDeferredTitle()
                : recAnalysisReady(rec)
                ? 'Upload + AI coaching report'
                : recCanRetryMatchStats(rec)
                  ? 'Fetch Riot match stats again (keep Riot Client open)'
                  : recAnalysisBlockedLabel(rec)"
              @click="onAnalyse(rec)"
            >
              <span class="flex items-center gap-1.5">
                <svg v-if="analysingIds.has(rec.id) || recIsSyncingMatchStats(rec)" class="w-3 h-3 animate-spin flex-shrink-0" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>
                {{ recAnalysisActionLabel(rec) }}
              </span>
              <span class="block text-[12px] font-medium mt-0.5" :class="recAnalysisReady(rec) || recCanRetryMatchStats(rec) ? 'text-white/70' : 'text-gray-600'">
                {{ recAnalysisReady(rec) ? 'Full coaching report' : recCanRetryMatchStats(rec) ? 'Needs Riot Client open' : recAnalysisStatusShort(rec) }}
              </span>
            </button>

            <button
              v-if="showSaveToCloud(rec)"
              type="button"
              class="flex-1 min-w-[140px] px-3 py-2 rounded-lg text-[12px] font-semibold text-emerald-100 bg-gradient-to-r from-emerald-700/50 to-teal-700/45 hover:from-emerald-600/60 hover:to-teal-600/55 border border-emerald-300/30 transition-colors text-left disabled:opacity-65"
              :disabled="preview || savingIds.has(rec.id)"
              @click="onSave(rec)"
            >
              <span class="block">{{ savingIds.has(rec.id) ? 'Saving…' : 'Save VOD to cloud' }}</span>
              <span class="block text-[12px] font-medium text-emerald-100/70 mt-0.5">Backup only. No AI analysis.</span>
            </button>

            <button
              type="button"
              class="px-3 py-2 rounded-lg text-[12px] font-semibold text-gray-400 bg-[#16181c] hover:bg-red-500/15 hover:text-red-300 border border-white/10 hover:border-red-500/30 transition-colors text-left disabled:opacity-50"
              :disabled="preview || recInFlight(rec)"
              title="Remove this match from your dashboard (and delete the local file)"
              @click="onRemove(rec)"
            >
              <span class="block">Remove</span>
              <span class="block text-[12px] font-medium text-gray-600 mt-0.5">Delete footage</span>
            </button>
          </div>
        </div>
      </li>
        </ul>
      </div>
    </template>

    <div v-if="!preview && hiddenActionCount > 0" class="border-t border-white/[0.06]">
      <button
        type="button"
        class="w-full px-4 py-2.5 text-left text-[12px] font-semibold text-gray-400 hover:bg-white/[0.025] hover:text-white transition-colors"
        @click="openAllActions"
      >View all {{ actionableRows.length }} actions in Matches</button>
    </div>

    <button
      v-if="!preview && hiddenActionCount === 0 && bulkAnalysablePending.length > 1"
      type="button"
      class="w-full py-2.5 text-[12px] font-semibold text-red-400/90 border-t border-white/[0.06] hover:bg-white/[0.02]"
      @click="analyseOldestPending"
    >Analyse next in queue</button>

    <DemoAttachPickerModal
      v-if="demoPickerRec"
      :show="!!demoPickerRec"
      :recording-id="demoPickerRec.id"
      :game="demoPickerRec.game"
      :map="demoPickerRec.map"
      :recorded-at="demoPickerRec.recordedAt"
      @close="closeDemoPicker"
      @attached="onDemoAttached"
    />
  </div>
</template>

<style scoped>
.aq3 { display: flex; flex-direction: column; color: var(--uf-bone); }
.aq3-head { display: flex; align-items: baseline; justify-content: space-between; padding-bottom: 10px; }
.aq3-empty { margin: 0; padding: 14px 0; border-top: 1px solid var(--uf-line); }
.aq3-section-head { margin: 0; padding: 10px 0 8px; }
.aq3-row { display: grid; grid-template-columns: 120px 48px minmax(0, 1fr) auto; grid-template-areas: 'thumb agent main score' 'acts acts acts acts'; gap: 12px 16px; align-items: center; padding: 14px 0; border-top: 1px solid var(--uf-line); }
.aq3-thumb { grid-area: thumb; width: 120px; height: 62px; overflow: hidden; background: var(--uf-raised); }
.aq3-thumb img { width: 100%; height: 100%; object-fit: cover; filter: saturate(0.7); }
.aq3-agent { grid-area: agent; width: 48px; height: 48px; object-fit: cover; background: var(--uf-raised); }
.aq3-main { grid-area: main; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.aq3-score { grid-area: score; font-variant-numeric: tabular-nums; }
.aq3-actions { grid-area: acts; display: flex; flex-wrap: wrap; align-items: center; gap: 12px 18px; }
.aq3-links { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 18px; }
.aq3-remove:hover { color: var(--uf-loss); }
.aq3-foot { padding-top: 12px; border-top: 1px solid var(--uf-line); }
.needs-you-card {
  min-height: 152px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
}
</style>
