import { globalShortcut } from 'electron'
import log from 'electron-log'

export type HotkeyAction = 'save-clip' | 'toggle-overlay' | 'take-screenshot'

const DEFAULT_HOTKEYS: Record<HotkeyAction, string> = {
  'save-clip': 'F9',
  'toggle-overlay': 'F10',
  'take-screenshot': 'F8',
}

const ACTIONS = Object.keys(DEFAULT_HOTKEYS) as HotkeyAction[]

export function isHotkeyAction(value: unknown): value is HotkeyAction {
  return typeof value === 'string' && (ACTIONS as string[]).includes(value)
}

/** Saved bindings from settings, keeping only known actions with a non-empty key. */
export function sanitizeHotkeyBindings(raw: unknown): Partial<Record<HotkeyAction, string>> {
  const out: Partial<Record<HotkeyAction, string>> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [action, key] of Object.entries(raw as Record<string, unknown>)) {
    if (isHotkeyAction(action) && typeof key === 'string' && key.trim()) out[action] = key.trim()
  }
  return out
}

/**
 * Global hotkeys (F8/F9/F10 by default). They are only claimed while a game is running
 * (`arm` / `disarm`), so the keys stay free for other apps the rest of the time.
 */
export class HotkeyManager {
  private registered: Map<HotkeyAction, string> = new Map()
  private callbacks: Map<HotkeyAction, () => void> = new Map()
  /** Keys each action should use (saved binding or default). Retried once another app releases them. */
  private wanted: Map<HotkeyAction, string> = new Map()
  private armed = false

  on(action: HotkeyAction, callback: () => void): void {
    this.callbacks.set(action, callback)
  }

  /** Set the keys to use (saved bindings over defaults) without claiming them. */
  setBindings(overrides: Partial<Record<HotkeyAction, string>> = {}): void {
    for (const action of ACTIONS) this.wanted.set(action, overrides[action] ?? DEFAULT_HOTKEYS[action])
  }

  /** Register all hotkeys using current (or default) bindings. Returns map of action → success. */
  registerAll(overrides: Partial<Record<HotkeyAction, string>> = {}): Record<HotkeyAction, boolean> {
    this.setBindings(overrides)
    this.armed = false
    return this.arm()
  }

  /** Claim the keys (a game started). Returns map of action → success. */
  arm(): Record<HotkeyAction, boolean> {
    if (this.wanted.size === 0) this.setBindings()
    this.armed = true
    const results = {} as Record<HotkeyAction, boolean>
    for (const action of ACTIONS) {
      const key = this.wanted.get(action)!
      results[action] = this.registered.get(action) === key || this._register(action, key)
    }
    const failed = (Object.entries(results) as [HotkeyAction, boolean][]).filter(([, ok]) => !ok).map(([a]) => a)
    if (failed.length > 0) {
      log.error(`[HotkeyManager] Failed to register hotkeys: ${failed.join(', ')} — they may be claimed by another app`)
    } else {
      log.info('[HotkeyManager] All hotkeys registered successfully')
    }
    return results
  }

  /** Release only our keys (no game running). */
  disarm(): void {
    if (!this.armed && this.registered.size === 0) return
    this.armed = false
    for (const key of this.registered.values()) {
      try { globalShortcut.unregister(key) } catch { /* ignore */ }
    }
    this.registered.clear()
    log.info('[HotkeyManager] Hotkeys released (no game running)')
  }

  isArmed(): boolean {
    return this.armed
  }

  /**
   * Whether the action's key works: registered while armed; otherwise whether it could be
   * claimed right now (claimed and released straight away).
   */
  isAvailable(action: HotkeyAction): boolean {
    if (this.armed) return this.registered.has(action)
    const key = this.wanted.get(action) ?? DEFAULT_HOTKEYS[action]
    return this._probe(key)
  }

  /** Returns true if the given action's hotkey is currently registered */
  isRegistered(action: HotkeyAction): boolean {
    return this.registered.has(action)
  }

  /**
   * Try again to claim keys that failed (e.g. another app held F9 and has since closed).
   * Returns the actions that are registered now but were not before.
   */
  retryFailed(): HotkeyAction[] {
    const recovered: HotkeyAction[] = []
    if (!this.armed) return recovered
    for (const [action, key] of this.wanted) {
      if (this.registered.has(action)) continue
      if (this._register(action, key)) recovered.push(action)
    }
    return recovered
  }

  /** Keep the working binding until its replacement has been acquired. */
  update(action: HotkeyAction, accelerator: string): boolean {
    if (!this.armed) {
      // Not holding keys right now: just check the new key is free, then remember it.
      if ((this.wanted.get(action) ?? DEFAULT_HOTKEYS[action]) !== accelerator && !this._probe(accelerator)) return false
      this.wanted.set(action, accelerator)
      return true
    }
    const old = this.registered.get(action)
    if (old === accelerator) return true
    if (!this._register(action, accelerator)) return false
    this.wanted.set(action, accelerator)
    if (old) {
      try { globalShortcut.unregister(old) } catch { /* ignore */ }
    }
    return true
  }

  unregisterAll(): void {
    this.armed = false
    globalShortcut.unregisterAll()
    this.registered.clear()
    log.info('[HotkeyManager] All hotkeys unregistered')
  }

  getBindings(): Record<HotkeyAction, string> {
    const out = {} as Record<HotkeyAction, string>
    for (const action of ACTIONS) out[action] = this.wanted.get(action) ?? DEFAULT_HOTKEYS[action]
    return out
  }

  private _probe(accelerator: string): boolean {
    try {
      if (globalShortcut.isRegistered?.(accelerator)) return false
      const ok = globalShortcut.register(accelerator, () => {})
      if (ok) globalShortcut.unregister(accelerator)
      return ok
    } catch {
      return false
    }
  }

  private _register(action: HotkeyAction, accelerator: string): boolean {
    try {
      const ok = globalShortcut.register(accelerator, () => {
        log.info(`[HotkeyManager] ${action} triggered (${accelerator})`)
        this.callbacks.get(action)?.()
      })
      if (ok) {
        this.registered.set(action, accelerator)
        log.info(`[HotkeyManager] Registered ${action} → ${accelerator}`)
      } else {
        log.warn(`[HotkeyManager] Failed to register ${action} → ${accelerator} (key taken?)`)
      }
      return ok
    } catch (err) {
      log.error(`[HotkeyManager] Error registering ${action} → ${accelerator}:`, err)
      return false
    }
  }
}
