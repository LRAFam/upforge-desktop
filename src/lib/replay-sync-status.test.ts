import { describe, expect, it } from 'vitest'
import { replaySyncStatusLine } from './replay-sync-status'

const base = { lastRunMs: null, uploadedThisWeek: 0, failedThisWeek: 0, pending: 0, lastError: null }
const rel = () => '2h ago'

describe('replaySyncStatusLine', () => {
  it('shows the last saved replay when syncing', () => {
    expect(replaySyncStatusLine({ ...base, health: 'ok', message: '', lastUploadMs: 1, uploadedThisWeek: 3 }, rel))
      .toBe('Replays are syncing. Last replay saved 2h ago. 3 this week.')
  })
  it('leads with the reason when stuck', () => {
    expect(replaySyncStatusLine({ ...base, health: 'failing', message: 'Riot refused the request.', lastUploadMs: 1 }, rel))
      .toBe('Riot refused the request. Last replay saved 2h ago.')
  })
})
