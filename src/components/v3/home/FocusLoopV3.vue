<script setup lang="ts">
/**
 * Coach "one loop" (UXR1206-D1, mockup approved 7 Dec): the one active focus, then what to do before
 * you queue, what the last match showed about it, and what happens after you play. Every number is the
 * player's own (focus metrics + match reports); nothing here invents progress.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import UfButton from '../UfButton.vue'
import FocusMomentsList from './FocusMomentsList.vue'
import { useActiveFocus } from '../../../composables/useActiveFocus'
import {
  FOCUS_WINDOW_MATCHES, VALORANT_HABITS, costLine, focusCheckLine, habitDef, pooledShare, focusDoneLine, focusDoneRule, focusLeftLine, focusSentence, focusTrendLine, lastMatchHeadline,
  parkedLine, pickerLine, rankHabits, roundsToRewatch,
} from '../../../lib/active-focus'
import { focusMetricScenario, focusPracticeStep } from '../practice/focus-drills'
import { canRematch, rerunFocusDeaths } from '../../../lib/rerun-launch'
import { drillFrame } from '../practice/drill-frames'
import { useDrillRulebook } from '../../../lib/drill-rulebook'
import { drillDisplayName } from '../../../lib/trainer-scenarios'
import { formatMapLabel, getMapImage } from '../../../lib/valorant'
import { useStaleLoad } from '../../../lib/stale-cache'
import type { RankSnapshot } from '../progress/progress-chart'
import { afterSlots, rankLine, trendBars } from './focus-loop'
import { flashLanded, landingState, takeLanding } from '../../../lib/whats-new-landing'

const props = defineProps<{
  /** Newest trainer run (any drill), to say how the focus drill went last time. */
  lastDrill?: { scenario: string; score: number } | null
}>()
const emit = defineEmits<{ shown: [boolean]; action: [boolean] }>()

const router = useRouter()
const af = useActiveFocus()
onMounted(() => af.start())
onBeforeUnmount(() => af.release())

const focus = computed(() => af.result.value.focus)
const parked = computed(() => af.result.value.parked)
watch(focus, f => emit('shown', !!f), { immediate: true })

// ── Header ──
const trend = computed(() => (focus.value ? trendBars(focus.value) : null))
const trendLine = computed(() => (focus.value ? focusTrendLine(focus.value) : ''))
const rank = useStaleLoad<RankSnapshot[]>('focus-loop:rank', async () => ((await window.api?.stats?.rrHistory?.('all').catch(() => [])) ?? []) as RankSnapshot[])
const rankText = computed(() => rankLine(rank.data.value))

// ── 1 · Before you queue ──
const rulebook = useDrillRulebook(window.api?.trainer)
const scenario = computed(() => focusMetricScenario(focus.value?.habit.metric, rulebook.value))
const drillName = computed(() => (scenario.value ? drillDisplayName(scenario.value) : ''))
const drillArt = computed(() => drillFrame(scenario.value)?.url ?? '')
const drillWhy = computed(() => {
  const t = (focus.value ? rulebook.value?.[focus.value.habit.metric]?.title ?? '' : '').trim()
  return t && !/[.!?]$/.test(t) ? `${t}.` : t
})
const lastRun = computed(() => (props.lastDrill && props.lastDrill.scenario === scenario.value ? props.lastDrill.score : null))
// No trainer drill: the rulebook's practice step (rerun your own deaths behind this focus, or a next-match habit).
const practice = computed(() => (scenario.value ? null : focusPracticeStep(focus.value?.habit.metric, rulebook.value, canRematch())))
const rerunBusy = ref(false)
const rerunNote = ref('')
watch(() => focus.value?.habit.metric, () => { rerunNote.value = '' })
async function startRerun(): Promise<void> {
  const metric = focus.value?.habit.metric
  if (!metric || rerunBusy.value) return
  rerunBusy.value = true
  rerunNote.value = ''
  const res = await rerunFocusDeaths(metric)
  rerunBusy.value = false
  rerunNote.value = res.ok ? '' : res.error
}
watch([scenario, practice], ([s, p]) => emit('action', !!s || p?.kind === 'rerun_moments'), { immediate: true })
function startDrill(): void {
  // Opens Practice and starts the trainer on this drill (TrainingHubView reads `start=1` once).
  router.push({ path: '/training', query: scenario.value ? { scenario: scenario.value, start: '1' } : {} }).catch(() => {})
}

// ── 2 · Last match ──
const lastReport = af.lastReport
const lastId = computed(() => focus.value?.last?.matchId ?? null)
const lastArt = computed(() => (lastReport.value?.map ? getMapImage(lastReport.value.map) : ''))
const lastHeadline = computed(() => (focus.value ? lastMatchHeadline(focus.value, lastReport.value, m => formatMapLabel(m)) : ''))
const rewatch = ref<Array<{ round: number; why: string | null }>>([])
watch([lastId, () => focus.value?.habit.metric], async ([id, metric]) => {
  rewatch.value = []
  if (!id || !metric) return
  const res = await window.api?.app?.getMatchReport?.(id).catch(() => null)
  if (!res?.ok || lastId.value !== id) return
  rewatch.value = roundsToRewatch(metric, res.report.report?.facts, res.report.report?.notes?.watch_rounds)
}, { immediate: true })
function openReport(round?: number): void {
  if (!lastId.value) return
  router.push({ path: `/report/${lastId.value}`, query: round ? { round: String(round) } : {} }).catch(() => {})
}

// ── 3 · After you play ──
const slots = computed(() => (focus.value ? afterSlots(focus.value) : []))

// ── Parked habits and Change focus ──
const parkedText = computed(() => parkedLine(parked.value))
const showParked = ref(false)
const picking = ref(false)
const choices = computed(() => {
  const costs = rankHabits(af.samples.value)
  return VALORANT_HABITS.map(h => ({ habit: h, cost: costs.find(c => c.habit === h) ?? null }))
    .filter(c => c.cost)
})
async function choose(metric: string): Promise<void> {
  if (await af.choose(metric)) picking.value = false
}
const done = af.done

// A What's new action for a habit (Clutches won): open Change focus with that row outlined. A pooled habit
// that isn't unlocked yet gets one static row saying how far along it is.
const root = ref<HTMLElement | null>(null)
const landedMetric = ref<string | null>(null)
const lockedRow = computed(() => {
  const h = habitDef(landedMetric.value)
  if (!h?.pooled || choices.value.some(c => c.habit.metric === h.metric)) return null
  const { events } = pooledShare(h, af.samples.value.slice(-FOCUS_WINDOW_MATCHES))
  return { habit: h, line: `${Math.min(events, h.pooled.events)} of ${h.pooled.events} ${h.pooled.many} in your last ${FOCUS_WINDOW_MATCHES} ranked · unlocks at ${h.pooled.events}` }
})
watch([focus, () => landingState.pending], async () => {
  if (!focus.value) return
  const l = takeLanding('focus_choose')
  if (!l) return
  landedMetric.value = l.metric
  picking.value = true
  await nextTick()
  flashLanded(root.value?.querySelector(`[data-habit="${l.metric}"]`))
}, { immediate: true })
</script>

<template>
  <section v-if="done" class="fl-done uf-rise" aria-label="Focus done">
    <p class="uf-label">Focus done</p>
    <p class="uf-t2">{{ focusDoneLine(done) }}</p>
    <p v-if="focus" class="uf-t4">Next up: {{ focus.habit.label.toLowerCase() }}.</p>
    <button type="button" class="uf-link" @click="af.dismissDone()">Got it</button>
  </section>

  <section v-if="focus" ref="root" class="fl uf-rise" aria-label="Your focus">
    <header class="fl-head">
      <div class="fl-say">
        <p class="uf-label">Your focus · week {{ focus.week }}</p>
        <h1 class="uf-d2 fl-title">{{ focus.habit.title }}</h1>
        <p class="uf-t1">{{ focusSentence(focus) }}</p>
        <p class="uf-t4 fl-muted">{{ pickerLine(focus.by, focus.coachName) }} Coach and Practice stay on this one habit until it's done.</p>
      </div>
      <div v-if="trend && trend.bars.length" class="fl-trend">
        <p class="uf-label">{{ focus.habit.label }} · last {{ trend.bars.length }} matches</p>
        <div class="fl-bars" role="img" :aria-label="`${focus.habit.label}, last ${trend.bars.length} matches: ${trend.bars.map(b => b.label).join('; ')}`">
          <span v-for="b in trend.bars" :key="b.key" class="fl-bar" :class="{ 'is-now': b.now }" :style="{ height: `${b.height}%` }" :title="b.label" />
          <i class="fl-target" :style="{ bottom: `${trend.targetAt}%` }" />
        </div>
        <p class="uf-t4 fl-muted"><template v-if="trendLine">{{ trendLine }}. </template>{{ focusDoneRule(focus) }} <span class="fl-teal">Target line</span>.</p>
        <p v-if="rankText" class="uf-t4 fl-muted">{{ rankText }}</p>
      </div>
    </header>

    <FocusMomentsList :habit="focus.habit" />

    <div class="fl-cols">
      <div class="fl-col">
        <p class="uf-label">1 · Before you queue</p>
        <img v-if="drillArt" :src="drillArt" :alt="`${drillName} drill in the trainer`" class="fl-art">
        <template v-if="scenario">
          <h2 class="uf-t3 fl-h">{{ drillName }}</h2>
          <p class="uf-t4 fl-muted">{{ drillWhy || focus.habit.tip }}<template v-if="lastRun != null"> Your last run: {{ lastRun }}.</template></p>
          <div><UfButton variant="primary" icon="play" @click="startDrill">Start drill</UfButton></div>
        </template>
        <template v-else-if="practice">
          <h2 class="uf-t3 fl-h">{{ practice.label }}</h2>
          <p class="uf-t4 fl-muted">{{ practice.text }}</p>
          <p v-if="practice.prompt" class="uf-t4">{{ practice.prompt }}</p>
          <div v-if="practice.kind === 'rerun_moments'">
            <UfButton variant="primary" icon="play" :disabled="rerunBusy" @click="startRerun">{{ rerunBusy ? 'Building your rerun…' : 'Start rerun' }}</UfButton>
          </div>
          <p v-if="rerunNote" class="uf-t4 fl-muted" role="status">{{ rerunNote }}</p>
        </template>
        <template v-else>
          <h2 class="uf-t3 fl-h">Your next match</h2>
          <p class="uf-t4 fl-muted">{{ focus.habit.tip }} There's no trainer drill for this habit yet, so the practice is in the match itself.</p>
          <button type="button" class="uf-link" @click="startDrill">Warm up in Practice →</button>
        </template>
      </div>

      <div class="fl-col">
        <p class="uf-label">2 · Last match</p>
        <img v-if="lastArt" :src="lastArt" :alt="lastReport?.map ? `${formatMapLabel(lastReport.map)}` : ''" class="fl-art">
        <h2 v-if="lastHeadline" class="uf-t3 fl-h">{{ lastHeadline }}</h2>
        <ul v-if="rewatch.length" class="fl-rows" aria-label="Rounds to rewatch">
          <li v-for="r in rewatch" :key="r.round">
            <button type="button" class="fl-row" @click="openReport(r.round)">
              <span>Round {{ r.round }}<template v-if="r.why"> · {{ r.why }}</template></span><span class="fl-muted">Open</span>
            </button>
          </li>
        </ul>
        <button v-if="lastId" type="button" class="uf-link" @click="openReport()">Open match report →</button>
      </div>

      <div class="fl-col">
        <p class="uf-label">3 · After you play</p>
        <p class="uf-d3">{{ focusLeftLine(focus) }}</p>
        <p class="uf-t4 fl-muted">{{ focusCheckLine(focus) }}</p>
        <ul v-if="!focus.sample" class="fl-rows" :aria-label="focus.beforeAfter ? 'Before and now' : 'Matches to go'">
          <li v-for="(s, i) in slots" :key="i" class="fl-row fl-row--static">
            <span>{{ s.label }}</span><span :class="s.state === 'hit' ? 'fl-teal' : 'fl-muted'">{{ s.value ?? (s.state === 'hit' ? 'on target' : 'waiting') }}</span>
          </li>
        </ul>
      </div>
    </div>

    <footer class="fl-foot">
      <p class="uf-t4 fl-muted">{{ parkedText || 'No other habits to work on right now.' }}</p>
      <span class="fl-links">
        <button v-if="parked.length" type="button" class="uf-link" :aria-expanded="showParked" @click="showParked = !showParked">{{ showParked ? 'Hide parked habits' : 'See parked habits' }}</button>
        <button v-if="!focus.locked" type="button" class="uf-link" :aria-expanded="picking" @click="picking = !picking">Change focus</button>
      </span>
    </footer>
    <ul v-if="showParked && !picking" class="fl-rows fl-list" aria-label="Parked habits">
      <li v-for="p in parked" :key="p.habit.metric" class="fl-row fl-row--static">
        <span>{{ p.habit.label }}</span><span class="fl-muted">{{ costLine(p) }}</span>
      </li>
    </ul>
    <div v-if="picking && !focus.locked" class="fl-list">
      <p class="uf-t4 fl-muted">Pick the one habit to work on. The others wait until it's done.</p>
      <ul class="fl-rows" aria-label="Change focus">
        <li v-for="c in choices" :key="c.habit.metric">
          <button type="button" class="fl-row" :data-habit="c.habit.metric" :aria-current="c.habit.metric === focus.habit.metric" @click="choose(c.habit.metric)">
            <span>{{ c.habit.label }}<template v-if="c.habit.metric === focus.habit.metric"> · current</template></span>
            <span class="fl-muted">{{ c.cost ? costLine(c.cost) : '' }}</span>
          </button>
        </li>
        <li v-if="lockedRow">
          <div class="fl-row fl-row--static" :data-habit="lockedRow.habit.metric">
            <span class="fl-muted">{{ lockedRow.habit.label }} · not unlocked yet</span>
            <span class="fl-muted">{{ lockedRow.line }}</span>
          </div>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.fl { display: flex; flex-direction: column; gap: 32px; padding: 32px 40px 8px; max-width: 1100px; }
.fl-done { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; padding: 20px 40px 0; max-width: 1100px; }
.fl-head { display: flex; flex-wrap: wrap; gap: 32px; align-items: flex-end; justify-content: space-between; padding-bottom: 28px; border-bottom: 1px solid var(--uf-line); }
.fl-say { flex: 1 1 480px; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.fl-title { margin: 0; }
.fl-say .uf-t1 { margin: 0; max-width: 680px; }
.fl-muted { color: var(--uf-muted); margin: 0; }
.fl-teal { color: var(--uf-win); }
.fl-trend { flex: 0 1 300px; display: flex; flex-direction: column; gap: 10px; }
.fl-bars { position: relative; display: flex; align-items: flex-end; gap: 10px; height: 96px; border-bottom: 1px solid var(--uf-line-2); }
.fl-bar { flex: 1; background: var(--uf-line-2); }
.fl-bar.is-now { background: var(--uf-bone); }
.fl-target { position: absolute; left: 0; right: 0; border-top: 1px dashed var(--uf-win); }
.fl-cols { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.fl-col { display: flex; flex-direction: column; gap: 12px; padding: 0 28px; border-right: 1px solid var(--uf-line); min-width: 0; }
.fl-col:first-child { padding-left: 0; }
.fl-col:last-child { padding-right: 0; border-right: 0; }
.fl-col .uf-label, .fl-col .uf-d3 { margin: 0; }
.fl-col > .uf-link { align-self: flex-start; }
.fl-art { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; display: block; }
.fl-h { margin: 0; }
.fl-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.fl-rows > li { border-top: 1px solid var(--uf-line); }
.fl-rows > li:last-child { border-bottom: 1px solid var(--uf-line); }
.fl-row { display: flex; justify-content: space-between; gap: 12px; width: 100%; padding: 10px 0; background: none; border: 0; color: var(--uf-bone); font: inherit; text-align: left; cursor: pointer; }
.fl-row:hover > span:first-child { color: var(--uf-red); }
.fl-row--static { cursor: default; }
.fl-foot { display: flex; flex-wrap: wrap; gap: 12px 32px; justify-content: space-between; align-items: center; padding-top: 20px; border-top: 1px solid var(--uf-line); }
.fl-foot .uf-t4 { flex: 1 1 420px; }
.fl-links { display: flex; gap: 24px; }
.fl-list { display: flex; flex-direction: column; gap: 10px; max-width: 640px; }
@media (max-width: 900px) {
  .fl { padding: 24px 20px 8px; }
  .fl-cols { grid-template-columns: minmax(0, 1fr); gap: 28px; }
  .fl-col { padding: 0; border-right: 0; }
}
</style>
