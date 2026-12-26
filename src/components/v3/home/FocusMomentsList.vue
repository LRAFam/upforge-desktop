<script setup lang="ts">
/**
 * "Your N rounds": the rounds behind the active focus count, newest match first, each opening that moment
 * (match report round, Your map, shooting stats, Rerun this death). Rows are the API's list (GET
 * /api/focus/moments); matches without round data are named as missing, never counted as zero.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { FocusMoment, FocusMomentsHabit } from '../../../../electron/main/ipc/focus-moments-ipc'
import type { HabitDef } from '../../../lib/active-focus'
import { groupByMatch, mapTarget, missingLine, momentMatchLine, momentsHeading, reportTarget, statsTarget, type RouteTarget } from '../../../lib/focus-moments'
import { rerunDeath } from '../../../lib/rerun-launch'
import { focusMoment, type WatchMoment } from '../../../lib/watch-moment'
import MomentPlayerV3 from '../matchpage/MomentPlayerV3.vue'
import { formatMapLabel } from '../../../lib/valorant'
import { flashLanded, landingState, takeLanding } from '../../../lib/whats-new-landing'

const props = defineProps<{ habit: HabitDef }>()

/** Rows shown before "Show all". */
const FIRST_ROWS = 6

const data = ref<FocusMomentsHabit | null>(null)
const failed = ref(false)
const open = ref(false)
const showAll = ref(false)
const rerunBusy = ref<number | null>(null)
const rerunError = ref<{ duelId: number; text: string } | null>(null)

let seq = 0
watch(() => props.habit.metric, async (metric) => {
  const mine = ++seq
  data.value = null
  failed.value = false
  showAll.value = false
  const load = window.api?.insights?.focusMoments
  if (!load) return
  const res = await load(metric).catch(() => null)
  if (mine !== seq) return
  if (!res || !res.ok) { failed.value = true; return }
  const h = res.habits[metric]
  data.value = h && h.perMoment ? h : null
}, { immediate: true })

const heading = computed(() => (data.value ? momentsHeading(props.habit, data.value) : ''))
const missing = computed(() => (data.value ? missingLine(data.value) : ''))
const shown = computed(() => (data.value ? (showAll.value ? data.value.moments : data.value.moments.slice(0, FIRST_ROWS)) : []))
const groups = computed(() => groupByMatch(shown.value))
const hidden = computed(() => (data.value ? data.value.moments.length - shown.value.length : 0))

const watching = ref<WatchMoment | null>(null)
const router = useRouter()
const go = (t: RouteTarget | null) => { if (t) router.push(t).catch(() => {}) }

// "Show my rounds" in What's new: open the list and outline its first row.
const root = ref<HTMLElement | null>(null)
watch([data, () => landingState.pending], async () => {
  if (!data.value?.moments.length || !takeLanding('focus_rounds')) return
  open.value = true
  await nextTick()
  flashLanded(root.value?.querySelector('.fm-row'))
})

async function rerun(m: FocusMoment): Promise<void> {
  const id = m.opens.rerun?.duelId
  if (id == null || rerunBusy.value != null) return
  rerunBusy.value = id
  rerunError.value = null
  const res = await rerunDeath(id)
  rerunBusy.value = null
  if (!res.ok) rerunError.value = { duelId: id, text: res.error }
}
</script>

<template>
  <section v-if="data" ref="root" class="fm" aria-label="Your rounds for this focus">
    <button v-if="data.moments.length" type="button" class="fm-toggle" :aria-expanded="open" @click="open = !open">
      <span class="uf-t3">{{ heading }}</span><span class="uf-t4 fm-muted">{{ open ? 'Hide' : 'Show them' }}</span>
    </button>
    <p v-else class="uf-t3 fm-none">{{ heading }}</p>

    <template v-if="open">
      <div v-for="g in groups" :key="g.matchId" class="fm-match">
        <p class="uf-t4 fm-muted fm-matchline">{{ momentMatchLine(g.rows[0], formatMapLabel) || 'Match' }}</p>
        <ul class="fm-rows">
          <li v-for="m in g.rows" :key="`${m.matchId}#${m.round}`" class="fm-row">
            <span class="uf-t3">{{ m.label }}</span>
            <span class="fm-acts">
              <button type="button" class="uf-link" :aria-label="`Watch round ${m.round}`" @click="watching = focusMoment(m)">Watch</button>
              <button type="button" class="uf-link" @click="go(reportTarget(m))">Report</button>
              <button v-if="mapTarget(m)" type="button" class="uf-link" @click="go(mapTarget(m))">Your map</button>
              <button v-if="statsTarget(m)" type="button" class="uf-link" @click="go(statsTarget(m))">Shooting</button>
              <button v-if="m.opens.rerun" type="button" class="uf-link" :disabled="rerunBusy != null" @click="rerun(m)">
                {{ rerunBusy === m.opens.rerun.duelId ? 'Building your rerun…' : 'Rerun this death' }}
              </button>
            </span>
            <span v-if="rerunError && rerunError.duelId === m.opens.rerun?.duelId" class="uf-t4 fm-err" role="status">{{ rerunError.text }}</span>
          </li>
        </ul>
      </div>
      <button v-if="hidden > 0" type="button" class="uf-link fm-more" @click="showAll = true">Show all {{ data.moments.length }}</button>
    </template>
    <MomentPlayerV3 :moment="watching" @close="watching = null" />
    <p v-if="missing && (open || !data.moments.length)" class="uf-t4 fm-muted">{{ missing }}</p>
  </section>
  <p v-else-if="failed" class="uf-t4 fm-muted">Couldn't load the rounds behind this number.</p>
</template>

<style scoped>
.fm { display: flex; flex-direction: column; gap: 10px; max-width: 1100px; }
.fm-toggle { display: flex; justify-content: space-between; gap: 16px; width: 100%; padding: 0 0 12px; background: none; border: 0; border-bottom: 1px solid var(--uf-line); color: var(--uf-bone); font: inherit; text-align: left; cursor: pointer; }
.fm-toggle:hover > span:first-child { color: var(--uf-red); }
.fm-none { margin: 0; }
.fm-muted { color: var(--uf-muted); margin: 0; }
.fm-match { display: flex; flex-direction: column; gap: 4px; }
.fm-matchline { padding-top: 8px; }
.fm-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.fm-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 6px 20px; padding: 8px 0; border-top: 1px solid var(--uf-line); }
.fm-acts { display: flex; flex-wrap: wrap; gap: 16px; }
.fm-err { flex-basis: 100%; color: var(--uf-lost, var(--uf-red)); margin: 0; }
.fm-more { align-self: flex-start; }
</style>
