<template>
  <div v-if="uiV3" class="ui-v3 uf-toast uf-rise" role="status" aria-live="polite">
    <div class="uf-toast-body">
      <span class="uf-toast-icon" aria-hidden="true" v-html="achievement.icon" />
      <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px">
        <span class="uf-label" style="display: inline-flex; gap: 6px; align-items: center">
          <UfIcon v-if="genuine" name="star" :size="12" style="color: var(--uf-gold)" />Achievement unlocked
        </span>
        <span class="uf-t3">{{ achievement.name }}</span>
        <span class="uf-t4">{{ achievement.description }}</span>
      </div>
      <button type="button" class="uf-banner-x" aria-label="Dismiss" @click="dismiss"><UfIcon name="close" :size="14" /></button>
    </div>
    <div class="uf-toast-timer" aria-hidden="true"><span /></div>
  </div>
<template v-else>
  <div class="fixed bottom-6 left-1/2 -translate-x-1/2 z-[300] w-72">
    <div class="rounded-2xl border border-[#ff4655]/30 bg-[#0d1520] shadow-[0_16px_60px_rgba(0,0,0,0.9)] overflow-hidden">
      <!-- Top accent bar -->
      <div class="h-px bg-gradient-to-r from-transparent via-[#ff4655]/60 to-transparent" />

      <div class="px-4 py-3.5">
        <!-- Row 1: label -->
        <div class="flex items-center justify-between mb-2.5">
          <span class="text-[12px] font-black uppercase tracking-[0.18em] text-[#ff4655]">Achievement Unlocked</span>
          <button
            class="text-gray-600 hover:text-gray-400 transition-colors leading-none"
            @click="dismiss"
          >
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <!-- Row 2: icon + name + description -->
        <div class="flex items-center gap-3">
          <span class="flex-shrink-0 flex items-center justify-center text-[#ff4655]" v-html="achievement.icon" />
          <div class="min-w-0">
            <div class="text-sm font-black text-white leading-tight">{{ achievement.name }}</div>
            <div class="text-xs text-gray-400 leading-snug mt-0.5">{{ achievement.description }}</div>
          </div>
        </div>
      </div>

      <!-- Progress bar -->
      <div class="h-px bg-white/[0.05]" />
      <div class="h-0.5 bg-[#0d1520] overflow-hidden">
        <div class="h-full bg-[#ff4655]/70 achievement-progress-bar" />
      </div>
    </div>
  </div>
</template>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { ACHIEVEMENTS, type AchievementDef } from '../composables/useAchievements'
import UfIcon from './v3/UfIcon.vue'
import { uiV3 } from '../lib/ui-v3'
import { isGenuineAchievement } from '../lib/shell-v3'

const props = defineProps<{
  achievement: AchievementDef
  onDismiss: () => void
}>()

const emit = defineEmits<{ dismiss: [] }>()
const genuine = computed(() => isGenuineAchievement(props.achievement?.id, ACHIEVEMENTS))

let timer: ReturnType<typeof setTimeout> | null = null

function dismiss() {
  if (timer) clearTimeout(timer)
  props.onDismiss()
  emit('dismiss')
}

onMounted(() => {
  timer = setTimeout(dismiss, 4000)
})
</script>

<style scoped>
.achievement-progress-bar {
  width: 100%;
  animation: achievement-shrink 4s linear forwards;
}

@keyframes achievement-shrink {
  from { width: 100%; }
  to   { width: 0%; }
}
</style>
