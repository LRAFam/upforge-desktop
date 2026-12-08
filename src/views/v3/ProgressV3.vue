<script setup lang="ts">
/**
 * UI v3 Progress (boards 8 · 8b · 8c). Real data only:
 * rank rating from stats.rrHistory (plotted as ELO), match stats from the analyses StatsView loads,
 * the focus and its per-match metric history from app.getFocus.
 */
import UfTabs from '../../components/v3/UfTabs.vue'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import UfStatRow from '../../components/v3/UfStatRow.vue'
import UfRoundsLine from '../../components/v3/UfRoundsLine.vue'
import RankJourney from '../../components/v3/progress/RankJourney.vue'
import { rankForecast, valorantDivisionName } from '../../lib/ideas/rank-forecast'
import RecurringHabitsV3 from '../../components/v3/progress/RecurringHabitsV3.vue'
import YourPlanV3 from '../../components/v3/progress/YourPlanV3.vue'
import PlaystyleV3 from '../../components/v3/progress/PlaystyleV3.vue'
import { RANGE_WINDOW_DAYS, rankHistoryInRange, rankTimeline, formatMetric, habitTone, halfDelta, inRange, metricLabel, sparkline, type RankSnapshot, type TrendTone } from '../../components/v3/progress/progress-chart'
import { progressCountLine, analysedEmptyLine, rangeScope } from '../../components/v3/progress/progress-counts'
import { heroWinRate } from '../../components/v3/progress/progress-stats'
import type { FocusResponse } from '../../lib/focus'
import GameProgress from '../../components/v3/games/GameProgress.vue'
import FocusesV3 from '../../components/v3/focus/FocusesV3.vue'
import { hasFocusLoop } from '../../lib/focuses'
import type { DemoGame } from '../../components/v3/games/game-data'
import { usePrimaryGame } from '../../composables/usePrimaryGame'
import { RouterLink } from 'vue-router'
import { readCache, writeCache } from '../../lib/stale-cache'
import UfSkeleton from '../../components/v3/UfSkeleton.vue'
import EmptyArt from '../../components/v3/empty/EmptyArt.vue'

type RangeValue = '7d' | '30d' | '90d' | 'all'
interface Row { name: string; games: number; wins: number; wr: number | null; kda: string; roundWr: string }

const props = defineProps<{
  loading: boolean
  refreshing?: boolean
  refreshFailed?: boolean
  range: RangeValue
  ranges: Array<{ label: string; value: RangeValue }>
  gameCount: number
  /** Analysed fun-mode matches (Wingman, Deathmatch, Swiftplay…) in the range, left out of these stats. */
  excludedFunModeCount?: number
  /** Newest analysed match of any date (for an honest empty line). */
  lastAnalysedAt?: string | null
  isValorant: boolean
  rankHistory: RankSnapshot[]
  /** Over matches with a known result; null when none has one. */
  winRate: number | null
  /** UpForge score average (stats), else the coach rating average out of 10; null when nothing is scored. */
  scoreStat: { value: string; caption: string; delta: number | null } | null
  avgKda: string
  avgHs: number | null
  deltas: { winRate: number | null; score: number | null; kda: number | null; hs: number | null }
  recentForm: string[]
  agentRows: Row[]
  mapRows: Row[]
}>()
const emit = defineEmits<{ 'update:range': [RangeValue]; retry: [] }>()
/** Sections that replaced a skeleton fade in once; cached data draws without animation. */
const fromSkeleton = props.loading
const { primaryGame } = usePrimaryGame()
const demoGame = computed<DemoGame | null>(() => (props.isValorant ? null : primaryGame.value === 'valorant' ? null : primaryGame.value))
/** Analysed-match tables: Valorant has agents + maps; other games get their own word for the character table. */
const tables = computed(() => {
  if (!demoGame.value) return [{ title: 'Agents', rows: props.agentRows }, { title: 'Maps', rows: props.mapRows }]
  if (demoGame.value === 'cs2') return [{ title: 'Maps', rows: props.mapRows }]
  return [{ title: demoGame.value === 'lol' ? 'Champions' : 'Heroes', rows: props.agentRows }]
})
const rangeItems = computed(() => props.ranges.map(r => ({ key: r.value, label: r.label })))
function setRange(key: string) {
  const match = props.ranges.find(r => r.value === key)
  if (match) emit('update:range', match.value)
}

// Shares the focus cache with Home, so the focus column draws at once on repeat visits.
const cachedFocus = readCache<FocusResponse>('focus')?.value
const focusData = ref<FocusResponse | null>(cachedFocus?.success ? cachedFocus : null)
async function loadFocus() {
  const res = (await window.api?.app?.getFocus?.().catch(() => null)) ?? null
  if (res?.success) { focusData.value = res; writeCache('focus', res) }
  else if (!focusData.value) focusData.value = res
}
let offFocus: (() => void) | null = null
onMounted(() => {
  void loadFocus()
  offFocus = window.api?.app?.onFocusUpdated?.(() => { void loadFocus() }) ?? null
})
onUnmounted(() => offFocus?.())

const focus = computed(() => focusData.value?.focus ?? null)

/** Per-match habit snapshots (the coach's data-only check of each synced game) inside the picked range. */
const checkedGames = computed(() => inRange(focusData.value?.history ?? [], h => h.played_at, props.range))
const TONE_COLOR: Record<Exclude<TrendTone, null>, string> = { better: 'var(--uf-win)', worse: 'var(--uf-loss)', flat: 'var(--uf-bone)' }

/** Habit trends: every metric with ≥2 values in the range, coloured by better / worse for that stat's direction. */
const habits = computed(() => {
  const hist = checkedGames.value
  const keys = new Set<string>()
  for (const h of hist) for (const k of Object.keys(h.metrics ?? {})) keys.add(k)
  const out: Array<{ key: string; label: string; spark: string; first: string; last: string; tone: string | null }> = []
  for (const key of keys) {
    const vals = hist.map(h => h.metrics?.[key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    const d = halfDelta(vals)
    if (!d) continue
    const t = habitTone(key, d.first, d.last, focus.value?.metric === key ? focus.value.better : null)
    const tone = t ? TONE_COLOR[t] : null
    out.push({
      key,
      label: focus.value?.metric === key ? focus.value.label : metricLabel(key),
      spark: sparkline(vals, 150, 34),
      first: formatMetric(key, d.first),
      last: formatMetric(key, d.last),
      tone,
    })
  }
  return out.sort((a, b) => (a.key === focus.value?.metric ? -1 : b.key === focus.value?.metric ? 1 : 0)).slice(0, 5)
})

const focusStatus = computed(() => {
  const f = focus.value
  if (!f) return ''
  const s = f.progress.status
  if (s === 'achieved') return 'Locked in'
  if (s === 'missed') return 'Missed — the coach will suggest the next one'
  return `Game ${Math.min(f.progress.games_played + 1, f.progress.games_required)} of ${f.progress.games_required} · ${f.progress.hits} hit${f.progress.hits === 1 ? '' : 's'}`
})
const focusSlots = computed(() => {
  const f = focus.value
  if (!f) return []
  return Array.from({ length: f.progress.games_required }, (_, i) => f.checks[i] ? (f.checks[i].hit ? 'hit' : 'miss') : 'pending')
})

const delta = (v: number | null, suffix = '') => (v == null ? 'Early read' : Math.abs(v) < 0.05 ? 'Steady' : `${v > 0 ? 'Up' : 'Down'} ${Math.abs(Math.abs(v) >= 10 ? Math.round(v) : Number(v.toFixed(1)))}${suffix}`)
const stats = computed(() => [
  // A 1–2 game win rate is not shown as a headline number (progress-stats.ts heroWinRate).
  { value: heroWinRate(props.winRate, props.gameCount).value, caption: 'Win rate', sub: heroWinRate(props.winRate, props.gameCount).sub ?? delta(props.deltas.winRate, '%') },
  // Stats-based UpForge score (0–1000) when any match is scored; else the coach rating /10 under its own name.
  { value: props.scoreStat?.value ?? '—', caption: props.scoreStat?.caption ?? 'UpForge score', sub: delta(props.scoreStat?.delta ?? null) },
  { value: props.avgKda, caption: 'K/D', sub: delta(props.deltas.kda) },
  { value: props.avgHs != null ? `${props.avgHs}%` : '—', caption: 'Headshots', sub: delta(props.deltas.hs, '%') },
])
// The focus history is Valorant's; League counts only its own analysed matches.
const countLine = computed(() => {
  const base = progressCountLine(focusData.value ? checkedGames.value.length : null, props.gameCount, demoGame.value ?? 'valorant')
  const n = props.excludedFunModeCount ?? 0
  return n > 0 ? `${base} · ${n} fun-mode ${n === 1 ? 'match' : 'matches'} not counted` : base
})
// Sections that follow the range tabs name the window; fixed-window sections name theirs (Playstyle, Coach scores, habits).
const scope = computed(() => rangeScope(props.range))
const analysedEmpty = computed(() => analysedEmptyLine(props.lastAnalysedAt ?? null))
const form = computed(() => [...props.recentForm].reverse().filter(r => r !== '-').map(r => ({ won: r === 'W' })))
const hasRank = computed(() => rankTimeline(props.rankHistory).length >= 2)
// The rank line follows the range tabs; with too few rank games in the range it shows the whole history and says so.
const rankInRange = computed(() => rankHistoryInRange(props.rankHistory, props.range))
const rankForChart = computed(() => rankInRange.value ?? props.rankHistory)
// Rank pace (P6): only with ≥20 rank updates over ≥14 days and a clearly upward trend; whole history.
const forecastSource = computed(() => rankTimeline(props.rankHistory).map(p => ({ t: p.t, value: p.elo })))
const forecastPoints = computed(() => forecastSource.value.length)
const forecast = computed(() => rankForecast(forecastSource.value, 100, valorantDivisionName))
</script>

<template>
  <div class="pv3" :class="{ 'uf-refreshing': refreshing }">
    <header class="pv3-head uf-rise">
      <div class="pv3-headl">
        <h1 class="uf-d2" style="margin: 0">Progress</h1>
        <UfSkeleton v-if="loading" :w="220" :h="14" />
        <span v-else class="uf-t4 pv3-count">{{ countLine }}</span>
      </div>
      <!-- The starting report ("how you play right now") gets a real entry point, not a tiny trailing link. -->
      <div class="pv3-links">
        <!-- Your map (Valorant): where you win and lose fights on each map. -->
        <RouterLink v-if="isValorant && !demoGame" to="/stats/map" class="uf-btn-secondary pv3-map">Your map</RouterLink>
        <!-- Shooting, movement and utility (Valorant): first bullet, sprays, running near enemies, abilities. -->
        <RouterLink v-if="isValorant && !demoGame" to="/stats/shooting" class="uf-btn-secondary pv3-map">Shooting and movement</RouterLink>
        <RouterLink :to="`/starting-report/${primaryGame}`" class="uf-btn-secondary pv3-start">Your starting report</RouterLink>
      </div>
      <UfTabs :items="rangeItems" :model-value="range" size="filter" label="Range" @update:model-value="setRange" />
    </header>

    <p v-if="refreshFailed && !loading" class="uf-t4 pv3-stale" role="status">
      Couldn't refresh · showing your last data
      <button type="button" class="uf-link" @click="emit('retry')">Retry</button>
    </p>

    <div v-if="loading" class="pv3-skel" role="status" aria-label="Loading your progress">
      <div class="pv3-skel-head"><UfSkeleton :w="52" :h="52" /><UfSkeleton :w="280" :h="40" /></div>
      <UfSkeleton :w="'min(760px, 100%)'" :h="30" />
      <UfSkeleton :h="'clamp(160px, 23cqw, 260px)'" />
      <div class="pv3-cols"><UfSkeleton :lines="4" /><UfSkeleton :lines="3" /></div>
      <div class="pv3-skel-row"><UfSkeleton v-for="i in 4" :key="i" :h="64" /></div>
    </div>

    <template v-else>
      <div :class="{ 'uf-reveal': fromSkeleton }" class="pv3-loaded">
      <GameProgress v-if="demoGame" :key="demoGame" :game="demoGame" />
      <div v-if="demoGame && hasFocusLoop(demoGame)" class="pv3-focuses"><FocusesV3 :game="demoGame" show-recent /></div>
      <template v-else-if="isValorant && hasRank">
        <RankJourney :history="rankForChart" :window-days="rankInRange ? RANGE_WINDOW_DAYS[range] ?? null : null" :focus-started-at="focus?.started_at" :focus-label="focus?.label" />
        <p v-if="forecast" class="uf-t4 pv3-forecast" :title="'Based on the trend of your last ' + forecastPoints + ' rank updates. A range, not a promise.'">{{ forecast.sentence }}</p>
      </template>
      <section v-else class="pv3-empty">
        <span class="uf-d2">Your rank line</span>
        <p class="uf-t2">Not enough rank history yet. Play a few ranked games and your rating line starts here.</p>
      </section>
      <p v-if="isValorant && hasRank && !rankInRange" class="uf-t4 pv3-note">Not enough ranked games in this range, so the rank line shows your whole rank history.</p>

      <div v-if="!demoGame" class="uf-hair" />

      <div v-if="!demoGame" class="pv3-cols">
        <section class="pv3-col">
          <span class="uf-label">Habits that moved · {{ scope }} · first half vs second half of {{ checkedGames.length }} games</span>
          <template v-if="habits.length">
            <div v-for="h in habits" :key="h.key" class="pv3-habit">
              <span class="uf-t3">{{ h.label }}</span>
              <svg width="150" height="34" viewBox="0 0 150 34" aria-hidden="true"><polyline :points="h.spark" fill="none" :stroke="h.tone ?? 'rgba(236,232,225,0.55)'" stroke-width="2" /></svg>
              <span class="pv3-habit-vals"><span class="uf-t4">{{ h.first }}</span><span class="uf-t4">→</span><span class="uf-d4" :style="h.tone ? { color: h.tone } : undefined">{{ h.last }}</span></span>
            </div>
          </template>
          <p v-else class="uf-t2">{{ (focusData?.history?.length ?? 0) > 1 ? 'Not enough checked games in this range to show a trend. Pick a longer range.' : 'Habit trends appear after a few matches are checked by your coach.' }}</p>
        </section>
        <section class="pv3-col pv3-col--side">
          <!-- Every focus, with add / drop. The single-focus block below shows until the list is there. -->
          <FocusesV3 game="valorant" show-recent @changed="loadFocus">
            <template #fallback>
              <span class="uf-label">Your focus</span>
              <template v-if="focus">
                <span class="uf-d2">{{ focus.label }}</span>
                <div class="pv3-slots" aria-label="Focus games">
                  <span v-for="(s, i) in focusSlots" :key="i" class="pv3-slot" :class="`is-${s}`"><span class="uf-fill" /></span>
                </div>
                <span class="uf-t4" style="color: var(--uf-muted)">{{ focusStatus }}</span>
              </template>
              <p v-else class="uf-t2">No focus yet. Your coach sets one from your recent matches.</p>
            </template>
          </FocusesV3>
        </section>
      </div>

      <template v-if="!demoGame">
        <YourPlanV3 />
        <div class="uf-hair" />
        <PlaystyleV3 />
      </template>

      <div v-if="!demoGame" class="uf-hair" />
      <RecurringHabitsV3 v-if="!demoGame" />

      <div class="uf-hair" />

      <section class="pv3-block">
        <span class="uf-label">{{ demoGame ? 'Analysed in UpForge' : 'Analysed matches' }} · {{ scope }}</span>
        <EmptyArt v-if="!gameCount" size="section" :title="analysedEmpty" />
        <UfStatRow v-else :items="stats" />
        <div v-if="form.length >= 2" class="pv3-form">
          <span class="uf-t4">Last {{ form.length }} results, oldest first</span>
          <UfRoundsLine :rounds="form" :half-at="999" :height="26" />
        </div>
      </section>

      <div v-if="gameCount" class="pv3-cols">
        <section v-for="t in tables" :key="t.title" class="pv3-col">
          <span class="uf-label">{{ t.title }} · win rate · {{ scope }}</span>
          <template v-if="t.rows.length">
            <div class="pv3-row pv3-row--head uf-t4"><span>Name</span><span>Games</span><span>Won</span><span>K/D</span></div>
            <div v-for="r in t.rows" :key="r.name" class="pv3-row">
              <span class="uf-t3">{{ r.name }}</span>
              <span class="uf-t4 uf-num">{{ r.games }}</span>
              <span class="pv3-bar" :title="r.wr == null ? 'No result recorded for these matches' : undefined"><span v-if="r.wr != null" class="uf-fill" :style="{ width: `${r.wr}%`, background: r.wr >= 50 ? 'var(--uf-win)' : 'var(--uf-loss)' }" /><b class="uf-t3 uf-num">{{ r.wr != null ? `${r.wr}%` : '—' }}</b></span>
              <span class="uf-t4 uf-num">{{ r.kda }}</span>
            </div>
            <span v-if="t.rows.every(r => r.games < 5)" class="uf-t4">Fewer than 5 games each is an early read.</span>
          </template>
          <p v-else class="uf-t2">No {{ t.title.toLowerCase() }} in this range yet.</p>
        </section>
      </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.pv3-focuses { max-width: 560px; }
.pv3 { container-type: inline-size; height: 100%; overflow-y: auto; box-sizing: border-box; padding: 28px 40px 40px; display: flex; flex-direction: column; gap: 26px; }
.pv3-loaded { display: flex; flex-direction: column; gap: 26px; }
.pv3-stale { margin: -12px 0 0; display: flex; gap: 10px; align-items: baseline; }
.pv3-skel { display: flex; flex-direction: column; gap: 26px; }
.pv3-skel-head { display: flex; gap: 16px; align-items: center; }
.pv3-skel-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 24px; }
.pv3-head { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.pv3-headl { display: flex; flex-direction: column; gap: 6px; }
.pv3-empty { display: flex; flex-direction: column; gap: 10px; }
.pv3-empty p { margin: 0; max-width: 720px; }
.pv3-note { margin: -12px 0 0; }
.pv3-cols { display: grid; grid-template-columns: 1.5fr 1fr; gap: 40px; }
.pv3-col { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.pv3-col p { margin: 0; }
.pv3-col--side { border-left: 1px solid var(--uf-line); padding-left: 32px; }
.pv3-habit { display: grid; grid-template-columns: 1.2fr 160px 0.9fr; gap: 16px; align-items: center; padding: 10px 0; border-top: 1px solid var(--uf-line); }
.pv3-habit-vals { display: flex; gap: 10px; align-items: baseline; justify-content: flex-end; }
.pv3-slots { display: flex; gap: 4px; }
.pv3-slot { flex: 1; height: 4px; background: rgba(236, 232, 225, 0.12); }
.pv3-slot > span { display: block; height: 4px; }
.pv3-slot.is-hit > span { background: var(--uf-win); }
.pv3-slot.is-miss > span { background: var(--uf-loss); }
.pv3-block { display: flex; flex-direction: column; gap: 18px; }
.pv3-form { display: flex; flex-direction: column; gap: 8px; max-width: 640px; }
.pv3-row { display: grid; grid-template-columns: 1.3fr 0.5fr 1.4fr 0.5fr; gap: 16px; align-items: center; padding: 8px 0; border-top: 1px solid var(--uf-line); }
.pv3-row--head { border-top: 0; padding: 0 0 4px; }
.pv3-row > * { min-width: 0; }
.pv3-bar { position: relative; height: 24px; display: flex; align-items: center; overflow: hidden; }
.pv3-bar > span { position: absolute; left: 0; top: 3px; bottom: 3px; opacity: 0.25; }
.pv3-bar > b { position: relative; padding-left: 8px; }
.pv3-forecast { margin: 8px 0 0; color: var(--uf-muted); }
.pv3-count a { font: inherit; }
.pv3-links { margin-left: auto; display: flex; gap: 10px; }
.pv3-start, .pv3-map { text-decoration: none; }
</style>
