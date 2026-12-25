<script setup lang="ts">
/**
 * In-app upgrade sheet. Opened by Upgrade buttons that used to open the pricing page (lib/upgrade.ts),
 * only while the API has it switched on. Top: the player's own numbers. Then Plus and Pro side by side
 * with the real prices; each button opens Stripe checkout in the browser. "See all plans" still opens
 * the pricing page. Mounted once by App.vue, which keeps the API answer fresh in the background.
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import UfDialog from '../UfDialog.vue'
import UfButton from '../UfButton.vue'
import { formatPlanPrice, personalLines, planLines, type SheetTier } from '../../../lib/upgrade-sheet'
import { closeUpgradeSheet, refreshUpgradeContext, upgradeSheet } from '../../../lib/upgrade-sheet-store'
import { useRoute } from 'vue-router'
import { rememberCheckoutSpot } from '../../../lib/checkout-resume'

const route = useRoute()

const busy = ref<SheetTier | 'all' | null>(null)
const error = ref('')

const ctx = computed(() => upgradeSheet.ctx)
const lines = computed(() => (ctx.value ? personalLines(ctx.value) : []))
const plans = computed(() => ctx.value?.plans ?? [])
const discount = computed(() => ctx.value?.me?.creatorDiscount ?? null)

watch(() => upgradeSheet.open, (open) => { if (open) { busy.value = null; error.value = '' } })

// Became paid or signed out while open: nothing left to sell here.
watch(ctx, (c) => { if (upgradeSheet.open && (!c?.enabled || c.paid)) closeUpgradeSheet() })

async function choose(tier: SheetTier): Promise<void> {
  if (busy.value) return
  busy.value = tier
  error.value = ''
  try {
    const res = await window.api.app.startCheckout({ kind: 'plan', tier }, upgradeSheet.source, 'sheet')
    // Paid in the browser → the app comes back to this exact screen (App.vue, checkout-resume.ts).
    if (res?.ok && res.opened === 'stripe') rememberCheckoutSpot(route.fullPath, upgradeSheet.source)
    // Plus → Pro in place: the app asked and answered in its own dialog either way.
    if (res?.ok || res?.opened === 'step_up') { closeUpgradeSheet(); return }
    error.value = 'Checkout did not open. Try again, or see all plans.'
  } catch {
    error.value = 'Checkout did not open. Try again, or see all plans.'
  } finally {
    busy.value = null
  }
}

async function allPlans(): Promise<void> {
  if (busy.value) return
  busy.value = 'all'
  try {
    await window.api.app.startCheckout({ kind: 'browse' }, upgradeSheet.source, 'sheet')
  } catch {
    window.open('https://upforge.gg/pricing', '_blank')
  } finally {
    busy.value = null
    closeUpgradeSheet()
  }
}

let offs: Array<() => void> = []
function onFocus(): void { void refreshUpgradeContext() }

onMounted(() => {
  upgradeSheet.hosted = true
  void refreshUpgradeContext(true)
  window.addEventListener('focus', onFocus)
  const on = window.api?.on
  if (on) {
    offs = [
      on('session:user-changed', () => { upgradeSheet.ctx = null; void refreshUpgradeContext(true) }),
      on('auth:session-expired', () => { upgradeSheet.ctx = null }),
      on('account:billing-refreshed', () => { void refreshUpgradeContext(true) }),
    ]
  }
})
onUnmounted(() => {
  upgradeSheet.hosted = false
  closeUpgradeSheet()
  window.removeEventListener('focus', onFocus)
  offs.forEach(off => off())
  offs = []
})
</script>

<template>
  <UfDialog :open="upgradeSheet.open && !!ctx?.enabled && !ctx?.paid" title="Get more coaching" :width="660" @close="closeUpgradeSheet">
    <div class="uf-us-you" data-test="upgrade-sheet-you">
      <p v-for="(line, i) in lines" :key="i" :class="i === 0 ? 'uf-t3' : 'uf-t2'" style="margin: 0">{{ line }}</p>
      <p v-if="discount" class="uf-t4" style="margin: 0">Your creator code: {{ discount }}, applied at checkout.</p>
    </div>

    <div class="uf-hair" />

    <div class="uf-us-plans">
      <template v-for="(plan, i) in plans" :key="plan.tier">
        <div v-if="i > 0" class="uf-hair-v" />
        <section class="uf-us-plan" :data-test="`upgrade-plan-${plan.tier}`" :aria-label="plan.name">
          <span class="uf-label">{{ plan.name }}</span>
          <p style="margin: 0"><span class="uf-d3">{{ formatPlanPrice(plan.amountCents, plan.currency) }}</span> <span class="uf-t4">a month</span></p>
          <ul class="uf-us-lines">
            <li v-for="line in planLines(plan)" :key="line" class="uf-t2">{{ line }}</li>
          </ul>
          <UfButton
            :variant="plan.tier === 'plus' ? 'primary' : 'secondary'"
            :disabled="!plan.checkoutAvailable || busy !== null"
            @click="choose(plan.tier)"
          >{{ busy === plan.tier ? 'Opening checkout…' : `Get ${plan.name}` }}</UfButton>
          <p v-if="!plan.checkoutAvailable" class="uf-t4" style="margin: 0">Not available to buy right now.</p>
        </section>
      </template>
    </div>

    <p v-if="error" class="uf-t4" role="alert" style="margin: 0">{{ error }}</p>

    <template #actions>
      <span class="uf-t4" style="margin-right: auto">Checkout opens in your browser.</span>
      <UfButton variant="link" :disabled="busy !== null" data-test="upgrade-all-plans" @click="allPlans">See all plans</UfButton>
    </template>
  </UfDialog>
</template>

<style scoped>
.uf-us-you { display: flex; flex-direction: column; gap: 6px; }
.uf-us-plans { display: flex; gap: 24px; }
.uf-us-plan { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 10px; }
.uf-us-lines { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; flex: 1; }
</style>
