<script setup lang="ts">
/**
 * Practice › Today: the Rank Up Challenge week (UI v3). The week's sessions against the target (a week
 * is the unit, no daily streak), the repair offer when last week fell short, the practice-dip note from
 * week 2, and the step that is not a drill (benchmark tomorrow, target done). Presentational only.
 */
import { computed } from 'vue'
import UfButton from '../UfButton.vue'
import { weeklyTarget, type RankUpNextStep, type RankUpState } from '../../../lib/rank-up-challenge'

const props = defineProps<{
  state: RankUpState
  /** The next step when it is not already leading the hero (null when it is). */
  step: RankUpNextStep | null
  /** Benchmark recorded / refused, said once. */
  notice: string | null
  /** "Day 1 cold benchmark: tomorrow, make … your first drill" after a run today, or null. */
  tomorrow: string | null
}>()
const emit = defineEmits<{ 'open-web': [path: string] }>()

const c = computed(() => props.state.challenge)
const week = computed(() => weeklyTarget(props.state.schedule))
const marksLabel = computed(() => week.value?.text ?? '')
const dayLine = computed(() => {
  const ch = c.value
  if (!ch) return ''
  if (ch.status !== 'active') return 'Finished'
  return `Day ${Math.min(ch.day, 30)} of 30 · week ${Math.min(ch.week, 4)}`
})
</script>

<template>
  <section v-if="c" class="uf-ru uf-rise uf-d1s" aria-labelledby="uf-ru-head">
    <div class="uf-ru-head">
      <span id="uf-ru-head" class="uf-label">Rank Up Challenge</span>
      <span class="uf-t4">{{ dayLine }}</span>
    </div>

    <p v-if="notice" class="uf-t3 uf-ru-notice" role="status">{{ notice }}</p>
    <p v-if="tomorrow" class="uf-t3 uf-ru-notice">{{ tomorrow }}</p>

    <div v-if="week" class="uf-ru-week">
      <ol class="uf-ru-marks" role="img" :aria-label="marksLabel">
        <li v-for="(done, i) in week.marks" :key="i" :class="{ 'is-done': done }" aria-hidden="true">
          <span class="uf-ru-mark-n">{{ i + 1 }}</span>
        </li>
      </ol>
      <p class="uf-t3" style="margin: 0">{{ week.text }}</p>
    </div>
    <p v-if="week?.repair" class="uf-t4 uf-ru-line">{{ week.repair }}</p>
    <p v-if="state.schedule?.dip_note" class="uf-t4 uf-ru-line">{{ state.schedule.dip_note }}</p>
    <p v-if="c.if_then_plan" class="uf-t4 uf-ru-line">Your plan: {{ c.if_then_plan }}</p>

    <div v-if="step" class="uf-ru-step">
      <p class="uf-t3" style="margin: 0">{{ step.title }}</p>
      <p class="uf-t4 uf-ru-line">{{ step.body }}</p>
      <UfButton v-if="step.webPath" variant="link" @click="emit('open-web', step.webPath)">Open on upforge.gg</UfButton>
    </div>
  </section>
</template>

<style scoped>
.uf-ru { display: flex; flex-direction: column; gap: 10px; max-width: 760px; }
.uf-ru-head { display: flex; align-items: baseline; gap: 8px 18px; flex-wrap: wrap; }
.uf-ru-notice { margin: 0; }
.uf-ru-week { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
/* One square per session: filled when done, numbered so it does not rely on colour alone. */
.uf-ru-marks { display: flex; gap: 6px; list-style: none; margin: 0; padding: 0; }
.uf-ru-marks li { width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; border: 1px solid var(--uf-line-2); color: var(--uf-faint); }
.uf-ru-marks li.is-done { background: var(--uf-win); border-color: var(--uf-win); color: var(--uf-bg); }
.uf-ru-mark-n { font: 600 12px/1 var(--uf-body); font-variant-numeric: tabular-nums; }
.uf-ru-line { margin: 0; line-height: 1.5; max-width: 620px; }
.uf-ru-step { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; padding-top: 4px; }
</style>
