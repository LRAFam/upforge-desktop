import { describe, expect, it } from 'vitest'
import {
  CS2_SILENT_ASK_AFTER_MS,
  obsInstallProgressLine,
  obsInstallProgressValue,
  readObsInstallProgress,
  shortFolderLabel,
  shouldAskCs2Restart,
} from './first-run-setup'

describe('OBS install progress', () => {
  it('shows percent while winget reports the download', () => {
    const p = { phase: 'downloading' as const, percent: 42 }
    expect(obsInstallProgressLine(p, 65_000)).toBe('Downloading OBS · 42% · 1:05')
    expect(obsInstallProgressValue(p)).toBe(42)
  })

  it('always shows elapsed time when no percent is known', () => {
    expect(obsInstallProgressLine(null, 9_000)).toContain('0:09')
    expect(obsInstallProgressLine(null, 9_000)).toContain('10 minutes')
    expect(obsInstallProgressValue(null)).toBeNull()
    expect(obsInstallProgressLine({ phase: 'installing', percent: null }, 125_000)).toBe('Installing OBS · 2:05. Almost done.')
  })

  it('accepts only well-formed events', () => {
    expect(readObsInstallProgress({ phase: 'downloading', percent: 150 })).toEqual({ phase: 'downloading', percent: 100 })
    expect(readObsInstallProgress({ phase: 'installing' })).toEqual({ phase: 'installing', percent: null })
    expect(readObsInstallProgress({ phase: 'other', percent: 5 })).toBeNull()
    expect(readObsInstallProgress('installing')).toBeNull()
  })
})

describe('CS2 restart ask', () => {
  const base = { cfgChangedWhileRunning: false, everReceivedGsi: false, msSinceDetected: 0, alreadyAsked: false }
  it('asks at once when the match file changed while CS2 runs', () => {
    expect(shouldAskCs2Restart({ ...base, cfgChangedWhileRunning: true })).toBe(true)
  })
  it('asks when CS2 stays silent, but only once and never after CS2 has talked to UpForge', () => {
    expect(shouldAskCs2Restart({ ...base, msSinceDetected: CS2_SILENT_ASK_AFTER_MS - 1 })).toBe(false)
    expect(shouldAskCs2Restart({ ...base, msSinceDetected: CS2_SILENT_ASK_AFTER_MS })).toBe(true)
    expect(shouldAskCs2Restart({ ...base, msSinceDetected: CS2_SILENT_ASK_AFTER_MS, alreadyAsked: true })).toBe(false)
    expect(shouldAskCs2Restart({ ...base, cfgChangedWhileRunning: true, everReceivedGsi: true })).toBe(false)
  })
})

describe('folder label', () => {
  it('keeps short paths and the end of long ones', () => {
    expect(shortFolderLabel('D:\\Clips')).toBe('D:\\Clips')
    const long = 'C:\\Users\\player\\AppData\\Roaming\\UpForge\\recordings\\profile-1234567'
    const label = shortFolderLabel(long, 30)
    expect(label).toHaveLength(30)
    expect(label.startsWith('…')).toBe(true)
    expect(long.endsWith(label.slice(1))).toBe(true)
  })
})
