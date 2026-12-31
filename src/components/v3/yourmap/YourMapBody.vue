<script setup lang="ts">
/**
 * Your map, the part under the controls: the coach sentence, the minimap with dots and Keep / Stop zones,
 * which way you were facing when you died, the picked death, and angles to keep or stop.
 * `compact` is the match page's "Where you were looking" (one match: no zones, no angles).
 */
import { computed, ref, watch } from 'vue'
import YourMapMinimap from './YourMapMinimap.vue'
import { EMPTY_LINE, angleLists, deathDetail, deathIndexes, headline, isEmpty, lookingSplit, rerunAction, sampleLine, type MapInsights } from './your-map'
import MomentPlayerV3 from '../matchpage/MomentPlayerV3.vue'
import { WATCH_LABEL, findFootage, mapDeathMoment, type WatchMoment } from '../../../lib/watch-moment'
import { REMATCH_LABEL, canRematch, rematchPeeks, rerunDeath } from '../../../lib/rerun-launch'

/** `focusDuelId`: select that fight when the insights load (a focus round opened from Coach). */
const props = withDefaults(defineProps<{ insights: MapInsights | null; compact?: boolean; focusDuelId?: number | null }>(), { compact: false, focusDuelId: null })

const selected = ref<number | null>(null)
watch(() => props.insights, (ins) => {
  const i = props.focusDuelId != null && ins && !isEmpty(ins) ? ins.points.findIndex(p => p.duel_id === props.focusDuelId) : -1
  selected.value = i >= 0 ? i : null
}, { immediate: true })
const rerunBusy = ref(false)
const rerunError = ref<string | null>(null)
/** Deaths the API said it cannot rerun (404): their action is hidden. */
const noRerun = ref<number[]>([])
watch(selected, () => { rerunError.value = null })
const empty = computed(() => isEmpty(props.insights))
const ins = computed(() => props.insights as MapInsights)
const looking = computed(() => (empty.value ? null : lookingSplit(ins.value.looking)))
const angles = computed(() => (empty.value ? { keep: [], stop: [] } : angleLists(ins.value.angles)))
const deathCount = computed(() => (empty.value ? 0 : deathIndexes(ins.value.points).length))
const picked = computed(() => {
  const p = selected.value == null || empty.value ? null : ins.value.points[selected.value]
  return p && p.kind === 'death' ? deathDetail(p) : null
})
const rerun = computed(() => {
  const a = rerunAction(selected.value == null || empty.value ? null : ins.value.points[selected.value])
  return a.kind === 'ready' && noRerun.value.includes(a.duelId) ? { kind: 'hidden' as const } : a
})

/** "Watch this moment": offered once the picked death has something to watch. */
const pickedMoment = ref<WatchMoment | null>(null)
const watching = ref<WatchMoment | null>(null)
watch(() => (selected.value == null || empty.value ? null : ins.value.points[selected.value]), async (point) => {
  pickedMoment.value = null
  watching.value = null
  const moment = mapDeathMoment(point)
  if (!moment) return
  const hasReplay = point?.source === 'replay' || point?.footage === 'replay'
  if (hasReplay || (await findFootage(moment)).length) {
    if (selected.value != null && ins.value.points[selected.value] === point) pickedMoment.value = moment
  }
}, { immediate: true })

/** "Rematch: the peeks that beat you": shown when you have replay deaths here and the trainer can play a session. */
const rematchShown = computed(() => !props.compact && deathCount.value > 0 && canRematch()
  && ins.value.points.some(p => p.kind === 'death' && p.duel_id != null && (p.source == null || p.source === 'replay')))
const rematchBusy = ref(false)
const rematchError = ref<string | null>(null)

async function startRematch() {
  if (rematchBusy.value) return
  rematchBusy.value = true
  rematchError.value = null
  const res = await rematchPeeks()
  rematchBusy.value = false
  if (!res.ok) rematchError.value = res.error
}

async function startRerun() {
  const r = rerun.value
  if (r.kind !== 'ready' || rerunBusy.value) return
  rerunBusy.value = true
  rerunError.value = null
  const res = await rerunDeath(r.duelId)
  rerunBusy.value = false
  if (!res.ok) {
    rerunError.value = res.error
    if (res.unavailable) noRerun.value = [...noRerun.value, r.duelId]
  }
}
</script>

<template>
  <p v-if="empty" class="uf-t2 ymb-empty" data-testid="your-map-empty">{{ EMPTY_LINE }}</p>
  <div v-else class="ymb" :class="{ 'is-compact': compact }" data-testid="your-map-loaded">
    <div v-if="!compact" class="ymb-lead">
      <p class="uf-t1 ymb-headline">{{ headline(ins) }}</p>
      <span class="uf-t4">{{ sampleLine(ins) }}</span>
      <div v-if="rematchShown" class="ymb-rematch">
        <button type="button" class="uf-btn-secondary" data-testid="rematch-peeks" :disabled="rematchBusy" @click="startRematch">
          {{ rematchBusy ? 'Building your rematch…' : REMATCH_LABEL }}
        </button>
        <span class="uf-t4 ymb-faint">Up to 5 of your recent deaths. The enemy moves the way it really did.</span>
        <span v-if="rematchError" class="uf-t4 ymb-lost" role="status">{{ rematchError }}</span>
      </div>
    </div>
    <div class="ymb-grid">
      <div class="ymb-map">
        <YourMapMinimap :insights="ins" :selected="selected" :show-zones="!compact" :show-kills="!compact" @select="selected = $event" />
        <span class="uf-t4 ymb-key">
          <i class="ymb-swatch is-death" /> Death, click for details
          <template v-if="!compact"><i class="ymb-swatch is-kill" /> Kill</template>
        </span>
      </div>
      <div class="ymb-side">
        <section v-if="looking" class="ymb-sec" aria-label="Where you were looking">
          <span v-if="!compact" class="uf-label">Where you were looking</span>
          <p class="uf-t3 ymb-line">{{ looking.line }}</p>
          <div class="ymb-split" role="img" :aria-label="looking.rows.map(r => `${r.label} ${r.n}`).join(', ')">
            <span v-for="r in looking.rows" :key="r.key" :class="`is-${r.key}`" :style="{ flexGrow: r.n }" />
          </div>
          <div class="ymb-split-legend">
            <span v-for="r in looking.rows" :key="r.key" class="uf-t4"><b class="uf-num">{{ r.n }}</b> {{ r.label.toLowerCase() }}</span>
          </div>
        </section>

        <section class="ymb-sec ymb-pick" aria-live="polite">
          <template v-if="picked">
            <span class="uf-t3">{{ picked.title }}</span>
            <span v-for="f in picked.facts" :key="f" class="uf-t4">{{ f }}</span>
            <span class="uf-t4 ymb-faint">The dashed line points to where they stood.</span>
            <button v-if="pickedMoment" type="button" class="uf-btn-secondary ymb-rerun" data-testid="watch-moment" @click="watching = pickedMoment">{{ WATCH_LABEL }}</button>
            <button v-if="rerun.kind === 'ready'" type="button" class="uf-btn-secondary ymb-rerun" data-testid="rerun-death" :disabled="rerunBusy" @click="startRerun">
              {{ rerunBusy ? 'Building your rerun…' : rerun.label }}
            </button>
            <span v-else-if="rerun.kind === 'update'" class="uf-t4 ymb-faint" data-testid="rerun-death-update">{{ rerun.label }}</span>
            <span v-if="rerunError" class="uf-t4 ymb-lost" role="status">{{ rerunError }}</span>
          </template>
          <span v-else class="uf-t4 ymb-faint">{{ deathCount ? `Click one of your ${deathCount} deaths to see who got you and from where.` : 'No deaths placed on the map.' }}</span>
        </section>

        <template v-if="!compact">
          <section v-if="angles.keep.length" class="ymb-sec" aria-label="Angles to keep">
            <span class="uf-label">Keep holding</span>
            <div v-for="a in angles.keep" :key="a.key" class="ymb-angle">
              <span class="uf-t3">{{ a.text }}<span v-if="a.offAngle" class="uf-t4 ymb-faint"> · off-angle</span></span>
              <span class="uf-t4 uf-num ymb-won">{{ a.record }}</span>
            </div>
          </section>
          <section v-if="angles.stop.length" class="ymb-sec" aria-label="Angles to stop">
            <span class="uf-label">Stop holding</span>
            <div v-for="a in angles.stop" :key="a.key" class="ymb-angle">
              <span class="uf-t3">{{ a.text }}<span v-if="a.offAngle" class="uf-t4 ymb-faint"> · off-angle</span></span>
              <span class="uf-t4 uf-num ymb-lost">{{ a.record }}</span>
            </div>
          </section>
          <p v-if="!angles.keep.length && !angles.stop.length" class="uf-t4 ymb-faint">Angles get a verdict after 4 fights from the same spot.</p>
        </template>
      </div>
    </div>
    <MomentPlayerV3 :moment="watching" @close="watching = null" />
  </div>
</template>

<style scoped>
.ymb { display: flex; flex-direction: column; gap: 22px; }
.ymb-empty { margin: 0; max-width: 640px; }
.ymb-lead { display: flex; flex-direction: column; gap: 6px; }
.ymb-headline { margin: 0; max-width: 820px; }
.ymb-grid { display: grid; grid-template-columns: minmax(0, 560px) minmax(260px, 1fr); gap: 36px; align-items: start; }
.ymb.is-compact .ymb-grid { grid-template-columns: minmax(0, 360px) minmax(220px, 1fr); gap: 24px; }
.ymb-map { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.ymb-key { display: flex; align-items: center; gap: 6px; }
.ymb-swatch { display: inline-block; width: 9px; height: 9px; border-radius: 50%; }
.ymb-swatch.is-death { background: var(--uf-loss); }
.ymb-swatch.is-kill { background: var(--uf-win); margin-left: 12px; }
.ymb-side { display: flex; flex-direction: column; min-width: 0; }
.ymb-sec { display: flex; flex-direction: column; gap: 8px; padding: 16px 0; border-top: 1px solid var(--uf-line); }
.ymb-sec:first-child { border-top: 0; padding-top: 0; }
.ymb-line { margin: 0; }
.ymb-split { display: flex; height: 8px; gap: 2px; }
.ymb-split > span { flex-basis: 0; min-width: 0; }
.ymb-split .is-front { background: var(--uf-muted); }
.ymb-split .is-side { background: var(--uf-loss); opacity: 0.7; }
.ymb-split .is-behind { background: var(--uf-loss); }
.ymb-split-legend { display: flex; gap: 18px; }
.ymb-split-legend b { color: var(--uf-bone); font-weight: 600; }
.ymb-pick { min-height: 70px; }
.ymb-rerun { align-self: flex-start; margin-top: 6px; }
.ymb-rematch { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 14px; margin-top: 6px; }
.ymb-angle { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; padding: 6px 0; border-top: 1px solid var(--uf-line); }
.ymb-won { color: var(--uf-win); }
.ymb-lost { color: var(--uf-loss); }
.ymb-faint { color: var(--uf-muted); }
@media (max-width: 900px) { .ymb-grid, .ymb.is-compact .ymb-grid { grid-template-columns: 1fr; } }
</style>
