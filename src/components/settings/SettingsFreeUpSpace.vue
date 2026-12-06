<script setup lang="ts">
/**
 * "Free up space": the biggest recordings on this PC that have no AI coaching yet. The player
 * chooses what happens to each one; nothing here deletes without a confirmation.
 */
import { onMounted, onUnmounted, ref } from 'vue'
import type { FreeUpCandidate } from '../../env.d.ts'
import SettingsSection from './SettingsSection.vue'
import { freeUpDeleteConfirm, freeUpRowLabel } from '../../lib/free-up-space'

const props = defineProps<{ highlightId?: string | null; formatBytes: (n: number) => string }>()

const items = ref<FreeUpCandidate[]>([])
const loaded = ref(false)
const busy = ref<Set<string>>(new Set())
const message = ref<{ text: string; error: boolean } | null>(null)

async function load(): Promise<void> {
  try { items.value = await window.api.storage.freeUpCandidates() } catch { items.value = [] }
  loaded.value = true
}

function setBusy(id: string, on: boolean): void {
  const next = new Set(busy.value)
  if (on) next.add(id)
  else next.delete(id)
  busy.value = next
}

async function save(item: FreeUpCandidate): Promise<void> {
  setBusy(item.id, true)
  message.value = { text: 'Saving to cloud. The match stays in Matches.', error: false }
  try {
    const res = await window.api.recordings.saveToCloud(item.id)
    message.value = res.ok ? { text: 'Saved to cloud.', error: false } : { text: res.error, error: true }
  } catch {
    message.value = { text: 'Could not save to cloud. Check your connection and try again.', error: true }
  } finally {
    setBusy(item.id, false)
    void load()
  }
}

async function remove(item: FreeUpCandidate): Promise<void> {
  if (!window.confirm(freeUpDeleteConfirm(item, props.formatBytes))) return
  setBusy(item.id, true)
  try {
    const res = await window.api.recordings.dismiss(item.id, item.inCloud ? { mode: 'localOnly' } : { deleteLocal: true, mode: 'remove' }) as { ok: boolean; freedBytes?: number; error?: string }
    message.value = res.ok
      ? { text: `Freed ${props.formatBytes(res.freedBytes ?? item.bytes)}.`, error: false }
      : { text: res.error ?? 'Could not delete the recording.', error: true }
  } catch {
    message.value = { text: 'Could not delete the recording.', error: true }
  } finally {
    setBusy(item.id, false)
    void load()
  }
}

let off: (() => void) | null = null
onMounted(() => {
  void load()
  const o = window.api.on?.('recordings:updated', () => { void load() })
  off = typeof o === 'function' ? o : null
})
onUnmounted(() => off?.())
</script>

<template>
  <SettingsSection id="free-up" title="Free up space" hint="Biggest recordings on this PC without AI coaching yet. You choose what happens to each one." :highlight-id="highlightId">
    <p v-if="loaded && items.length === 0" class="uf-t4">Nothing to free up: every recording on this PC has coaching, or is busy uploading.</p>
    <div v-else class="uf-set-sec-body is-rows uf-rows-top">
      <div v-for="item in items" :key="item.id" class="uf-set-row">
        <div class="uf-set-row-text">
          <span class="uf-t3">{{ freeUpRowLabel(item) }}</span>
          <span class="uf-t4 uf-num">{{ formatBytes(item.bytes) }}{{ item.inCloud ? ' · also in the cloud' : ' · only on this PC' }}</span>
        </div>
        <span class="uf-set-actions">
          <button v-if="!item.inCloud" type="button" class="uf-link" :disabled="busy.has(item.id)" @click="save(item)">{{ busy.has(item.id) ? 'Saving…' : 'Save to cloud' }}</button>
          <button type="button" class="uf-link" :disabled="busy.has(item.id)" @click="remove(item)">Delete from this PC</button>
        </span>
      </div>
    </div>
    <p v-if="message" class="uf-note" :class="message.error ? 'is-bad' : 'is-ok'" role="status">{{ message.text }}</p>
  </SettingsSection>
</template>
