<script setup lang="ts">
/**
 * "What the other team kept doing" for one Valorant match: up to three spots an enemy agent peeked first
 * round after round, and whether you held them. From the match replay (GET /insights/enemy-habits).
 * Renders nothing when there are no lines or the request fails. Enemies are named by agent only.
 */
import { ref, watch } from 'vue'
import type { EnemyPeekLine } from '../../../../electron/main/ipc/enemy-peeks-ipc'
import { getAgentImage } from '../../../lib/valorant'

const props = defineProps<{ matchId: string | null }>()
const lines = ref<EnemyPeekLine[]>([])

let seq = 0
async function load() {
  lines.value = []
  const id = props.matchId
  const fetcher = window.api?.insights?.enemyHabits
  if (!id || !fetcher) return
  const mine = ++seq
  const res = await fetcher(id).catch(() => null)
  if (mine !== seq || !res?.ok || !res.peeks) return
  lines.value = res.peeks.lines
}
watch(() => props.matchId, load, { immediate: true })

const icon = (agent: string | null) => getAgentImage(agent) || null
</script>

<template>
  <section v-if="lines.length" class="ep3 uf-reveal" aria-label="What the other team kept doing this match">
    <span class="uf-label">What the other team kept doing · this match</span>
    <ul class="ep3-lines">
      <li v-for="l in lines" :key="l.text" class="ep3-line">
        <img v-if="icon(l.agent)" :src="icon(l.agent)!" :alt="l.agent ?? ''" class="ep3-icon" width="32" height="32" loading="lazy" />
        <span v-else class="ep3-icon ep3-icon--blank" aria-hidden="true" />
        <span class="uf-t3">{{ l.text }}</span>
      </li>
    </ul>
    <p class="uf-t4">From the match replay. Only spots an enemy went to first in at least 4 rounds of one side.</p>
  </section>
</template>

<style scoped>
.ep3 { display: flex; flex-direction: column; gap: 10px; padding: 16px 0; border-top: 1px solid var(--uf-line); }
.ep3-lines { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.ep3-line { display: grid; grid-template-columns: 32px minmax(0, 1fr); gap: 14px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--uf-line); }
.ep3-icon { width: 32px; height: 32px; object-fit: cover; }
.ep3-icon--blank { background: var(--uf-line); }
</style>
