<script setup lang="ts">
/**
 * The official Valorant minimap with your kills (teal), deaths (red, clickable) and Keep / Stop zones.
 * The picked death draws a line to where the enemy stood. Coordinates are 0..1 (see your-map.ts minimapUv).
 */
import { computed } from 'vue'
import { deathIndexes, minimapImage, minimapUv, zoneMarks, type MapInsights } from './your-map'

const props = withDefaults(defineProps<{
  insights: MapInsights
  /** Index into insights.points of the picked death. */
  selected?: number | null
  showKills?: boolean
  showZones?: boolean
}>(), { selected: null, showKills: true, showZones: true })
const emit = defineEmits<{ select: [index: number | null] }>()

const S = 1000
const at = (x: number, y: number) => {
  const p = minimapUv(props.insights.map, x, y)
  return { x: p.u * S, y: p.v * S }
}
const img = computed(() => minimapImage(props.insights.map))
const zones = computed(() => (props.showZones ? zoneMarks(props.insights.zones).map(z => ({ ...z, at: at(z.x, z.y) })) : []))
const kills = computed(() => (props.showKills ? props.insights.points.filter(p => p.kind === 'kill').map(p => at(p.x, p.y)) : []))
const deaths = computed(() => deathIndexes(props.insights.points).map(i => {
  const p = props.insights.points[i]!
  return { i, at: at(p.x, p.y), round: p.round, agent: p.enemy_agent }
}))
const line = computed(() => {
  const p = props.selected == null ? null : props.insights.points[props.selected]
  if (!p || p.kind !== 'death' || p.enemy_x == null || p.enemy_y == null) return null
  return { from: at(p.x, p.y), to: at(p.enemy_x, p.enemy_y) }
})
function pick(i: number) { emit('select', props.selected === i ? null : i) }
</script>

<template>
  <svg class="ymm" :viewBox="`0 0 ${S} ${S}`" role="group" :aria-label="`${insights.map.name || 'Map'}: your kills and deaths`">
    <rect :width="S" :height="S" fill="#0e1116" />
    <image v-if="img" :href="img" x="0" y="0" :width="S" :height="S" opacity="0.55" preserveAspectRatio="xMidYMid meet" />
    <g v-for="z in zones" :key="z.callout" class="ymm-zone" :class="`is-${z.verdict}`">
      <circle :cx="z.at.x" :cy="z.at.y" r="46" />
      <text :x="z.at.x" :y="z.at.y - 56" text-anchor="middle">{{ z.label }} · {{ z.callout }}</text>
    </g>
    <circle v-for="(k, n) in kills" :key="`k${n}`" class="ymm-kill" :cx="k.x" :cy="k.y" r="9" />
    <template v-if="line">
      <line class="ymm-line" :x1="line.from.x" :y1="line.from.y" :x2="line.to.x" :y2="line.to.y" />
      <g class="ymm-enemy" :transform="`translate(${line.to.x} ${line.to.y})`">
        <path d="M-11 -11 L11 11 M11 -11 L-11 11" />
      </g>
    </template>
    <g
      v-for="d in deaths" :key="`d${d.i}`" class="ymm-death" :class="{ 'is-on': selected === d.i }"
      role="button" tabindex="0" :aria-pressed="selected === d.i"
      :aria-label="`Death${d.round != null ? ` in round ${d.round}` : ''}${d.agent ? ` to ${d.agent}` : ''}`"
      @click="pick(d.i)" @keydown.enter.prevent="pick(d.i)" @keydown.space.prevent="pick(d.i)"
    >
      <circle :cx="d.at.x" :cy="d.at.y" r="22" class="ymm-hit" />
      <circle :cx="d.at.x" :cy="d.at.y" r="11" class="ymm-dot" />
    </g>
  </svg>
</template>

<style scoped>
.ymm { width: 100%; aspect-ratio: 1; display: block; }
.ymm-zone circle { fill: none; stroke-width: 3; }
.ymm-zone.is-keep circle { stroke: var(--uf-win, #22a99b); }
.ymm-zone.is-stop circle { stroke: var(--uf-loss, #e8505b); }
.ymm-zone text { font: 600 24px 'IBM Plex Sans', system-ui, sans-serif; fill: var(--uf-bone, #ece8e1); paint-order: stroke; stroke: #0e1116; stroke-width: 6px; }
.ymm-kill { fill: var(--uf-win, #22a99b); opacity: 0.85; }
.ymm-death { cursor: pointer; outline: none; }
.ymm-hit { fill: transparent; }
.ymm-dot { fill: var(--uf-loss, #e8505b); stroke: #0e1116; stroke-width: 3; }
.ymm-death:hover .ymm-dot, .ymm-death:focus-visible .ymm-dot { stroke: var(--uf-bone, #ece8e1); }
.ymm-death.is-on .ymm-dot { stroke: var(--uf-bone, #ece8e1); stroke-width: 5; }
.ymm-line { stroke: var(--uf-bone, #ece8e1); stroke-width: 3; stroke-dasharray: 10 8; }
.ymm-enemy path { stroke: var(--uf-bone, #ece8e1); stroke-width: 5; stroke-linecap: square; }
</style>
