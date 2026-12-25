<script setup lang="ts">
/**
 * UXQ1225-D05: "Make a guide on this" for paid players, next to the weakness it is about.
 * One confirm (says it uses one of this month's guides), then the API writes it in a queued job;
 * we check every few seconds and offer "Read it" in My guides. Renders nothing for Free.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { openWebFeature } from '../../../lib/web-explore-links'
import type { GuideUsage } from '../../../../electron/main/ipc/personal-guides-ipc'
import { canMakeGuides, guideConfirmLine, guideTypeFor, guidesLeftLine, guidesUsedUp } from './make-guide'

const props = defineProps<{ focusArea: string; metric?: string | null; tier?: string | null }>()

const usage = ref<GuideUsage | null>(null)
const step = ref<'idle' | 'confirm' | 'making' | 'ready' | 'failed'>('idle')
const message = ref('')
const allowed = computed(() => canMakeGuides(props.tier) && !!window.api?.guides)
const leftLine = computed(() => guidesLeftLine(usage.value))
const confirmLine = computed(() => guideConfirmLine(usage.value))
let timer: ReturnType<typeof setTimeout> | null = null
let started = 0
const POLL_MS = 5000
const POLL_MAX_MS = 5 * 60 * 1000

async function loadUsage() {
  if (!allowed.value) return
  const res = await window.api?.guides?.usage().catch(() => null)
  if (res?.ok) usage.value = res.usage
}
onMounted(loadUsage)
watch(() => props.tier, loadUsage)
watch(() => props.focusArea, () => { if (step.value !== 'making') step.value = 'idle' })

function stop() { if (timer) clearTimeout(timer); timer = null }
function poll(id: number) {
  stop()
  timer = setTimeout(async () => {
    const res = await window.api?.guides?.status(id).catch(() => null)
    if (res?.ok && res.status === 'completed') { step.value = 'ready'; return }
    if ((res?.ok && res.status === 'failed') || Date.now() - started > POLL_MAX_MS) {
      step.value = 'failed'
      message.value = "Couldn't write your guide. It didn't count. Try again."
      void loadUsage()
      return
    }
    poll(id)
  }, POLL_MS)
}
async function make() {
  const fn = window.api?.guides?.make
  if (!fn) return
  step.value = 'making'
  const res = await fn({ focusArea: props.focusArea, guideType: guideTypeFor(props.metric) }).catch(() => null)
  if (res?.ok) {
    if (res.usage) usage.value = res.usage
    started = Date.now()
    poll(res.guideId)
    return
  }
  step.value = 'failed'
  message.value = (res && !res.ok && res.error) || "Couldn't start your guide. Try again."
  if (res && !res.ok && res.limited) void loadUsage()
}
const openMyGuides = () => void openWebFeature('/my-guides')
onBeforeUnmount(stop)
</script>

<template>
  <div v-if="allowed" class="mg3">
    <p v-if="step === 'making'" class="uf-t4" role="status">Writing your guide. This takes about a minute.</p>
    <p v-else-if="step === 'ready'" class="uf-t4 mg3-row" role="status">
      Your guide is ready. <button type="button" class="uf-link" @click="openMyGuides">Read it in My guides →</button>
    </p>
    <template v-else-if="step === 'confirm'">
      <span class="uf-t4">{{ confirmLine }}</span>
      <span class="mg3-row">
        <button type="button" class="uf-link" @click="make">Make it</button>
        <button type="button" class="uf-link uf-t4" @click="step = 'idle'">Not now</button>
      </span>
    </template>
    <template v-else>
      <span v-if="step === 'failed'" class="uf-t4 mg3-err" role="alert">{{ message }}</span>
      <span v-if="guidesUsedUp(usage)" class="uf-t4">You've used this month's {{ usage?.limit }} guides.</span>
      <span v-else class="mg3-row">
        <button type="button" class="uf-link" @click="step = 'confirm'">Make a guide on this</button>
        <span v-if="leftLine" class="uf-t4">{{ leftLine }}</span>
      </span>
    </template>
  </div>
</template>

<style scoped>
.mg3 { display: flex; flex-direction: column; gap: 6px; }
.mg3-row { display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; margin: 0; }
.mg3-err { color: var(--uf-red); }
</style>
