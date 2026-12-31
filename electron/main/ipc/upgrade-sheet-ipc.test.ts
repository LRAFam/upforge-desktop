import { describe, expect, it, vi } from 'vitest'
import type { IpcMain } from 'electron'
import type { AuthManager } from '../auth-manager'

const track = vi.fn().mockResolvedValue(undefined)
const clicked = vi.fn()
vi.mock('../funnel-events', () => ({ trackFunnelEvent: (...a: unknown[]) => track(...a), trackUpgradeClicked: (...a: unknown[]) => clicked(...a) }))
const { setupUpgradeSheetHandlers } = await import('./upgrade-sheet-ipc')

function setup(data: unknown = {}) {
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
  let owner: number | null = 1
  const get = vi.fn().mockResolvedValue({ data })
  setupUpgradeSheetHandlers({ handle: (name: string, h: (...args: unknown[]) => Promise<unknown>) => handlers.set(name, h) } as unknown as IpcMain,
    { getToken: () => owner ? `token-${owner}` : null, getUser: () => owner ? { id: owner } : null, getApi: () => ({ get }) } as unknown as AuthManager)
  return { handlers, get, setOwner: (id: number | null) => { owner = id } }
}

describe('upgrade sheet bridge', () => {
  it('reads the API switch; an older API without the endpoint reads as off', async () => {
    const s = setup({ enabled: false })
    expect(await s.handlers.get('upgrade-sheet:context')!()).toMatchObject({ ok: true, userId: 1, data: { enabled: false } })
    expect(s.get).toHaveBeenCalledWith('/api/upgrade/context')
    s.get.mockRejectedValue(Object.assign(new Error('404'), { response: { status: 404 } }))
    expect(await s.handlers.get('upgrade-sheet:context')!()).toEqual({ ok: false })
  })

  it('asks nothing while signed out and drops replies after an account switch', async () => {
    const s = setup({ enabled: true })
    s.setOwner(null)
    expect(await s.handlers.get('upgrade-sheet:context')!()).toEqual({ ok: false })
    expect(s.get).not.toHaveBeenCalled()
    s.setOwner(1)
    s.get.mockImplementation(async () => { s.setOwner(2); return { data: { enabled: true } } })
    expect(await s.handlers.get('upgrade-sheet:context')!()).toEqual({ ok: false })
  })

  it('a view counts the Upgrade click and the sheet view with the same source', async () => {
    const s = setup()
    await s.handlers.get('upgrade-sheet:viewed')!({}, 'settings')
    expect(clicked).toHaveBeenCalledWith('settings')
    expect(track).toHaveBeenCalledWith('upgrade_sheet_viewed', { source: 'settings' })
  })
})
