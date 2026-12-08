/**
 * Loads what the "your patch" What's new screens need: the active focus (shared useActiveFocus state, so
 * the numbers match Coach) and the focus moments behind it. `settled` turns true once loaded, or after
 * PERSONAL_WAIT_MS so a slow network shows the fallback copy instead of an empty screen.
 */
import { onMounted, onBeforeUnmount, ref, shallowRef, watch, type Ref, type ShallowRef } from 'vue'
import { useActiveFocus } from './useActiveFocus'
import { loadPersonalInputs, type PersonalInputs } from '../lib/whats-new'
import { formatMapLabel } from '../lib/valorant'

export const PERSONAL_WAIT_MS = 3000

export interface WhatsNewPersonalState {
  inputs: ShallowRef<PersonalInputs | null>
  settled: Ref<boolean>
  /** "ascent" → "Ascent". */
  mapLabel: (m: string) => string
}

export function useWhatsNewPersonal(enabled: boolean): WhatsNewPersonalState {
  const inputs = shallowRef<PersonalInputs | null>(null)
  const settled = ref(!enabled)
  const mapLabel = (m: string) => formatMapLabel(m)
  if (!enabled) return { inputs, settled, mapLabel }

  const af = useActiveFocus()
  const idle = () => new Promise<void>((resolve) => {
    if (!af.loading.value) return resolve()
    const stop = watch(af.loading, (busy) => { if (!busy) { stop(); resolve() } })
  })
  let timer: ReturnType<typeof setTimeout> | null = null
  onMounted(async () => {
    timer = setTimeout(() => { settled.value = true }, PERSONAL_WAIT_MS)
    inputs.value = await loadPersonalInputs({
      focus: async () => {
        await af.load()
        await idle()
        return { hasData: af.hasData.value, focus: af.result.value.focus, samples: af.samples.value, reports: af.reports.value }
      },
      moments: metric => window.api?.insights?.focusMoments?.(metric) ?? Promise.resolve(null),
    })
    settled.value = true
  })
  onBeforeUnmount(() => { if (timer) clearTimeout(timer) })
  return { inputs, settled, mapLabel }
}
