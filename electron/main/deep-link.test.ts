import { describe, expect, it } from 'vitest'
import { PENDING_TTL_MS, PendingDeepLink, findDeepLinkInArgv, parseUpforgeDeepLink } from './deep-link'

describe('parseUpforgeDeepLink', () => {
  it('accepts the coach invite shapes', () => {
    expect(parseUpforgeDeepLink('upforge://roster/join?coach=123')).toEqual({ kind: 'roster-join', coachId: 123 })
    expect(parseUpforgeDeepLink('upforge://roster/join?code=42')).toEqual({ kind: 'roster-join', coachId: 42 })
    expect(parseUpforgeDeepLink('upforge://coaches/7')).toEqual({ kind: 'roster-join', coachId: 7 })
    expect(parseUpforgeDeepLink('UPFORGE://Roster/join/?coach=9')).toEqual({ kind: 'roster-join', coachId: 9 })
  })

  it('rejects other schemes, hosts, paths and extra parameters', () => {
    for (const bad of [
      'https://upforge.gg/coaches/123',
      'upforge://roster/leave?coach=1',
      'upforge://roster/join',
      'upforge://roster/join?coach=1&redirect=https://evil.example',
      'upforge://coaches/123?next=x',
      'upforge://coaches/123/extra',
      'upforge://settings/account',
      'upforge://user:pw@roster/join?coach=1',
      'upforge://roster:9000/join?coach=1',
      'javascript:alert(1)',
      'file:///etc/passwd',
    ]) expect(parseUpforgeDeepLink(bad), bad).toBeNull()
  })

  it('rejects malformed or oversized coach ids and non-strings', () => {
    for (const bad of ['0', '-1', '01', '1e3', 'abc', '1234567890', '12 3', '%31']) {
      expect(parseUpforgeDeepLink(`upforge://roster/join?coach=${bad}`), bad).toBeNull()
    }
    expect(parseUpforgeDeepLink(`upforge://roster/join?coach=1&x=${'a'.repeat(300)}`)).toBeNull()
    expect(parseUpforgeDeepLink(null)).toBeNull()
    expect(parseUpforgeDeepLink(123)).toBeNull()
  })
})

describe('parseUpforgeDeepLink · analysis results', () => {
  it('accepts upforge://analysis/<game>/<id> for the four games', () => {
    expect(parseUpforgeDeepLink('upforge://analysis/valorant/123')).toEqual({ kind: 'open-analysis', game: 'valorant', analysisId: 123 })
    expect(parseUpforgeDeepLink('upforge://analysis/cs2/9')).toEqual({ kind: 'open-analysis', game: 'cs2', analysisId: 9 })
    expect(parseUpforgeDeepLink('upforge://analysis/deadlock/4567')).toEqual({ kind: 'open-analysis', game: 'deadlock', analysisId: 4567 })
    expect(parseUpforgeDeepLink('upforge://analysis/lol/9999999999')).toEqual({ kind: 'open-analysis', game: 'lol', analysisId: 9999999999 })
    // Windows may add a trailing slash; scheme/host/game case is tolerated.
    expect(parseUpforgeDeepLink('UPFORGE://Analysis/LoL/5/')).toEqual({ kind: 'open-analysis', game: 'lol', analysisId: 5 })
  })

  it('rejects unknown games', () => {
    for (const bad of ['upforge://analysis/dota/1', 'upforge://analysis/overwatch/1', 'upforge://analysis//1', 'upforge://analysis/1']) {
      expect(parseUpforgeDeepLink(bad), bad).toBeNull()
    }
  })

  it('rejects bad ids', () => {
    for (const bad of ['0', '01', '-1', '1e3', 'abc', '12345678901', '1.5', '%31', ' 1']) {
      expect(parseUpforgeDeepLink(`upforge://analysis/valorant/${bad}`), bad).toBeNull()
    }
  })

  it('rejects extra junk', () => {
    for (const bad of [
      'upforge://analysis/valorant/1?next=https://evil.example',
      'upforge://analysis/valorant/1#x',
      'upforge://analysis/valorant/1/extra',
      'upforge://analysis/valorant/1/../2',
      'upforge://user@analysis/valorant/1',
      'upforge://analysis:80/valorant/1',
      'upforge://analysis/valorant/results/1',
      `upforge://analysis/valorant/1${'/'.repeat(300)}`,
    ]) expect(parseUpforgeDeepLink(bad), bad).toBeNull()
  })

  it('is held until a signed-in renderer takes it', () => {
    const p = new PendingDeepLink(() => 0)
    expect(p.offer('upforge://analysis/cs2/3')).toEqual({ kind: 'open-analysis', game: 'cs2', analysisId: 3 })
    expect(p.take(false)).toBeNull()
    expect(p.take(true)).toEqual({ kind: 'open-analysis', game: 'cs2', analysisId: 3 })
    expect(p.take(true)).toBeNull()
  })
})

describe('findDeepLinkInArgv', () => {
  it('finds the link among normal launch arguments', () => {
    expect(findDeepLinkInArgv(['C:\\UpForge.exe', '--flag', 'upforge://coaches/5'])).toBe('upforge://coaches/5')
    expect(findDeepLinkInArgv(['UpForge.exe', '--hidden'])).toBeNull()
  })
})

describe('PendingDeepLink', () => {
  it('holds a link until a signed-in session takes it, once', () => {
    const p = new PendingDeepLink()
    expect(p.offer('upforge://coaches/5')).toEqual({ kind: 'roster-join', coachId: 5 })
    expect(p.take(false)).toBeNull()
    expect(p.hasPending()).toBe(true)
    expect(p.take(true)).toEqual({ kind: 'roster-join', coachId: 5 })
    expect(p.take(true)).toBeNull()
  })

  it('ignores disallowed links and keeps the previous one', () => {
    const p = new PendingDeepLink()
    p.offer('upforge://coaches/5')
    expect(p.offer('https://evil.example')).toBeNull()
    expect(p.take(true)).toEqual({ kind: 'roster-join', coachId: 5 })
  })

  it('drops a link that waited too long', () => {
    let t = 1_000
    const p = new PendingDeepLink(() => t)
    p.offer('upforge://coaches/5')
    t += PENDING_TTL_MS + 1
    expect(p.hasPending()).toBe(false)
    expect(p.take(true)).toBeNull()
  })
})

describe('parseUpforgeDeepLink · cloud storage', () => {
  it('accepts upforge://cloud-storage (notification and email links)', () => {
    expect(parseUpforgeDeepLink('upforge://cloud-storage')).toEqual({ kind: 'open-cloud-storage' })
    expect(parseUpforgeDeepLink('upforge://cloud-storage/')).toEqual({ kind: 'open-cloud-storage' })
    expect(parseUpforgeDeepLink('UPFORGE://Cloud-Storage')).toEqual({ kind: 'open-cloud-storage' })
  })
  it('rejects paths, parameters and lookalike hosts', () => {
    for (const bad of [
      'upforge://cloud-storage/delete',
      'upforge://cloud-storage?next=https://evil.example',
      'upforge://cloud-storage#x',
      'upforge://cloud-storage.evil',
      'upforge://cloudstorage',
      'upforge://user@cloud-storage',
    ]) expect(parseUpforgeDeepLink(bad), bad).toBeNull()
  })
})

describe('parseUpforgeDeepLink · checkout complete', () => {
  it('accepts upforge://checkout/complete (website checkout return page)', () => {
    expect(parseUpforgeDeepLink('upforge://checkout/complete')).toEqual({ kind: 'checkout-complete' })
    expect(parseUpforgeDeepLink('upforge://checkout/complete/')).toEqual({ kind: 'checkout-complete' })
    expect(parseUpforgeDeepLink('UPFORGE://Checkout/complete')).toEqual({ kind: 'checkout-complete' })
  })
  it('rejects other paths, parameters and lookalike hosts', () => {
    for (const bad of [
      'upforge://checkout',
      'upforge://checkout/',
      'upforge://checkout/cancel',
      'upforge://checkout/complete/x',
      'upforge://checkout/complete?next=https://evil.example',
      'upforge://checkout/complete#x',
      'upforge://checkout.evil/complete',
      'upforge://user@checkout/complete',
    ]) expect(parseUpforgeDeepLink(bad), bad).toBeNull()
  })
})

describe('parseUpforgeDeepLink · open home', () => {
  it('accepts a bare upforge:// and upforge://home', () => {
    for (const ok of ['upforge://', 'upforge:///', 'upforge://home', 'UPFORGE://Home/', 'upforge://open', 'upforge://open/']) {
      expect(parseUpforgeDeepLink(ok), ok).toEqual({ kind: 'open-home' })
    }
  })
  it('rejects anything added to it', () => {
    for (const bad of ['upforge://?x=1', 'upforge://home?next=https://evil.example', 'upforge://home/settings', 'upforge://open/x', 'upforge://open?next=x', 'upforge://home#x', 'upforge:home', 'upforge:/home']) {
      expect(parseUpforgeDeepLink(bad), bad).toBeNull()
    }
  })
  it('is held until signed in', () => {
    const p = new PendingDeepLink(() => 0)
    p.offer('upforge://home')
    expect(p.take(false)).toBeNull()
    expect(p.take(true)).toEqual({ kind: 'open-home' })
  })
})

describe('parseUpforgeDeepLink · match report', () => {
  const uuid = '0b1e2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
  it('accepts a report link with or without a round', () => {
    expect(parseUpforgeDeepLink(`upforge://report/valorant/${uuid}?round=11`)).toEqual({ kind: 'open-report', game: 'valorant', matchId: uuid, round: 11 })
    expect(parseUpforgeDeepLink(`upforge://report/valorant/${uuid}`)).toEqual({ kind: 'open-report', game: 'valorant', matchId: uuid, round: null })
    expect(parseUpforgeDeepLink('upforge://report/deadlock/123456789?round=1')).toEqual({ kind: 'open-report', game: 'deadlock', matchId: '123456789', round: 1 })
    expect(parseUpforgeDeepLink(`UPFORGE://Report/CS2/${uuid}/?round=99`)).toEqual({ kind: 'open-report', game: 'cs2', matchId: uuid, round: 99 })
  })
  it('rejects unknown games and bad match ids', () => {
    for (const bad of [
      `upforge://report/lol/${uuid}`, `upforge://report/dota/${uuid}`, 'upforge://report/valorant',
      'upforge://report/valorant/0', 'upforge://report/valorant/01', 'upforge://report/valorant/abc',
      'upforge://report/valorant/123456789012345678901', `upforge://report/valorant/${uuid}x`,
      `upforge://report/valorant/${uuid.replace(/-/g, '')}`, 'upforge://report/valorant/zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz',
      `upforge://report/valorant/${uuid}/extra`, `upforge://report/valorant/../${uuid}`,
    ]) expect(parseUpforgeDeepLink(bad), bad).toBeNull()
  })
  it('rejects bad rounds and any other query key', () => {
    for (const q of ['round=0', 'round=01', 'round=100', 'round=-1', 'round=1.5', 'round=', 'round=a', 'round=1&round=2', 'round=1&next=x', 'next=x', '&', 'round=1e1']) {
      expect(parseUpforgeDeepLink(`upforge://report/valorant/${uuid}?${q}`), q).toBeNull()
    }
  })
  it('caps the length', () => {
    expect(parseUpforgeDeepLink(`upforge://report/valorant/${uuid}?round=1${'0'.repeat(300)}`)).toBeNull()
  })
  it('is held until signed in', () => {
    const p = new PendingDeepLink(() => 0)
    p.offer('upforge://report/deadlock/5?round=3')
    expect(p.take(false)).toBeNull()
    expect(p.take(true)).toEqual({ kind: 'open-report', game: 'deadlock', matchId: '5', round: 3 })
  })
})

describe('parseUpforgeDeepLink · practice', () => {
  it('accepts a saved drill id or the drill library', () => {
    expect(parseUpforgeDeepLink('upforge://practice/8')).toEqual({ kind: 'open-practice', drillId: 8 })
    expect(parseUpforgeDeepLink('upforge://practice/999999999/')).toEqual({ kind: 'open-practice', drillId: 999999999 })
    expect(parseUpforgeDeepLink('upforge://practice')).toEqual({ kind: 'open-practice', drillId: null })
    expect(parseUpforgeDeepLink('upforge://practice/')).toEqual({ kind: 'open-practice', drillId: null })
  })
  it('rejects bad ids and extras', () => {
    for (const bad of [
      'upforge://practice/0', 'upforge://practice/01', 'upforge://practice/1234567890', 'upforge://practice/abc',
      'upforge://practice/1/2', 'upforge://practice/1?game=cs2', 'upforge://practice?x=1', 'upforge://practice/1#x',
      `upforge://practice/${'9'.repeat(300)}`,
    ]) expect(parseUpforgeDeepLink(bad), bad).toBeNull()
  })
  it('is held until signed in', () => {
    const p = new PendingDeepLink(() => 0)
    p.offer('upforge://practice/4')
    expect(p.take(false)).toBeNull()
    expect(p.take(true)).toEqual({ kind: 'open-practice', drillId: 4 })
  })
})
