/** Mounts the real "Send this match to a coach" with a fake app bridge: nothing uploads before the player says so. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountSfc, press, settle, unmountAll } from '../../../test-support/sfc-mount'

const COACH = { id: 1, display_name: 'Astar', price_cents: 500 }
const NO_VIDEO = { enabled: false, reason: 'no_video', coaches: [], open_review: null, analysis_id: null, has_video: false }
const READY = { enabled: true, from_price_cents: 500, coaches: [COACH], open_review: null, analysis_id: null, has_video: true }
const REC = { id: 'rec-1', game: 'valorant', matchId: 'm-1', hasLocalFile: true }
const CLIP = { id: 'c1', game: 'valorant', matchId: 'm-1', trigger: 'ace', apiClipId: null, title: null, momentOffsetMs: 1 }

async function mountIt(replies: unknown[], opts: { save?: unknown; clipOk?: boolean; clips?: unknown[] } = {}) {
  const queue = [...replies]
  const saveToCloud = vi.fn(async () => opts.save ?? { ok: true, archiveId: 'a1' })
  const upload = vi.fn(async () => ({ ok: opts.clipOk !== false }))
  const openWebFeature = vi.fn(async () => {})
  vi.stubGlobal('window', { api: {
    coach: { matchSendOptions: async () => (queue.length > 1 ? queue.shift() : queue[0]) },
    recordings: { listAll: async () => [REC], saveToCloud, saveToCloudPlan: async () => ({ sizeBytes: 3e9, step: 'compress', uploadBytes: null }) },
    clips: { get: async () => opts.clips ?? [CLIP], upload },
    on: () => () => {},
  } })
  const page = await mountSfc(new URL('./SendMatchToCoachV3.vue', import.meta.url), {
    props: { game: 'valorant', matchId: 'm-1', recordingId: 'rec-1' },
    modules: { 'vue-router': { useRouter: () => ({ push: async () => {} }) }, '../../../lib/web-explore-links': { openWebFeature } },
  })
  await settle()
  return { ...page, saveToCloud, upload, openWebFeature }
}
afterEach(() => { unmountAll(); vi.unstubAllGlobals() })

describe('SendMatchToCoachV3', () => {
  it('says what will be uploaded first, keeps the copy on this PC, then hands over to upforge.gg', async () => {
    const page = await mountIt([NO_VIDEO, READY])
    press(page.root, 'Send this match to a coach')
    await settle()
    expect(page.text()).toContain('only on this PC, so it has to be uploaded first')
    expect(page.text()).toContain('compresses it first')
    expect(page.text()).toContain('The copy on this PC stays')
    expect(page.saveToCloud).not.toHaveBeenCalled()
    press(page.root, 'Upload and continue')
    await settle()
    expect(page.saveToCloud).toHaveBeenCalledWith('rec-1', { keepLocal: true })
    expect(page.upload).toHaveBeenCalledWith('c1')
    expect(page.openWebFeature).not.toHaveBeenCalled()
    press(page.root, 'Pick a coach on upforge.gg')
    expect(page.openWebFeature).toHaveBeenCalledWith('/report/m-1', true)
  })
  it('shows the coaches and the price before the upload starts', async () => {
    const page = await mountIt([{ ...NO_VIDEO, needs_footage: true, after_upload: { from_price_cents: 500, coaches: [COACH] } }])
    press(page.root, 'Send this match to a coach · from $5')
    await settle()
    expect(page.text()).toContain('Astar within 2 days $5')
    expect(page.text()).toContain('You pay only after you pick a coach')
    expect(page.saveToCloud).not.toHaveBeenCalled()
  })
  it('says coaches and prices come after the upload for a match the API has never seen', async () => {
    const page = await mountIt([{ not_uploaded: true }, READY])
    press(page.root, 'Send this match to a coach')
    await settle()
    expect(page.text()).toContain('Coaches and prices appear once your footage is uploaded.')
    expect(page.text()).not.toContain('$')
    press(page.root, 'Upload and continue')
    await settle()
    expect(page.text()).toContain('Astar within 2 days $5')
  })
  it('a match already in the cloud goes straight to picking a coach', async () => {
    const page = await mountIt([READY], { clips: [] })
    press(page.root, 'Send this match to a coach · from $5')
    await settle()
    press(page.root, 'Pick a coach on upforge.gg')
    expect(page.saveToCloud).not.toHaveBeenCalled()
    expect(page.openWebFeature).toHaveBeenCalledWith('/report/m-1', true)
  })
  it('a failed upload says why and offers it again', async () => {
    const page = await mountIt([NO_VIDEO], { save: { ok: false, error: 'No connection' } })
    press(page.root, 'Send this match to a coach')
    await settle()
    press(page.root, 'Upload and continue')
    await settle()
    expect(page.text()).toContain('No connection')
    expect(page.text()).toContain('Upload and continue')
    expect(page.upload).not.toHaveBeenCalled()
  })
  it('a clip that fails does not stop the match, and is named', async () => {
    const page = await mountIt([READY], { clipOk: false })
    press(page.root, 'Send this match to a coach · from $5')
    await settle()
    press(page.root, 'Upload and continue')
    await settle()
    expect(page.text()).toContain('1 clip could not be uploaded')
  })
  it('renders nothing while sending is off', async () => {
    expect((await mountIt([null])).text()).toBe('')
  })
})
