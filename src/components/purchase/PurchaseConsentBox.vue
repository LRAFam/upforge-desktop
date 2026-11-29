<script setup lang="ts">
import { computed, ref } from 'vue'
import { PURCHASE_TERMS, REFUND_TERMS_URL, consentLabel, type DesktopPurchaseProduct } from '../../lib/purchase-consent'

/** What you get + one required, unticked no-refund box before a one-time buy button. */
const props = defineProps<{ product: DesktopPurchaseProduct; modelValue: boolean; nudge?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()
const terms = computed(() => PURCHASE_TERMS[props.product])
const label = computed(() => consentLabel(terms.value))
const helpId = `pc-help-${Math.random().toString(36).slice(2, 9)}`
const box = ref<HTMLInputElement | null>(null)
function openTerms() { void window.api?.app?.openUrl?.(REFUND_TERMS_URL) }
defineExpose({ focus: () => { box.value?.scrollIntoView({ block: 'center' }); box.value?.focus({ preventScroll: true }) } })
</script>

<template>
  <div class="pc">
    <p class="pc-h">What you get</p>
    <ul class="pc-list"><li v-for="item in terms.included" :key="item">{{ item }}</li></ul>
    <label class="pc-check">
      <input ref="box" type="checkbox" required :checked="modelValue" :aria-describedby="helpId" @change="emit('update:modelValue', ($event.target as HTMLInputElement).checked)" />
      <span>{{ label }}</span>
    </label>
    <p :id="helpId" class="pc-help">{{ terms.exceptions }} <button type="button" class="pc-link" @click="openTerms">Refunds and your right to cancel</button></p>
    <p v-if="nudge && !modelValue" class="pc-nudge" role="alert">Tick the box to continue.</p>
  </div>
</template>

<style scoped>
.pc { display: grid; gap: 6px; font-size: 12px; line-height: 1.45; text-align: left; }
.pc p { margin: 0; }
.pc-h { font-weight: 600; }
.pc-list { margin: 0; padding-left: 18px; list-style: disc; opacity: 0.85; }
.pc-check { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; }
.pc-check input { flex: none; width: 16px; height: 16px; margin-top: 2px; accent-color: currentColor; }
.pc-check input:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.pc-help { opacity: 0.7; }
.pc-link { padding: 0; min-height: 0; border: 0; background: none; color: inherit; font: inherit; text-decoration: underline; cursor: pointer; }
.pc-nudge { font-weight: 600; }
</style>
