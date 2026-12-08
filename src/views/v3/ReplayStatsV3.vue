<script setup lang="ts">
/**
 * Shooting, movement and utility (Valorant, under Progress, next to Your map): numbers from your own
 * parsed match replays over the last 30 days. Its own screen rather than a Your map section because
 * these numbers cover every map, and Your map is filtered by map and side.
 * Deep link `?match_id=` (a focus round from Coach): that one match only.
 */
import { onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { deepLinkQuery } from '../../lib/focus-moments'
import UfSkeleton from '../../components/v3/UfSkeleton.vue'
import ReplayStatsBody from '../../components/v3/replaystats/ReplayStatsBody.vue'
import type { ReplayStats } from '../../components/v3/replaystats/replay-stats'

const route = useRoute()
const router = useRouter()
const matchId = ref(deepLinkQuery(route.query).matchId)
const stats = ref<ReplayStats | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)

async function load() {
  loading.value = true
  error.value = null
  const res = await window.api?.insights?.replayStats(matchId.value ? { matchId: matchId.value } : { days: 30 }).catch(() => null)
  loading.value = false
  if (!res || !res.ok) { error.value = res && !res.ok ? res.error : 'Could not load your replay stats.'; return }
  stats.value = res.stats
}
onMounted(load)
function showAll(): void {
  matchId.value = null
  router.replace({ path: '/stats/shooting' }).catch(() => {})
  void load()
}
</script>

<template>
  <div class="rs">
    <header class="rs-head uf-rise">
      <RouterLink to="/stats" class="uf-t4 rs-back">Progress</RouterLink>
      <h1 class="uf-d2" style="margin: 0">Shooting, movement and utility</h1>
      <span v-if="matchId" class="uf-t4 rs-faint" data-testid="replay-stats-one-match">One match, from its replay. <button type="button" class="uf-link" @click="showAll">Show your last 30 days</button></span>
      <span v-else class="uf-t4 rs-faint">Last 30 days, from your match replays</span>
    </header>

    <p v-if="error" class="uf-t4 rs-error" role="status">{{ error }} <button type="button" class="uf-link" @click="load">Retry</button></p>
    <div v-if="loading" class="rs-skel" role="status" aria-label="Loading your replay stats">
      <UfSkeleton :w="'min(720px, 100%)'" :h="28" />
      <UfSkeleton :lines="6" />
    </div>
    <ReplayStatsBody v-else-if="!error" :stats="stats" />
  </div>
</template>

<style scoped>
.rs { container-type: inline-size; height: 100%; overflow-y: auto; box-sizing: border-box; padding: 28px 40px 40px; display: flex; flex-direction: column; gap: 26px; }
.rs-head { display: flex; flex-direction: column; gap: 4px; }
.rs-back { color: var(--uf-muted); text-decoration: none; }
.rs-back::before { content: '← '; }
.rs-back:hover { color: var(--uf-bone); }
.rs-faint { color: var(--uf-muted); }
.rs-error { margin: 0; display: flex; gap: 10px; align-items: baseline; }
.rs-skel { display: flex; flex-direction: column; gap: 22px; }
</style>
