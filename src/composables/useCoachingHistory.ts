import { ref, computed, watch, onMounted, onUnmounted, inject, provide, type InjectionKey } from 'vue'
import { singleFlight } from '../lib/single-flight'
import { useRoute, useRouter } from 'vue-router'
import type { AnalysisItem, PendingRecording } from '../env.d.ts'
import {
  getAgentImage,
  getAgentRole,
  getAgentColor,
  getMapImage,
  getMapListViewImage,
  getRankIconUrl,
  getRankHexColor,
  getRoleColor,
  formatGameMode,
  formatMapLabel,
  isDisplayableGameMode,
  normalizeCombatScoreToAcs,
  normalizeMapAssetKey,
  NON_MAP_NAMES,
} from '../lib/valorant'
import { buildTacticalIntelBrief } from '../lib/coaching-brief'
import type { TacticalIntelBrief as TacticalIntelBriefData } from '../lib/coaching-brief'
import { useGameTheme } from '../composables/useGameTheme'
import { invalidateGameAnalysesCache, loadGameAnalyses } from '../lib/game-modules'
import { openGameAnalysis } from '../lib/open-game-analysis'
import { fetchCoachReviewSummary, loadCoachReviewSummaries, type CoachReviewSummary } from '../lib/coach-review-cache'
import { openAnalysisVodReview } from '../lib/open-vod-review'
import { uiV3 } from '../lib/ui-v3'
import { peekDetail, prefetchAnalysis } from './vod/match-prefetch'
import { matchRouteKey, rememberMatchSummary } from './vod/match-summary'
import { readCache, writeCache } from '../lib/stale-cache'
import { scoreGrade, scoreLabel, scoreGradeBadgeClass } from '../lib/analysis-scoring'
import { dedupeAnalysesByMatch } from '../components/v3/matches/match-meta'
import {
  hasMomentHybridContent,
  type AnalysisDetailEnriched,
} from '../lib/analysis-enrichment'
import { pendingMatchPrimaryAction } from '../lib/match-lifecycle'
import { analyseFromLink, requestedRecordingToOpen } from '../components/v3/reviews/reviews-v3'

export const COACHING_HISTORY_KEY: InjectionKey<ReturnType<typeof createCoachingHistory>> = Symbol('coachingHistory')

export function provideCoachingHistory() {
  const ctx = createCoachingHistory()
  provide(COACHING_HISTORY_KEY, ctx)
  return ctx
}

export function useCoachingHistory() {
  const ctx = inject(COACHING_HISTORY_KEY)
  if (!ctx) throw new Error('useCoachingHistory() must be used within CoachingHistoryView')
  return ctx
}

function createCoachingHistory() {
  const route = useRoute()
  const router = useRouter()
  const { theme, features, primaryGame } = useGameTheme()
  const RESULT_FILTERS = ['All', 'Wins', 'Losses', 'Scored'] as const
  const allAnalyses = ref<AnalysisItem[]>([])
  const allPendingRecordings = ref<PendingRecording[]>([])
  const loading = ref(true)
  const pendingLoading = ref(true)
  const pendingBusyId = ref<string | null>(null)
  const pendingMessage = ref<string | null>(null)
  const activeFilter = ref<(typeof RESULT_FILTERS)[number]>('All')
  const activeMap = ref<string | null>(null)
  const timelineLoadingId = ref<number | null>(null)
  
  const selectedId = ref<number | null>(null)
  const selectedRecordingId = ref<string | null>(null)
  const detailLoading = ref(false)
  const expandedDetail = ref<AnalysisDetailEnriched | null>(null)
  const coachReviewSummary = ref<CoachReviewSummary | null>(null)
  const coachReviewByAnalysisId = ref<Record<number, CoachReviewSummary>>({})
  
  const expandedBrief = computed((): TacticalIntelBriefData | null => {
    const d = expandedDetail.value
    const raw = d?.top_issue ?? d?.verdict ?? null
    if (!raw) return null
    return buildTacticalIntelBrief(raw, {
      improvements: d?.priority_improvements ?? [],
      tags: d?.coaching_tags ?? [],
      source: 'coaching',
    })
  })
  
  function displayAcs(a: AnalysisItem): number | null {
    const rounds = a.rounds_won != null && a.rounds_lost != null
      ? a.rounds_won + a.rounds_lost
      : null
    return normalizeCombatScoreToAcs(a.combat_score, rounds)
  }
  
  function pickTopByCount(
    analyses: AnalysisItem[],
    pick: (item: AnalysisItem) => string | null | undefined,
  ): string | null {
    const counts = new Map<string, number>()
    for (const item of analyses) {
      const key = pick(item)
      if (!key) continue
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    let best: string | null = null
    let max = 0
    for (const [key, count] of counts) {
      if (count > max) {
        max = count
        best = key
      }
    }
    return best
  }
  
  const topAgent = computed(() => pickTopByCount(allAnalyses.value, a => a.agent))
  const topMap = computed(() => {
    const key = pickTopByCount(allAnalyses.value, a => {
      if (!a.map) return null
      const normalized = normalizeMapAssetKey(a.map)
      return normalized && !NON_MAP_NAMES.has(normalized) ? normalized : null
    })
    return key
  })
  
  const selectedAnalysis = computed(() =>
    allAnalyses.value.find(a => a.id === selectedId.value) ?? null,
  )

  const pendingRecordings = computed(() =>
    allPendingRecordings.value
      .filter(rec => !rec.clipsOnly && rec.game === primaryGame.value)
      .sort((a, b) => {
        const aAction = pendingMatchPrimaryAction(a) ? 1 : 0
        const bAction = pendingMatchPrimaryAction(b) ? 1 : 0
        return bAction - aAction || b.recordedAt - a.recordedAt
      }),
  )

  const selectedRecording = computed(() =>
    pendingRecordings.value.find(rec => rec.id === selectedRecordingId.value) ?? null,
  )
  
  function isWideLayout(): boolean {
    return typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches
  }
  
  onMounted(async () => {
    window.api.discord.setState('reviewing').catch(() => {})
    await Promise.all([reloadAnalyses(), reloadPendingRecordings()])
  })
  
  watch(primaryGame, () => {
    void reloadAnalyses()
    void reloadPendingRecordings()
  })

  const reloadPendingOnUpdate = singleFlight(() => reloadPendingRecordings())
  const stopMatchUpdates = [
    window.api.on('recordings:updated', () => { void reloadPendingOnUpdate() }),
    window.api.on('dashboard:refresh', () => {
      invalidateGameAnalysesCache(primaryGame.value)
      void Promise.all([reloadAnalyses(), reloadPendingRecordings()])
    }),
  ]
  
  async function reloadAnalyses() {
    activeMap.value = null
    const game = primaryGame.value
    const cacheKey = `coaching-reviews:${game}`
    if (uiV3.value) {
      // Last known list draws instantly (per game); the fetch refreshes it quietly.
      const cached = readCache<AnalysisItem[]>(cacheKey)?.value
      allAnalyses.value = Array.isArray(cached) ? dedupeAnalysesByMatch(cached) : []
    }
    loading.value = true
    try {
      const raw = await loadGameAnalyses(game, 100)
      // v3: one row per match. Re-runs of the same match (same match id) show once (audit 2 Nov: 3× "Fade · Ascent 15–13").
      allAnalyses.value = uiV3.value ? dedupeAnalysesByMatch(raw) : raw
      if (uiV3.value && game === primaryGame.value) writeCache(cacheKey, allAnalyses.value)
      const requestedId = typeof route.query.analysis === 'string'
        ? Number(route.query.analysis)
        : null
      const requestedRaw = Number.isInteger(requestedId)
        ? raw.find(analysis => analysis.id === requestedId)
        : null
      const requested = requestedRaw
        ? allAnalyses.value.find(analysis => analysis.id === requestedRaw.id)
          ?? allAnalyses.value.find(analysis => !!requestedRaw.match_id && analysis.match_id === requestedRaw.match_id)
        : null
      if (requested && selectedId.value !== requested.id) await selectSession(requested)
    } catch {
      // v3 keeps the last known list on a failed refresh; the classic screen clears it as before.
      if (!uiV3.value) allAnalyses.value = []
    } finally {
      loading.value = false
    }
    // Keep initial network work proportional to what can actually be visible.
    // A selected row fetches its own cached summary on demand.
    void loadCoachReviewSummaries(allAnalyses.value.slice(0, 12).map(a => a.id))
      .then((summaries) => { coachReviewByAnalysisId.value = summaries })
      .catch(() => {})
  }

  // `?recording=` is applied once (see requestedRecordingToOpen).
  let handledRecordingQuery: string | null = null
  async function reloadPendingRecordings() {
    pendingLoading.value = true
    try {
      allPendingRecordings.value = await window.api.recordings.get().catch(() => [])
      const requestedId = typeof route.query.recording === 'string' ? route.query.recording : null
      const requested = requestedRecordingToOpen({ requestedId, handledId: handledRecordingQuery, recordings: allPendingRecordings.value })
      if (requested) {
        handledRecordingQuery = requested.id
        selectPendingRecording(requested)
        // Toast "Analyse now": drop `analyse` from the link first so back / refresh never repeats it.
        if (route.query.analyse != null) {
          const runIt = analyseFromLink(route.query.analyse, pendingMatchPrimaryAction(requested))
          const query = { ...route.query }
          delete query.analyse
          void router.replace({ path: route.path, query }).catch(() => {})
          if (runIt) void runPendingPrimaryAction(requested)
        }
      }
    } finally {
      pendingLoading.value = false
    }
  }
  
  onUnmounted(() => {
    for (const stop of stopMatchUpdates) stop()
    window.api.discord.setState('idle').catch(() => {})
  })
  
  const availableMaps = computed(() => {
    const keys = new Set<string>()
    for (const a of allAnalyses.value) {
      if (!a.map) continue
      const key = normalizeMapAssetKey(a.map)
      if (!key || NON_MAP_NAMES.has(key)) continue
      keys.add(key)
    }
    return [...keys].sort((a, b) => formatMapLabel(a).localeCompare(formatMapLabel(b)))
  })
  
  const filteredAnalyses = computed(() => {
    let list = allAnalyses.value
    switch (activeFilter.value) {
      case 'Wins': list = list.filter(a => a.won); break
      case 'Losses': list = list.filter(a => a.won === false || a.won === 0 as unknown); break
      case 'Scored': list = list.filter(a => a.overall_score != null); break
    }
    if (activeMap.value) list = list.filter(a => normalizeMapAssetKey(a.map) === activeMap.value)
    return list
  })
  
  watch([filteredAnalyses, loading], () => {
    if (loading.value) return
    const list = filteredAnalyses.value
    if (!list.length) {
      selectedId.value = null
      expandedDetail.value = null
      return
    }
    const stillVisible = selectedId.value != null && list.some(a => a.id === selectedId.value)
    if (stillVisible) return
    // A waiting match is open (e.g. "Get AI coaching" on Matches): the newest review must not replace it.
    if (selectedRecordingId.value != null) return
    if (isWideLayout()) {
      void selectSession(list[0])
    } else {
      selectedId.value = null
      expandedDetail.value = null
    }
  })
  
  const groupedAnalyses = computed(() => {
    const groups: Array<{ label: 'Today' | 'Yesterday' | 'This Week' | 'Earlier'; items: AnalysisItem[] }> = [
      { label: 'Today', items: [] },
      { label: 'Yesterday', items: [] },
      { label: 'This Week', items: [] },
      { label: 'Earlier', items: [] },
    ]
  
    for (const analysis of filteredAnalyses.value) {
      const label = getDateGroup(analysis.created_at)
      const group = groups.find(entry => entry.label === label)
      if (group) group.items.push(analysis)
    }
  
    return groups.filter(group => group.items.length > 0)
  })
  
  const winRate = computed(() => {
    const withResult = allAnalyses.value.filter(a => a.won != null)
    if (!withResult.length) return 0
    return Math.round((withResult.filter(a => a.won).length / withResult.length) * 100)
  })
  
  const avgScore = computed<number | null>(() => {
    const scored = allAnalyses.value.filter(a => a.overall_score != null)
    if (!scored.length) return null
    return Math.round(scored.reduce((sum, a) => sum + (a.overall_score ?? 0), 0) / scored.length)
  })
  
  const avgKD = computed<string>(() => {
    const withKD = allAnalyses.value.filter(a => a.kda != null)
    if (!withKD.length) return '-'
    return (withKD.reduce((sum, a) => sum + (a.kda ?? 0), 0) / withKD.length).toFixed(2)
  })
  
  const chartData = computed(() => {
    const scored = [...allAnalyses.value].filter(a => a.overall_score != null).reverse()
    if (scored.length < 2) return null
    const scores = scored.map(a => a.overall_score!)
    const min = Math.min(...scores, 0)
    const max = Math.max(...scores, 100)
    const range = max - min || 1
    const W = 100, H = 64, pad = 4
    const pts = scores.map((s, i) => {
      const x = pad + (i / (scores.length - 1)) * (W - pad * 2)
      const y = H - pad - ((s - min) / range) * (H - pad * 2)
      return `${x.toFixed(1)} ${y.toFixed(1)}`
    })
    const areaPath = `M ${pts[0]} ` + pts.slice(1).map(p => `L ${p}`).join(' ') +
      ` L ${(pad + (W - pad * 2)).toFixed(1)} ${H} L ${pad} ${H} Z`
    const linePath = `M ${pts[0]} ` + pts.slice(1).map(p => `L ${p}`).join(' ')
    const last = scores[scores.length - 1]
    const up = last >= scores[0]
    const gridLines = [0, 50, 100].map(score => ({
      score,
      y: parseFloat((H - pad - ((score - min) / range) * (H - pad * 2)).toFixed(1)),
    }))
    const firstDate = formatDate(scored[0].created_at)
    const lastDate = formatDate(scored[scored.length - 1].created_at)
    return { areaPath, linePath, W, H, up, last, gridLines, pad, firstDate, lastDate }
  })
  
  function scoreColor(score: number): string {
    if (score >= 80) return 'text-green-400'
    if (score >= 50) return 'text-yellow-400'
    return 'text-red-400'
  }
  
  function getDateGroup(d: string): 'Today' | 'Yesterday' | 'This Week' | 'Earlier' {
    const target = new Date(d)
    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate())
    const diffDays = Math.floor((startOfToday.getTime() - startOfTarget.getTime()) / 86_400_000)
  
    if (diffDays <= 0) return 'Today'
    if (diffDays === 1) return 'Yesterday'
    if (diffDays < 7) return 'This Week'
    return 'Earlier'
  }
  
  function formatDate(d: string): string {
    return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  }
  
  const hasMomentContent = computed(() => hasMomentHybridContent(expandedDetail.value))

  async function seekAnalysisMoment(videoOffsetMs: number) {
    const id = selectedId.value
    if (!id) return
    timelineLoadingId.value = id
    try {
      await openAnalysisVodReview(router, id, { seekMs: Math.max(0, videoOffsetMs - 4000) })
    } finally {
      timelineLoadingId.value = null
    }
  }

  async function selectSession(a: AnalysisItem) {
    selectedRecordingId.value = null
    selectedId.value = a.id
    expandedDetail.value = null
    coachReviewSummary.value = null
    if (!features.value.coachingDetail || a.game_mode === 'DEADLOCK') {
      detailLoading.value = false
      return
    }
    if (['queued', 'processing', 'pending'].includes(a.status)) {
      detailLoading.value = false
      return
    }
    detailLoading.value = true
    // UI v3: selecting a session also warms its match page; the pane shares that detail request.
    if (uiV3.value && features.value.vodReviewTimeline) prefetchAnalysis(a.id)
    try {
      const [detail, coachReview] = await Promise.all([
        ((uiV3.value ? peekDetail(a.id) : undefined) ?? window.api.analyses.getDetail(a.id)).catch(() => null),
        fetchCoachReviewSummary(a.id),
      ])
      expandedDetail.value = detail
      coachReviewSummary.value = coachReview
    } catch { /* ignore */ } finally {
      detailLoading.value = false
    }
  }


  function selectPendingRecording(rec: PendingRecording) {
    selectedId.value = null
    selectedRecordingId.value = rec.id
    expandedDetail.value = null
    coachReviewSummary.value = null
    pendingMessage.value = null
  }

  function openPendingFootage(rec: PendingRecording) {
    void router.push({ path: '/vod-review', query: { id: rec.id } })
  }

  function managePendingRecording(rec: PendingRecording) {
    void router.push({ path: '/recordings', query: { status: 'action_required', id: rec.id } })
  }

  async function runPendingPrimaryAction(rec: PendingRecording) {
    const action = pendingMatchPrimaryAction(rec)
    if (!action || pendingBusyId.value) return
    if (action === 'attach_replay') {
      openPendingFootage(rec)
      return
    }

    pendingBusyId.value = rec.id
    pendingMessage.value = null
    try {
      if (action === 'retry_stats') {
        const result = await window.api.recordings.retryMatchStats(rec.id)
        pendingMessage.value = result?.ok
          ? 'Stats synced. This match is ready for coaching.'
          : result?.error ?? 'Stats are not available yet. Keep Riot Client open and try again.'
      } else {
        const result = await window.api.recordings.analyse(rec.id) as { ok?: boolean; error?: string; code?: string }
        pendingMessage.value = result?.error
          ? result.error
          : 'Analysis started. This match will update here as it progresses.'
      }
      await reloadPendingRecordings()
    } catch {
      pendingMessage.value = 'Could not update this match. Try again.'
    } finally {
      pendingBusyId.value = null
    }
  }
  
  async function openSession(a: AnalysisItem) {
    await openGameAnalysis(primaryGame.value, a, router)
  }
  
  /** UI v3: hover / focus on a session row warms its match page (read-only GETs). */
  function prefetchSession(a: AnalysisItem) {
    if (!uiV3.value || !features.value.vodReviewTimeline || ['queued', 'processing', 'pending', 'failed'].includes(a.status)) return
    prefetchAnalysis(a.id)
  }

  async function openTimeline(id: number, opts?: { coachNotes?: boolean }) {
    if (!features.value.vodReviewTimeline) return
    if (uiV3.value) {
      // v3: open now — the match page draws the header from this session and loads the rest itself.
      const query: Record<string, string> = { timelineId: String(id) }
      if (opts?.coachNotes) query.coachNotes = '1'
      const a = allAnalyses.value.find(x => x.id === id)
      if (a) rememberMatchSummary(matchRouteKey(query), {
        game: (a as { game?: string }).game || primaryGame.value,
        map: a.map ?? null,
        agent: a.agent ?? null,
        mode: a.game_mode ?? null,
        ally: a.rounds_won ?? null,
        enemy: a.rounds_lost ?? null,
        won: a.won == null ? null : Boolean(a.won),
        kills: a.kills ?? null,
        deaths: a.kills == null ? null : (a.deaths ?? 0),
        assists: a.kills == null ? null : (a.assists ?? 0),
      })
      prefetchAnalysis(id)
      await router.push({ path: '/vod-review', query })
      void window.api.funnel?.trackReportOpened?.({ analysis_id: id, source: 'desktop_vod_review' })
      return
    }
    timelineLoadingId.value = id
    try {
      const ok = await openAnalysisVodReview(router, id, { coachNotes: opts?.coachNotes })
      if (!ok) router.push('/vod-review')
    } catch {
      router.push('/vod-review')
    } finally {
      timelineLoadingId.value = null
    }
  }

  async function openCoachNotes(id: number) {
    await openTimeline(id, { coachNotes: true })
  }

  function clearSelection() {
    selectedId.value = null
    selectedRecordingId.value = null
    expandedDetail.value = null
    coachReviewSummary.value = null
  }

  return {
    prefetchSession,
    RESULT_FILTERS,
    activeFilter,
    activeMap,
    allAnalyses,
    allPendingRecordings,
    availableMaps,
    avgKD,
    avgScore,
    chartData,
    clearSelection,
    coachReviewByAnalysisId,
    coachReviewSummary,
    detailLoading,
    displayAcs,
    expandedBrief,
    expandedDetail,
    hasMomentContent,
    features,
    filteredAnalyses,
    formatDate,
    formatGameMode,
    formatMapLabel,
    getAgentColor,
    getAgentImage,
    getAgentRole,
    getDateGroup,
    getMapImage,
    getMapListViewImage,
    getRankHexColor,
    getRankIconUrl,
    getRoleColor,
    groupedAnalyses,
    isDisplayableGameMode,
    isWideLayout,
    loading,
    managePendingRecording,
    openSession,
    openCoachNotes,
    openTimeline,
    openPendingFootage,
    pendingBusyId,
    pendingLoading,
    pendingMessage,
    pendingRecordings,
    pickTopByCount,
    primaryGame,
    reloadAnalyses,
    reloadPendingRecordings,
    router,
    scoreColor,
    scoreGrade,
    scoreGradeBadgeClass,
    scoreLabel,
    seekAnalysisMoment,
    selectPendingRecording,
    selectSession,
    selectedAnalysis,
    selectedId,
    selectedRecording,
    selectedRecordingId,
    theme,
    timelineLoadingId,
    topAgent,
    topMap,
    runPendingPrimaryAction,
    winRate,
  }
}
