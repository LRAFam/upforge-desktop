import { describe, expect, it, vi } from 'vitest'

vi.mock('electron-log', () => ({ default: { debug: vi.fn(), info: vi.fn(), warn: vi.fn() } }))

import { initFunnelEvents, trackAppOpened, trackOnboardingComplete } from './funnel-events'

function fakeAuth() {
  const post = vi.fn().mockResolvedValue({ data: { success: true } })
  return { post, auth: { getToken: () => 'tok', getApi: () => ({ post }) } }
}

describe('launch_on_startup funnel property', () => {
  it('is sent with app opened and setup finished, so admin can see the share', async () => {
    const { post, auth } = fakeAuth()
    initFunnelEvents(auth as never, '9.9.9')
    trackAppOpened(true)
    trackOnboardingComplete(false, true)
    await Promise.resolve()
    expect(post.mock.calls[0][1]).toMatchObject({ event: 'desktop_app_opened', properties: { launch_on_startup: true } })
    expect(post.mock.calls[1][1]).toMatchObject({ event: 'desktop_onboarding_complete', properties: { recording_setup_status: 'not_verified', launch_on_startup: true } })
  })

  it('leaves the property out when it is not known', async () => {
    const { post, auth } = fakeAuth()
    initFunnelEvents(auth as never, '9.9.9')
    trackAppOpened()
    await Promise.resolve()
    expect(post.mock.calls[0][1].properties).toBeUndefined()
  })
})
