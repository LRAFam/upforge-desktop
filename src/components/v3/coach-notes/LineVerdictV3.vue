<script setup lang="ts">
/**
 * One tap per coaching line: "Helpful" or "Wrong fact" (tap again to undo). After "Wrong fact" the
 * player can add an optional note. Quiet text buttons, shown only when the report sends the switch on.
 */
import { ref } from 'vue'
import { NOTE_MAX, nextVerdict, type LineVerdict } from '../../../lib/report-line-feedback'

const props = defineProps<{ matchId: string; line: string; verdict?: LineVerdict | null }>()
const emit = defineEmits<{ (e: 'update', verdicts: Record<string, LineVerdict>): void }>()

const busy = ref(false)
const noteOpen = ref(false)
const noteSent = ref(false)
const note = ref('')
const live = ref('')

async function send(verdict: LineVerdict | 'none', withNote?: string): Promise<boolean> {
  busy.value = true
  try {
    const res = await window.api?.app?.sendLineFeedback?.(props.matchId, props.line, verdict, withNote).catch(() => null)
    if (!res?.ok) {
      live.value = 'Couldn’t save. Try again.'
      return false
    }
    emit('update', { ...res.verdicts })
    live.value = verdict === 'none' ? 'Removed' : 'Saved'
    return true
  } finally {
    busy.value = false
  }
}

async function tap(tapped: LineVerdict): Promise<void> {
  noteOpen.value = false
  noteSent.value = false
  await send(nextVerdict(props.verdict, tapped))
}

async function sendNote(): Promise<void> {
  const text = note.value.trim()
  if (!text) { noteOpen.value = false; return }
  if (await send('wrong', text)) {
    noteOpen.value = false
    noteSent.value = true
    note.value = ''
  }
}
</script>

<template>
  <span class="lv" data-test="line-verdict">
    <button
      type="button"
      class="lv__btn"
      :class="{ 'lv__btn--on': verdict === 'helpful' }"
      :aria-pressed="verdict === 'helpful'"
      :disabled="busy"
      @click="tap('helpful')"
    >Helpful</button>
    <span class="lv__sep" aria-hidden="true">·</span>
    <button
      type="button"
      class="lv__btn"
      :class="{ 'lv__btn--on lv__btn--wrong': verdict === 'wrong' }"
      :aria-pressed="verdict === 'wrong'"
      :disabled="busy"
      @click="tap('wrong')"
    >Wrong fact</button>
    <template v-if="verdict === 'wrong'">
      <span class="lv__sep" aria-hidden="true">·</span>
      <button v-if="!noteOpen && !noteSent" type="button" class="lv__btn" :disabled="busy" @click="noteOpen = true">What was wrong?</button>
      <span v-else-if="noteSent" class="lv__done">Thanks, we’ll check it</span>
    </template>
    <form v-if="noteOpen" class="lv__note" @submit.prevent="sendNote">
      <input
        v-model="note"
        class="lv__input"
        type="text"
        :maxlength="NOTE_MAX"
        placeholder="Optional: what really happened"
        aria-label="What was wrong with this line (optional)"
      />
      <button type="submit" class="lv__btn" :disabled="busy">Send</button>
    </form>
    <span class="lv__sr" aria-live="polite">{{ live }}</span>
  </span>
</template>

<style scoped>
.lv {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  margin-left: 8px;
  font: 400 12px/1.4 var(--uf-body);
  color: var(--uf-faint);
}
.lv__btn { background: none; border: 0; padding: 4px 0; font: inherit; color: inherit; cursor: pointer; }
.lv__btn:hover, .lv__btn:focus-visible { color: var(--uf-bone); text-decoration: underline; }
.lv__btn--on { color: var(--uf-bone); font-weight: 600; }
.lv__btn--wrong { color: var(--uf-loss); }
.lv__btn:disabled { opacity: 0.5; cursor: default; }
.lv__sep { opacity: 0.6; }
.lv__note { display: flex; gap: 8px; flex-basis: 100%; margin-top: 4px; }
.lv__input {
  flex: 1;
  min-width: 0;
  max-width: 360px;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--uf-line);
  color: var(--uf-bone);
  font: inherit;
  padding: 2px 0;
}
.lv__input:focus { outline: none; border-bottom-color: var(--uf-bone); }
.lv__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
</style>
