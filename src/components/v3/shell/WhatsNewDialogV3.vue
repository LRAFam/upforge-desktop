<script setup lang="ts">
/**
 * "What's new" panel after an app update (and from Help). Plain list of short bullets per version,
 * newest first. Dismiss = seen. Notes come from release-notes.json via lib/whats-new.
 */
import { computed } from 'vue'
import UfDialog from '../UfDialog.vue'
import UfButton from '../UfButton.vue'
import type { ReleaseNote } from '../../../lib/whats-new'

const props = defineProps<{ open: boolean; entries: ReleaseNote[] }>()
const emit = defineEmits<{ close: [] }>()

const title = computed(() => props.entries.length === 1 ? `What's new in ${props.entries[0].version}` : "What's new")
</script>

<template>
  <UfDialog :open="open" :title="title" :width="540" @close="emit('close')">
    <section v-for="e in entries" :key="e.version" class="wn3-version" :aria-label="`Version ${e.version}`">
      <p v-if="entries.length > 1" class="uf-t3 wn3-v">Version <span class="uf-num">{{ e.version }}</span></p>
      <ul class="wn3-list">
        <li v-for="(n, i) in e.notes" :key="i" class="uf-t2">{{ n }}</li>
      </ul>
    </section>
    <template #actions>
      <UfButton variant="primary" @click="emit('close')">Got it</UfButton>
    </template>
  </UfDialog>
</template>

<style scoped>
.wn3-version { display: flex; flex-direction: column; gap: 8px; }
.wn3-version + .wn3-version { padding-top: 14px; border-top: 1px solid var(--uf-line); }
.wn3-v { margin: 0; }
.wn3-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 8px; list-style: disc; }
.wn3-list li::marker { color: var(--uf-faint); }
</style>
