import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('vue', async importOriginal => ({
  ...await importOriginal<typeof import('vue')>(),
  onMounted: vi.fn(), onUnmounted: vi.fn(), provide: vi.fn(), watch: vi.fn(),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({}), useRoute: () => ({ query: {} }) }))
const upgrade = vi.hoisted(() => ({ openUpgrade: vi.fn() }))
vi.mock('../lib/upgrade', () => upgrade)
import { provideSettings } from './useSettings'

beforeEach(() => {
  upgrade.openUpgrade.mockReset()
  vi.stubGlobal('__APP_VERSION__', 'test')
  const api = new Proxy({}, { get: () => new Proxy({}, { get: () => async () => ({}) }) })
  vi.stubGlobal('window', { api, addEventListener: vi.fn(), removeEventListener: vi.fn(), setTimeout, clearTimeout })
  vi.stubGlobal('navigator', { userAgent: 'test' })
})

describe('Creator recording gate (free player)', () => {
  it('stays on Coaching and never opens pricing on its own', () => {
    const ctx = provideSettings()
    const before = ctx.settings.recordingPreset
    ctx.setRecordingPreset('creator')
    ctx.setCreatorQuality('1080p')
    expect(ctx.settings.recordingPreset).toBe(before)
    expect(upgrade.openUpgrade).not.toHaveBeenCalled()
  })

  it('opens plans only from the See plans button', () => {
    provideSettings().openUpgrade()
    expect(upgrade.openUpgrade).toHaveBeenCalledWith('settings')
  })
})
