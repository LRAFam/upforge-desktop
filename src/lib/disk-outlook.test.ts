import { describe, expect, it } from 'vitest'
import { diskOutlook, diskOutlookSnoozed } from './disk-outlook'

const GB = 1024 ** 3
const fmt = (n: number) => `${(n / GB).toFixed(0)} GB`

describe('diskOutlook', () => {
  it('warns when the disk fills within two weeks at the recent pace', () => {
    const o = diskOutlook({ freeBytes: 60 * GB, bytesPerDay: 12 * GB }, fmt)
    expect(o).toMatchObject({ show: true, tone: 'warn', daysLeft: 5 })
    expect(o.text).toBe('Your disk fills up in about 5 days at your current pace (60 GB free, ~12 GB a day).')
  })
  it('stays quiet with plenty of room, or no recent pace and enough space', () => {
    expect(diskOutlook({ freeBytes: 500 * GB, bytesPerDay: 10 * GB }, fmt).show).toBe(false)
    expect(diskOutlook({ freeBytes: 60 * GB, bytesPerDay: 0 }, fmt).show).toBe(false)
    expect(diskOutlook({ freeBytes: null, bytesPerDay: 10 * GB }, fmt).show).toBe(false)
  })
  it('is critical when a few days or very little space are left', () => {
    expect(diskOutlook({ freeBytes: 30 * GB, bytesPerDay: 12 * GB }, fmt).tone).toBe('bad')
    expect(diskOutlook({ freeBytes: 0.3 * GB, bytesPerDay: 0 }, fmt)).toMatchObject({ show: true, tone: 'bad' })
    expect(diskOutlook({ freeBytes: 5 * GB, bytesPerDay: 12 * GB }, fmt).text).toMatch(/nearly full/)
  })
  it('warns on low free space even without a pace', () => {
    expect(diskOutlook({ freeBytes: 1.5 * GB, bytesPerDay: null }, fmt)).toMatchObject({ show: true, tone: 'warn' })
  })
})

describe('diskOutlookSnoozed', () => {
  it('Later hides a warning for a day and a critical one for two hours', () => {
    const now = 10 * 24 * 3600_000
    expect(diskOutlookSnoozed(now - 3 * 3600_000, 'warn', now)).toBe(true)
    expect(diskOutlookSnoozed(now - 3 * 3600_000, 'bad', now)).toBe(false)
    expect(diskOutlookSnoozed(now - 25 * 3600_000, 'warn', now)).toBe(false)
    expect(diskOutlookSnoozed(null, 'warn', now)).toBe(false)
  })
})
