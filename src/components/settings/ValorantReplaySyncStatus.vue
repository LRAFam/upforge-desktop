<script setup lang="ts">
/** Replay sync health under the "Use VALORANT match replays" toggle: status, last upload, reason, Retry, and the
 *  replay limit (paused until / near the limit, with the next plan's upgrade link). */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { ReplaySyncSummary } from '../../../electron/main/valorant-replay-sync'
import { formatRelativeTime } from '../../lib/dashboard-match-row'
import { replaySyncStatusLine, replayUpgradeOffer } from '../../lib/replay-sync-status'
import { openUpgrade } from '../../lib/upgrade'

const props = defineProps<{ enabled: boolean }>()

const summary = ref<ReplaySyncSummary | null>(null)
const retrying = ref(false)
let timer: ReturnType<typeof setInterval> | null = null

async function load() {
  try {
    summary.value = await window.api.valorantReplay.syncStatus()
  } catch {
    summary.value = null
  }
}

async function retry() {
  if (retrying.value) return
  retrying.value = true
  try {
    summary.value = await window.api.valorantReplay.syncNow()
  } catch { /* keep the last status */ } finally {
    retrying.value = false
  }
}

const line = computed(() => (summary.value ? replaySyncStatusLine(summary.value, formatRelativeTime) : null))
const offer = computed(() => (summary.value ? replayUpgradeOffer(summary.value) : null))
const tone = computed(() => (summary.value?.health === 'failing' ? 'uf-tone-bad' : summary.value?.health === 'waiting' || summary.value?.health === 'paused' ? 'uf-tone-warn' : ''))
const canRetry = computed(() => props.enabled && (summary.value?.health === 'failing' || summary.value?.health === 'waiting'))

onMounted(() => {
  void load()
  timer = setInterval(() => { void load() }, 30_000)
})
onUnmounted(() => { if (timer) clearInterval(timer) })
watch(() => props.enabled, () => { void load() })
</script>

<template>
  <p v-if="line" class="uf-t4" :class="tone" role="status" data-testid="replay-sync-status">
    {{ line }}
    <button v-if="canRetry" type="button" class="uf-link" :disabled="retrying" @click="retry">
      {{ retrying ? 'Trying…' : 'Try now' }}
    </button>
    <button v-if="offer" type="button" class="uf-link" data-testid="replay-upgrade" @click="openUpgrade('replay-limit', { kind: 'plan', tier: offer.tier })">
      {{ offer.label }}
    </button>
  </p>
</template>
