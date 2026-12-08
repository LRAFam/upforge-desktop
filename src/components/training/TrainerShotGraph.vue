<script setup lang="ts">
import { computed } from 'vue'
import { shotBars, shotNumbers, shotSentence, shotSummary, SHOT_GRAPH_MAX_DEG } from '../../lib/trainer-shots'

const props = defineProps<{ metadata?: Record<string, unknown> }>()
const summary = computed(() => shotSummary(props.metadata))
const bars = computed(() => (summary.value ? shotBars(summary.value) : []))
const more = computed(() => (summary.value ? summary.value.n - bars.value.length : 0))
const H = 96
const guides = [2, 5].map(deg => ({ deg, y: H - (H * deg) / SHOT_GRAPH_MAX_DEG }))
const COLORS = { head: 'var(--uf-win)', body: 'color-mix(in srgb, var(--uf-win) 55%, transparent)', miss: 'var(--uf-loss)', none: 'var(--uf-faint)' }

function barTitle(i: number): string {
  const b = bars.value[i]
  const what = b.kind === 'head' ? 'Head' : b.kind === 'body' ? 'Body' : 'Miss'
  return b.err === null ? `Shot ${i + 1}: ${what}, no enemy in sight` : `Shot ${i + 1}: ${what}, ${b.err.toFixed(1)}° from the head`
}
</script>

<template>
  <section v-if="summary" class="shot-graph" aria-label="Shot by shot">
    <span class="uf-label">Shot by shot</span>
    <p class="uf-t3" style="margin: 0">{{ shotSentence(summary) }}</p>
    <span class="uf-t4 uf-num">{{ shotNumbers(summary) }}</span>
    <svg
      v-if="bars.length" class="shot-graph-svg" :viewBox="`0 0 ${bars.length * 12} ${H}`" preserveAspectRatio="none"
      role="img" :aria-label="`Angle from the nearest head at each of the first ${bars.length} shots`"
    >
      <line v-for="g in guides" :key="g.deg" x1="0" :x2="bars.length * 12" :y1="g.y" :y2="g.y" class="shot-graph-guide" />
      <rect
        v-for="(b, i) in bars" :key="i" :x="i * 12 + 2" :y="H - b.height * H" width="8" :height="b.height * H"
        :fill="COLORS[b.kind]"
      >
        <title>{{ barTitle(i) }}</title>
      </rect>
    </svg>
    <span class="uf-t4">
      Bar height: how far from the head at the click (top = {{ SHOT_GRAPH_MAX_DEG }}°+). Teal hit, red miss, grey nothing in sight.
      <template v-if="more > 0"> First {{ bars.length }} of {{ summary.n }} shots.</template>
      The trainer's end card replays the run.
    </span>
  </section>
</template>

<style scoped>
.shot-graph { display: flex; flex-direction: column; gap: 8px; align-items: stretch; width: 100%; }
.shot-graph-svg { width: 100%; max-width: 560px; height: 96px; border-bottom: 1px solid var(--uf-line); }
.shot-graph-guide { stroke: var(--uf-line); stroke-width: 1; vector-effect: non-scaling-stroke; }
</style>
