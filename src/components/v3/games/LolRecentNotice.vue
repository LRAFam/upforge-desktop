<script setup lang="ts">
/**
 * League recent games: Riot couldn't be reached (say so, never "no games"), or only some games loaded.
 * Or the League account isn't confirmed yet: one next step (confirm it on upforge.gg), not an error.
 * `hasMatches`: games are on screen (earlier load, or games read on this PC).
 */
import { computed } from 'vue'
import {
  LOL_OWNERSHIP_WEB_PATH, LOL_RECENT_ERROR_TITLE, LOL_RECENT_PARTIAL_TEXT, LOL_UNVERIFIED_TEXT, LOL_UNVERIFIED_TITLE,
  lolRecentErrorText, type LolRecentResult,
} from '../../../lib/lol-recent'
import { openWebFeature } from '../../../lib/web-explore-links'

const props = defineProps<{ state: Pick<LolRecentResult, 'error' | 'errorReason' | 'partial' | 'unverified'> | null; hasMatches: boolean; busy?: boolean }>()
const emit = defineEmits<{ retry: [] }>()
const failed = computed(() => !!props.state?.error)
const unverified = computed(() => !failed.value && props.state?.unverified === true)
/** The web Profile → League card, where the profile-icon check runs. */
function openConfirm() { void openWebFeature(LOL_OWNERSHIP_WEB_PATH) }
const title = computed(() => (props.state?.error === 'request_failed'
  ? 'Couldn’t load your League games'
  : props.state?.errorReason === 'pending_approval' ? 'Live League sync isn’t on yet' : LOL_RECENT_ERROR_TITLE))
</script>

<template>
  <div v-if="failed && !hasMatches" class="lrn" role="alert">
    <span class="uf-t3">{{ title }}</span>
    <p class="uf-t2">{{ lolRecentErrorText(state!) }}</p>
    <button type="button" class="uf-link" :disabled="busy" @click="emit('retry')">Try again →</button>
  </div>
  <p v-else-if="failed" class="uf-t4 lrn-line" role="status">
    {{ title }}. Showing your games from earlier. <button type="button" class="uf-link" :disabled="busy" @click="emit('retry')">Try again →</button>
  </p>
  <div v-else-if="unverified && !hasMatches" class="lrn" role="status">
    <span class="uf-t3">{{ LOL_UNVERIFIED_TITLE }}</span>
    <p class="uf-t2">{{ LOL_UNVERIFIED_TEXT }}</p>
    <button type="button" class="uf-link" @click="openConfirm">Confirm on upforge.gg →</button>
  </div>
  <p v-else-if="unverified" class="uf-t4 lrn-line" role="status">
    Showing games recorded on this PC. {{ LOL_UNVERIFIED_TITLE }} on upforge.gg to load your Riot match history.
    <button type="button" class="uf-link" @click="openConfirm">Confirm on upforge.gg →</button>
  </p>
  <p v-else-if="state?.partial" class="uf-t4 lrn-line">{{ LOL_RECENT_PARTIAL_TEXT }}</p>
</template>

<style scoped>
.lrn { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
.lrn p, .lrn-line { margin: 0; }
</style>
