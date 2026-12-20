<script setup lang="ts">
/**
 * Y27 #1548: rank-up review ask. A quiet banner, checked once a short while after the app opens.
 * The API decides who sees it (GET /api/reviews/check-eligibility, server switch `desktop_ask`,
 * off by default). "Leave a review" opens the website's review form signed in. Never blocks.
 */
import { onMounted, onUnmounted, ref } from 'vue'
import {
  REVIEW_ASK_START_DELAY_MS, REVIEW_FORM_PATH, afterAnswered, afterShown, parseReviewAskMemory, reviewAskCopy,
  reviewAskDecision, reviewAskStorageKey, type ReviewAskMemory,
} from '../../../lib/review-ask'

const visible = ref(false)
const title = ref('')
const body = ref('')
let storageKey: string | null = null
let memory: ReviewAskMemory | null = null
let timer: ReturnType<typeof setTimeout> | null = null

function readMemory(key: string): ReviewAskMemory | null {
  try { return parseReviewAskMemory(localStorage.getItem(key)) } catch { return null }
}
function remember(next: ReviewAskMemory): void {
  memory = next
  if (!storageKey) return
  try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* ignore */ }
}

async function check(): Promise<void> {
  try {
    const res = await window.api.reviewAsk?.check()
    if (!res?.ok || res.userId == null || !res.data) return
    storageKey = reviewAskStorageKey(res.userId)
    memory = readMemory(storageKey)
    const decision = reviewAskDecision(res.data, memory, Date.now())
    if (decision === 'hide' || !res.data.rank_up) return
    const copy = reviewAskCopy(res.data.rank_up, res.data.reward)
    title.value = copy.title
    body.value = copy.body
    visible.value = true
    remember(afterShown(memory, Date.now()))
    window.api.reviewAsk.shown({
      tiers: res.data.rank_up.tiers,
      reward_days: res.data.reward?.days,
      again: decision === 'show_again',
    }).catch(() => {})
  } catch { /* stays hidden */ }
}

function review(): void {
  visible.value = false
  remember(afterAnswered(memory))
  window.api.app.openWebShell(REVIEW_FORM_PATH).catch(() => {})
}
/** Already remembered as snoozed when shown: it may come back once, 3 days later. */
function notNow(): void {
  visible.value = false
}
function stop(): void {
  visible.value = false
  remember(afterAnswered(memory))
}

onMounted(() => { timer = setTimeout(() => { void check() }, REVIEW_ASK_START_DELAY_MS) })
onUnmounted(() => { if (timer) clearTimeout(timer) })
</script>

<template>
  <div v-if="visible" class="uf-banner" role="status" data-test="review-ask">
    <span class="uf-banner-dot is-gold" aria-hidden="true" />
    <p class="uf-banner-text" style="margin: 0"><span class="uf-banner-main" :title="`${title} ${body}`">{{ title }} {{ body }}</span></p>
    <div class="uf-banner-actions">
      <button type="button" class="uf-banner-link" @click="review">Leave a review</button>
      <button type="button" class="uf-banner-link" @click="notNow">Not now</button>
      <button type="button" class="uf-banner-link" @click="stop">Don't ask again</button>
    </div>
  </div>
</template>
