<script setup lang="ts">
/**
 * CS2 first run: one button that reads the player's recent matches from Steam (no recording needed),
 * and one line saying what happened or what to do (close CS2, open Steam). Main also runs this on
 * its own at start; this shows its progress and lets the player retry now.
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import UfButton from '../UfButton.vue'

const emit = defineEmits<{ imported: [count: number] }>()
const running = ref(false)
const message = ref<string | null>(null)
let off: (() => void) | undefined

onMounted(() => {
  off = window.api?.app?.onCs2ImportStatus?.((s) => {
    running.value = s.running
    message.value = s.message
    if (!s.running && s.imported > 0) emit('imported', s.imported)
  })
})
onBeforeUnmount(() => off?.())

async function importNow() {
  if (running.value) return
  running.value = true
  message.value = 'Reading your last matches from Steam…'
  const res = await window.api?.app?.importCs2Recent?.().catch(() => null)
  running.value = false
  message.value = res?.message ?? 'Steam did not answer. Try again in a few minutes.'
  if (res && res.imported > 0) emit('imported', res.imported)
}
</script>

<template>
  <div class="cs2i">
    <UfButton variant="secondary" :disabled="running" @click="importNow">
      {{ running ? 'Reading your matches…' : 'Read my last matches from Steam' }}
    </UfButton>
    <p v-if="message" class="uf-t4" role="status">{{ message }}</p>
  </div>
</template>

<style scoped>
.cs2i { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; margin-top: 6px; }
.cs2i p { margin: 0; }
</style>
