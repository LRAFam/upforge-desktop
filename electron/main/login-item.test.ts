import { describe, expect, it } from 'vitest'
import { HIDDEN_START_ARG, loginItemUpdates, shouldStartHidden } from './login-item'

describe('loginItemUpdates', () => {
  it('starts quietly in the tray on Windows', () => {
    expect(loginItemUpdates(true, 'win32')).toEqual([{ openAtLogin: true, args: [HIDDEN_START_ARG] }])
  })
  it('switching off on Windows also removes an older entry saved without --hidden', () => {
    expect(loginItemUpdates(false, 'win32')).toEqual([{ openAtLogin: false, args: [HIDDEN_START_ARG] }, { openAtLogin: false }])
  })
  it('uses the hidden login item on macOS', () => {
    expect(loginItemUpdates(true, 'darwin')).toEqual([{ openAtLogin: true, openAsHidden: true }])
    expect(loginItemUpdates(false, 'darwin')).toEqual([{ openAtLogin: false, openAsHidden: false }])
  })
})

describe('shouldStartHidden', () => {
  it('stays in the tray when started at login and signed in', () => {
    expect(shouldStartHidden({ argv: ['UpForge.exe', HIDDEN_START_ARG], authenticated: true })).toBe(true)
    expect(shouldStartHidden({ argv: ['UpForge'], openedAsHidden: true, authenticated: true })).toBe(true)
  })
  it('opens the window when the player starts the app themselves', () => {
    expect(shouldStartHidden({ argv: ['UpForge.exe'], authenticated: true })).toBe(false)
  })
  it('opens the window when signed out, so the player can sign in', () => {
    expect(shouldStartHidden({ argv: ['UpForge.exe', HIDDEN_START_ARG], authenticated: false })).toBe(false)
  })
})
