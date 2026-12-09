/**
 * The one active focus, shared by Coach, Practice, Warm-up and Plan (UXR1206-D1). Every screen reads
 * the same state, so they can never disagree about what to work on.
 *
 * Data: GET /api/focus (last 10 ranked matches' focus metrics + the server's one active focus) and the
 * match-report list (score and K/D/A for round counts). The server's focus wins when it sends one, so
 * web, notifications and the report name the same habit; "Change focus" saves the pick there. The choice
 * is also remembered per signed-in user (stale cache) for offline starts and older APIs. Valorant only:
 * the other games keep their own focus lists.
 */
import { computed, ref, type Ref } from 'vue'
import type { FocusResponse, FocusUpdate } from '../lib/focus'
import { currentCacheScope, readCache, writeCache } from '../lib/stale-cache'
import {
  chooseFocus, focusSamples, sanitizeStoredFocus, selectActiveFocus,
  type FocusDone, type FocusSample, type HistoryRow, type ReportRowLike, type SelectResult, type ServerFocusLike, type StoredFocus,
} from '../lib/active-focus'

export interface ActiveFocusApi {
  getFocus?: () => Promise<FocusResponse | null>
  listMatchReports?: (limit?: number) => Promise<{ ok: true; reports: unknown[] } | { ok: false; error: string }>
  onFocusUpdated?: (cb: (payload: FocusUpdate) => void) => () => void
  /** POST /api/focuses: the player's pick, saved on the server (replaces the current one). */
  addFocus?: (game: string, metric: string, target?: number | null) => Promise<{ ok: boolean; error?: string }>
}

/** A report row as the list sends it: what the loop shows about the last match. */
export interface FocusReportRow extends ReportRowLike {
  played_at?: string | null
  map?: string | null
  won?: boolean | null
}

const STORED_KEY = 'focus:active:valorant'
const DATA_KEY = 'focus:active-data:valorant'

interface Loaded {
  history: HistoryRow[]
  server: ServerFocusLike[]
  reports: FocusReportRow[]
  latest: FocusUpdate | null
  /** The server's one active focus (newer API); undefined on an older API. */
  active?: ServerFocusLike | null
  lastCompleted?: ServerFocusLike | null
}

export interface ActiveFocusState {
  result: Ref<SelectResult>
  /** Newest report row (map, score, result) — the "Last match" column. */
  lastReport: Ref<FocusReportRow | null>
  /** The last synced match's focus update (round facts, report link), as the Home focus card emitted it. */
  latest: Ref<FocusUpdate | null>
  samples: Ref<FocusSample[]>
  /** Something has been read (cache or network). */
  ready: Ref<boolean>
  /** Focus data is held (from the cache or a successful load); false when nothing could be read. */
  hasData: Ref<boolean>
  /** The match-report rows the samples were joined with (map, score, result). */
  reports: Ref<FocusReportRow[]>
  loading: Ref<boolean>
  /** A habit that just finished, until the player dismisses it. */
  done: Ref<FocusDone | null>
  load: () => Promise<void>
  /** Change focus. False when it could not be saved (no data for it, or the coach set the focus). */
  choose: (metric: string) => Promise<boolean>
  dismissDone: () => void
}

export function createActiveFocusState(api: ActiveFocusApi | undefined, now: () => number = Date.now): ActiveFocusState {
  const cached = readCache<Loaded>(DATA_KEY)?.value ?? null
  const data = ref<Loaded | null>(cached)
  const stored = ref<StoredFocus | null>(sanitizeStoredFocus(readCache<unknown>(STORED_KEY)?.value))
  const loading = ref(false)
  const ready = ref(!!cached || !api?.getFocus)
  const done = ref<FocusDone | null>(null)

  const samples = computed(() => focusSamples(data.value?.history, data.value?.reports))
  const result = computed(() => selectActiveFocus({
    samples: samples.value, stored: stored.value, serverFocuses: data.value?.server,
    serverActive: data.value?.active, serverLastCompleted: data.value?.lastCompleted ?? null, now: now(),
  }))

  /** Remember what the selector settled on (a first pick, a finished habit, an adopted player pick). */
  function persist(): void {
    const r = result.value
    if (r.justDone && (!done.value || done.value.habit.metric !== r.justDone.habit.metric)) done.value = r.justDone
    if (JSON.stringify(r.stored) !== JSON.stringify(stored.value)) {
      stored.value = r.stored
      writeCache(STORED_KEY, r.stored)
    }
  }

  async function load(): Promise<void> {
    if (!api?.getFocus || loading.value) return
    loading.value = true
    try {
      const [focusRes, reportsRes] = await Promise.all([
        api.getFocus().catch(() => null),
        api.listMatchReports?.(10).catch(() => null) ?? Promise.resolve(null),
      ])
      // null = offline / server error: keep what we had.
      if (focusRes?.success) {
        const res = focusRes as FocusResponse & { focuses?: ServerFocusLike[]; active?: ServerFocusLike | null }
        const server = res.focuses
        const next: Loaded = {
          history: Array.isArray(focusRes.history) ? focusRes.history : [],
          server: Array.isArray(server) ? server : focusRes.focus ? [focusRes.focus] : [],
          reports: reportsRes && reportsRes.ok ? reportsRes.reports as FocusReportRow[] : data.value?.reports ?? [],
          latest: focusRes.latest ?? null,
          active: 'active' in res ? res.active ?? null : undefined,
          lastCompleted: (focusRes.last_completed ?? null) as ServerFocusLike | null,
        }
        data.value = next
        writeCache(DATA_KEY, next)
        persist()
      }
    } finally {
      loading.value = false
      ready.value = true
    }
  }

  async function choose(metric: string): Promise<boolean> {
    const focus = result.value.focus
    if (focus?.locked) return false
    // Newer API: the server holds the one focus, so the pick is saved there and every app follows it.
    if (data.value?.active !== undefined && api?.addFocus) {
      const res = await api.addFocus('valorant', metric).catch(() => null)
      if (!res?.ok && res?.error !== 'already_active') return false
      await load()
      return true
    }
    const next = chooseFocus(metric, samples.value, stored.value, now(), data.value?.server)
    if (!next) return false
    stored.value = next
    writeCache(STORED_KEY, next)
    return true
  }

  if (cached) persist()

  return {
    result,
    lastReport: computed(() => {
      const id = samples.value[samples.value.length - 1]?.matchId
      return (data.value?.reports ?? []).find(r => r.match_id === id) ?? null
    }),
    latest: computed(() => data.value?.latest ?? null),
    samples,
    ready,
    hasData: computed(() => data.value != null),
    reports: computed(() => data.value?.reports ?? []),
    loading,
    done,
    load,
    choose,
    dismissDone: () => { done.value = null },
  }
}

// One state for the whole app, so Coach, Practice and Plan agree.
let shared: ActiveFocusState | null = null
let sharedScope = ''
let listeners = 0
let stop: (() => void) | null = null

export function useActiveFocus(api: ActiveFocusApi | undefined = typeof window === 'undefined' ? undefined : window.api?.app as ActiveFocusApi | undefined): ActiveFocusState & { start: () => void; release: () => void } {
  // A different signed-in user gets a fresh state (their own remembered focus).
  if (!shared || sharedScope !== currentCacheScope()) {
    shared = createActiveFocusState(api)
    sharedScope = currentCacheScope()
  }
  const state = shared
  return {
    ...state,
    /** Call on mount: loads once per screen and follows match syncs while any screen shows it. */
    start() {
      listeners++
      void state.load()
      if (!stop) stop = api?.onFocusUpdated?.(() => { void state.load() }) ?? null
    },
    release() {
      listeners = Math.max(0, listeners - 1)
      if (!listeners) { stop?.(); stop = null }
    },
  }
}

/** Tests only: forget the shared state. */
export function resetActiveFocusForTests(): void {
  shared = null
  listeners = 0
  stop?.()
  stop = null
}
