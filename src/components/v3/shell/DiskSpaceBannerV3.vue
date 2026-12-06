<script setup lang="ts">
/**
 * App-wide disk warning: shown on every page when recordings will fill the disk within two
 * weeks at the recent pace. It only points to "Free up space"; nothing is deleted from here.
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { diskOutlook, diskOutlookSnoozed, formatDiskBytes } from '../../../lib/disk-outlook'

const router = useRouter()
const SNOOZE_KEY = 'upforge.diskOutlookSnoozedAt'
const REFRESH_MS = 15 * 60 * 1000
/** Recordings change often; re-read the disk at most this often in response. */
const MIN_GAP_MS = 2 * 60 * 1000
let lastRefreshAt = 0

const freeBytes = ref<number | null>(null)
const bytesPerDay = ref<number | null>(null)
const snoozedAt = ref<number | null>(readSnooze())

function readSnooze(): number | null {
  try {
    const n = Number(localStorage.getItem(SNOOZE_KEY))
    return Number.isFinite(n) && n > 0 ? n : null
  } catch { return null }
}

async function refresh(force = false): Promise<void> {
  if (!force && Date.now() - lastRefreshAt < MIN_GAP_MS) return
  lastRefreshAt = Date.now()
  try {
    const [usage, estimate] = await Promise.all([window.api.storage.getUsage(), window.api.storage.getEstimate()])
    freeBytes.value = usage.freeDiskBytes
    bytesPerDay.value = estimate.recent.bytesPerDay
  } catch { /* keep the last reading */ }
}

const outlook = computed(() => diskOutlook({ freeBytes: freeBytes.value, bytesPerDay: bytesPerDay.value }, formatDiskBytes))
const visible = computed(() => outlook.value.show && !diskOutlookSnoozed(snoozedAt.value, outlook.value.tone))

function freeUp(): void {
  router.push({ path: '/settings', query: { tab: 'recording', section: 'free-up' } }).catch(() => {})
}
function later(): void {
  snoozedAt.value = Date.now()
  try { localStorage.setItem(SNOOZE_KEY, String(snoozedAt.value)) } catch { /* ignore */ }
}

let timer: ReturnType<typeof setInterval> | null = null
let offUpdated: (() => void) | null = null
onMounted(() => {
  void refresh(true)
  timer = setInterval(() => { void refresh(true) }, REFRESH_MS)
  const off = window.api.on?.('recordings:updated', () => { void refresh() })
  offUpdated = typeof off === 'function' ? off : null
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
  offUpdated?.()
})
</script>

<template>
  <div v-if="visible" class="uf-banner" role="status">
    <span class="uf-banner-dot" :class="outlook.tone === 'bad' ? 'is-red' : 'is-gold'" aria-hidden="true" />
    <p class="uf-banner-text" style="margin: 0"><span class="uf-banner-main" :title="outlook.text">{{ outlook.text }}</span></p>
    <div class="uf-banner-actions">
      <button type="button" class="uf-banner-link" :class="{ 'is-red': outlook.tone === 'bad' }" @click="freeUp">Free up space</button>
      <button type="button" class="uf-banner-link" @click="later">Later</button>
    </div>
  </div>
</template>
