<script setup lang="ts">
/**
 * "Shooting and movement · this match": first bullet stopped vs moving and running near enemies,
 * from this match's replay. GET /insights/replay-stats with match_id. Renders nothing without data.
 */
import { computed, ref, watch } from 'vue'
import { useVodReview } from '../../../composables/useVodReview'
import ReplayStatsBody from '../replaystats/ReplayStatsBody.vue'
import { isEmpty, type ReplayStats } from '../replaystats/replay-stats'

const { timeline } = useVodReview()
const md = computed(() => (timeline.value ?? null) as unknown as { game?: string; matchId?: string | null } | null)
const stats = ref<ReplayStats | null>(null)

let seq = 0
async function load() {
  stats.value = null
  const t = md.value
  const matchId = t?.game === 'valorant' ? t.matchId : null
  if (!matchId || !window.api?.insights?.replayStats) return
  const mine = ++seq
  const res = await window.api.insights.replayStats({ matchId }).catch(() => null)
  if (mine !== seq || !res?.ok) return
  stats.value = res.stats
}
watch(() => md.value?.matchId, load, { immediate: true })

const show = computed(() => !isEmpty(stats.value))
</script>

<template>
  <section v-if="show" class="rsm3 uf-reveal" aria-label="Shooting and movement this match">
    <span class="uf-label">Shooting and movement · this match</span>
    <ReplayStatsBody :stats="stats" compact />
  </section>
</template>

<style scoped>
.rsm3 { display: flex; flex-direction: column; gap: 14px; padding: 16px 0; border-top: 1px solid var(--uf-line); }
</style>
