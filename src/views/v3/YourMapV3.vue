<script setup lang="ts">
/**
 * Your map (Valorant, under Progress): where you win and lose fights on one map, from your own matches.
 * Opens on the last map you picked, else your most played (GET /insights/maps). Side: All / Attack / Defence.
 * Coach page hook (later, not now): your-map.ts focusCandidate() turns the worst Stop zone into a focus.
 * Deep link `?match_id=&round=&duel_id=` (a focus round from Coach): that one match's map, that death selected.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import UfTabs from '../../components/v3/UfTabs.vue'
import UfSkeleton from '../../components/v3/UfSkeleton.vue'
import YourMapBody from '../../components/v3/yourmap/YourMapBody.vue'
import { deepLinkQuery } from '../../lib/focus-moments'
import { EMPTY_LINE, SIDE_ITEMS, pickDefaultMap, type MapInsights, type MapPlayed, type MapSide } from '../../components/v3/yourmap/your-map'

const MAP_KEY = 'uf:your-map:map'
const SIDE_KEY = 'uf:your-map:side'
const stored = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const store = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }

const route = useRoute()
const router = useRouter()
/** One match only (deep link); cleared by "Show all your matches" or picking another map. */
const link = ref(deepLinkQuery(route.query))

const maps = ref<MapPlayed[]>([])
const mapId = ref<string | null>(null)
const side = ref<MapSide>((SIDE_ITEMS.some(s => s.key === stored(SIDE_KEY)) ? stored(SIDE_KEY) : 'all') as MapSide)
const insights = ref<MapInsights | null>(null)
const loadingMaps = ref(true)
const loading = ref(false)
const error = ref<string | null>(null)

async function loadMaps() {
  loadingMaps.value = true
  error.value = null
  const res = await window.api?.insights?.maps().catch(() => null)
  loadingMaps.value = false
  if (!res || !res.ok) { error.value = res && !res.ok ? res.error : 'Could not load your maps.'; return }
  maps.value = res.maps
  if (link.value.matchId) { void loadInsights(); return }
  mapId.value = pickDefaultMap(res.maps, stored(MAP_KEY))?.uuid ?? null
}

let seq = 0
async function loadInsights() {
  const id = mapId.value
  const one = link.value.matchId
  if (!id && !one) { insights.value = null; return }
  const mine = ++seq
  loading.value = true
  error.value = null
  const q = one ? { map: '', side: 'all' as MapSide, matchId: one } : { map: id as string, side: side.value, days: 30 }
  const res = await window.api?.insights?.map(q).catch(() => null)
  if (mine !== seq) return
  loading.value = false
  if (!res || !res.ok) { error.value = res && !res.ok ? res.error : 'Could not load your map.'; return }
  insights.value = res.insights
  // One-match view: the picker shows that match's map.
  if (one && res.insights?.map?.uuid) mapId.value = res.insights.map.uuid
}

watch([mapId, side], ([m, s]) => {
  if (link.value.matchId) {
    // Picking a map or side leaves the one-match view.
    if (!m || m === insights.value?.map?.uuid) return
    showAllMatches(m)
    return
  }
  if (m) store(MAP_KEY, m)
  store(SIDE_KEY, s)
  void loadInsights()
})
function showAllMatches(map?: string): void {
  link.value = { matchId: null, round: null, duelId: null }
  router.replace({ path: '/stats/map' }).catch(() => {})
  const next = map ?? insights.value?.map?.uuid ?? pickDefaultMap(maps.value, stored(MAP_KEY))?.uuid ?? null
  if (next && next !== mapId.value) mapId.value = next
  else void loadInsights()
}
onMounted(loadMaps)

const mapItems = computed(() => [...maps.value].sort((a, b) => b.matches - a.matches))
function retry() { if (!maps.value.length) void loadMaps(); else void loadInsights() }
</script>

<template>
  <div class="ym">
    <header class="ym-head uf-rise">
      <div class="ym-title">
        <RouterLink to="/stats" class="uf-t4 ym-back">Progress</RouterLink>
        <h1 class="uf-d2" style="margin: 0">Your map</h1>
      </div>
      <div v-if="maps.length" class="ym-controls">
        <select v-model="mapId" class="uf-select is-inline" aria-label="Map">
          <option v-for="m in mapItems" :key="m.uuid" :value="m.uuid">{{ m.name }} · {{ m.matches }} {{ m.matches === 1 ? 'match' : 'matches' }}</option>
        </select>
        <UfTabs :items="SIDE_ITEMS" :model-value="side" size="filter" label="Side" @update:model-value="side = $event as MapSide" />
      </div>
    </header>

    <p v-if="link.matchId" class="uf-t4 ym-one" data-testid="your-map-one-match">
      Showing one match<template v-if="link.round">, round {{ link.round }} selected</template>.
      <button type="button" class="uf-link" @click="showAllMatches()">Show all your matches</button>
    </p>
    <p v-if="error" class="uf-t4 ym-error" role="status">{{ error }} <button type="button" class="uf-link" @click="retry">Retry</button></p>

    <div v-if="loadingMaps || (loading && !insights)" class="ym-skel" role="status" aria-label="Loading your map">
      <UfSkeleton :w="'min(720px, 100%)'" :h="28" />
      <div class="ym-skel-grid"><UfSkeleton :h="'min(560px, 50cqw)'" /><UfSkeleton :lines="5" /></div>
    </div>
    <p v-else-if="!error && !maps.length" class="uf-t2 ym-empty" data-testid="your-map-no-maps">{{ EMPTY_LINE }}</p>
    <YourMapBody v-else-if="!error || insights" :insights="insights" :focus-duel-id="link.matchId ? link.duelId : null" :class="{ 'uf-refreshing': loading }" />
  </div>
</template>

<style scoped>
.ym { container-type: inline-size; height: 100%; overflow-y: auto; box-sizing: border-box; padding: 28px 40px 40px; display: flex; flex-direction: column; gap: 26px; }
.ym-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; }
.ym-title { display: flex; flex-direction: column; gap: 4px; }
.ym-back { color: var(--uf-muted); text-decoration: none; }
.ym-back::before { content: '← '; }
.ym-back:hover { color: var(--uf-bone); }
.ym-controls { display: flex; align-items: center; gap: 20px; }
.ym-one { margin: 0; color: var(--uf-muted); display: flex; gap: 10px; align-items: baseline; }
.ym-error { margin: 0; display: flex; gap: 10px; align-items: baseline; }
.ym-empty { margin: 0; max-width: 640px; }
.ym-skel { display: flex; flex-direction: column; gap: 22px; }
.ym-skel-grid { display: grid; grid-template-columns: minmax(0, 560px) minmax(260px, 1fr); gap: 36px; }
</style>
