<script setup lang="ts">
/**
 * "Where you were looking" for this match: the minimap with this match's deaths and which way you faced.
 * GET /insights/map with match_id. Renders nothing until the match has deaths placed on the map.
 */
import { computed, ref, watch } from 'vue'
import { useVodReview } from '../../../composables/useVodReview'
import YourMapBody from '../yourmap/YourMapBody.vue'
import { isEmpty, mapUuidFor, type MapInsights } from '../yourmap/your-map'

const { timeline } = useVodReview()
const md = computed(() => (timeline.value ?? null) as unknown as { game?: string; matchId?: string | null; map?: string | null } | null)
const insights = ref<MapInsights | null>(null)

let seq = 0
async function load() {
  insights.value = null
  const t = md.value
  const matchId = t?.game === 'valorant' ? t.matchId : null
  const map = mapUuidFor(t?.map) ?? t?.map ?? null
  if (!matchId || !map || !window.api?.insights) return
  const mine = ++seq
  const res = await window.api.insights.map({ map, matchId, side: 'all' }).catch(() => null)
  if (mine !== seq || !res?.ok) return
  insights.value = res.insights
}
watch(() => [md.value?.matchId, md.value?.map], load, { immediate: true })

const show = computed(() => !isEmpty(insights.value) && insights.value!.points.some(p => p.kind === 'death'))
</script>

<template>
  <section v-if="show" class="wl3 uf-reveal" aria-label="Where you were looking this match">
    <span class="uf-label">Where you were looking · this match</span>
    <YourMapBody :insights="insights" compact />
  </section>
</template>

<style scoped>
.wl3 { display: flex; flex-direction: column; gap: 14px; padding: 16px 0; border-top: 1px solid var(--uf-line); }
</style>
