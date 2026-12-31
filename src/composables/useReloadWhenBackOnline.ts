import { onBeforeUnmount, onMounted } from 'vue'
import { createReconnectReloader, RECONNECT_POLL_MS } from '../lib/reconnect-reload'

/**
 * While `failed()` is true, re-run `reload()` by itself when the connection comes back, the PC wakes,
 * the window regains focus, or (capped) every minute. See lib/reconnect-reload (UXQ1225-B05).
 */
export function useReloadWhenBackOnline(failed: () => boolean, reload: () => unknown): void {
  const reloader = createReconnectReloader({
    failed,
    reload,
    isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  })
  const onOnline = () => reloader.onReconnect()
  const onFocus = () => reloader.onFocus()
  let timer: ReturnType<typeof setInterval> | null = null
  let stopRestored: (() => void) | null = null

  onMounted(() => {
    window.addEventListener('online', onOnline)
    window.addEventListener('focus', onFocus)
    timer = setInterval(() => reloader.onTick(), RECONNECT_POLL_MS)
    const off = window.api?.on?.('app:connection-restored', onOnline)
    stopRestored = typeof off === 'function' ? off : null
  })
  onBeforeUnmount(() => {
    window.removeEventListener('online', onOnline)
    window.removeEventListener('focus', onFocus)
    if (timer) clearInterval(timer)
    stopRestored?.()
  })
}
