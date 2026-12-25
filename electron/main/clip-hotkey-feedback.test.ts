import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { clipHotkeyNotRecording, RECORDING_SETUP_ROUTE } from './clip-hotkey-feedback'

describe('F9 with nothing recording', () => {
  it('says recording is not set up when OBS is not connected', () => {
    const f = clipHotkeyNotRecording(false, 'Valorant')
    expect(f.setUp).toBe(true)
    expect(f.title).toBe('Recording isn\'t set up')
    expect(f.body).toContain('(2 min)')
  })
  it('keeps "start a match first" when OBS is connected', () => {
    expect(clipHotkeyNotRecording(true, 'Valorant')).toEqual({
      title: 'Not recording', body: 'Start a Valorant match first — F9 saves clip moments during recording', setUp: false,
    })
  })
  it('the toast opens Settings → Recording and starts setup', () => {
    expect(RECORDING_SETUP_ROUTE).toEqual({ path: '/settings', query: { tab: 'recording', setup: 'obs' } })
    const startup = readFileSync(join(__dirname, 'main-startup.ts'), 'utf8')
    expect(startup).toContain('clipHotkeyNotRecording(mainProcess.obsRecorder.isConnected(), gameLbl)')
    expect(startup).toContain("win.webContents.send('app:navigate', RECORDING_SETUP_ROUTE)")
    expect(readFileSync(join(__dirname, 'in-game-feedback.ts'), 'utf8')).toContain('...(opts.onClick ? { onClick: opts.onClick } : {})')
  })
  it('Clips shows the setup button when recording is off, and Settings starts it once', () => {
    const clips = readFileSync(join(__dirname, '..', '..', 'src', 'views', 'ClipsView.vue'), 'utf8').replace(/\r\n/g, '\n')
    expect(clips).toContain('displayedClips.length === 0 && recordingOff" title="Clips need recording turned on"')
    expect(clips).toContain(">Turn on recording</UfButton>")
    // Normalise CRLF so the multi-line pattern also holds on a Windows checkout.
    const settings = readFileSync(join(__dirname, '..', '..', 'src', 'composables', 'useSettings.ts'), 'utf8').replace(/\r\n/g, '\n')
    expect(settings).toMatch(/if \(route\.query\.setup === 'obs'\) \{\n\s+const query = \{ \.\.\.route\.query \}\n\s+delete query\.setup/)
  })
})
