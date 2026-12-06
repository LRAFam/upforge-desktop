import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')
const { publishRelease, releaseManifest, releaseBody } = require('../scripts/publish-release.cjs')
const temp: string[] = []
afterEach(() => { for (const dir of temp.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

const version = '3.4.8'
const tag = `v${version}`
const repo = 'LRAFam/upforge-desktop'
const exe = `UpForge-Setup-${version}.exe`
const zip = `UpForge-${version}-arm64-mac.zip`
const dmg = `UpForge-${version}-arm64.dmg`
const digest = (bytes: Buffer) => crypto.createHash('sha512').update(bytes).digest('base64')

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-publication-'))
  temp.push(dir)
  for (const name of [exe, zip, dmg]) {
    fs.writeFileSync(path.join(dir, name), Buffer.from(`fixture ${name}`))
    fs.writeFileSync(path.join(dir, `${name}.blockmap`), Buffer.from(`map ${name}`))
  }
  for (const [name, files] of [['latest.yml', [exe]], ['latest-mac.yml', [zip, dmg]]] as const) {
    const entries = files.map(url => {
      const bytes = fs.readFileSync(path.join(dir, url))
      return { url, sha512: digest(bytes), size: bytes.length }
    })
    fs.writeFileSync(path.join(dir, name), yaml.dump({ version, files: entries,
      path: entries[0].url, sha512: entries[0].sha512 }))
  }
  return dir
}

type RemoteAsset = { name: string; size: number; state: string }
type Release = { tag_name: string; draft: boolean; prerelease: boolean; assets: RemoteAsset[] }

function remote(options: {
  failUpload?: boolean; corruptDownload?: boolean; latest?: string; missingAsset?: boolean
  existingDraft?: boolean; duplicateDraft?: boolean; latestLag?: number
} = {}) {
  const calls: string[][] = []
  const bytes = new Map<string, Buffer>()
  let release: Release | null = options.existingDraft || options.duplicateDraft
    ? { tag_name: tag, draft: true, prerelease: false, assets: [] } : null
  let latest = options.latest ?? 'v3.4.7'
  let latestLag = options.latestLag ?? 0
  let downloaded = false
  const notFound = () => Object.assign(new Error('gh: Not Found (HTTP 404)'), { stderr: 'gh: Not Found (HTTP 404)' })
  const gh = (args: string[]) => {
    calls.push(args)
    if (args[0] === 'api') {
      if (args[1].endsWith('/latest')) {
        if (latestLag > 0 && latest === tag) { latestLag -= 1; return JSON.stringify({ tag_name: 'v3.4.7', draft: false }) }
        return JSON.stringify({ tag_name: latest, draft: false })
      }
      // Like GitHub: the list includes drafts, the by-tag endpoint never returns one.
      if (args[1].includes('/releases?')) {
        expect(args.slice(2)).toEqual(['--jq', `[.[] | select(.tag_name == "${tag}")]`])
        const list = release ? [release] : []
        if (options.duplicateDraft && release) list.push({ ...release, assets: [] })
        return JSON.stringify(list)
      }
      if (args[1].includes('/releases/tags/')) {
        if (!release || release.draft) throw notFound()
        return JSON.stringify(release)
      }
      throw new Error(`Unexpected gh api call: ${args[1]}`)
    }
    if (args[1] === 'create') {
      release = { tag_name: tag, draft: args.includes('--draft'), prerelease: false, assets: [] }
      expect(args).toContain('--verify-tag')
    } else if (args[1] === 'upload') {
      expect(release?.draft).toBe(true)
      for (const file of args.slice(5, -1)) {
        const data = fs.readFileSync(file)
        bytes.set(path.basename(file), data)
        if (options.failUpload) throw new Error('injected partial upload failure')
      }
      release!.assets = [...bytes].map(([name, data]) => ({ name, size: data.length, state: 'uploaded' }))
      if (options.missingAsset) release!.assets.pop()
    } else if (args[1] === 'download') {
      const dir = args[args.indexOf('--dir') + 1]
      for (const [name, data] of bytes) {
        const output = Buffer.from(data)
        if (options.corruptDownload && name === exe) output[0] ^= 1 // same size, wrong hash
        fs.writeFileSync(path.join(dir, name), output)
      }
      downloaded = true
    } else if (args[1] === 'edit') {
      expect(downloaded).toBe(true)
      expect(args).toContain('--draft=false')
      expect(args).toContain('--latest')
      release!.draft = false
      latest = tag
    } else throw new Error(`Unexpected gh call: ${args.join(' ')}`)
    return ''
  }
  return { gh, calls, bytes, get release() { return release }, get latest() { return latest } }
}

describe('draft release publication', () => {
  it('publishes only after all eight update assets are uploaded and downloaded with matching checksums', async () => {
    const dir = fixture(); const api = remote()
    let publiclyChecked = false
    const result = await publishRelease({ repo, tag, dir, gh: api.gh, verifyPublic: async () => {
      expect(api.release?.draft).toBe(false)
      expect(api.latest).toBe(tag)
      publiclyChecked = true
    } })
    expect(result).toEqual({ tag, assets: 8, alreadyPublished: false })
    expect(publiclyChecked).toBe(true)
    expect(api.calls.filter(call => call[1] === 'edit')).toHaveLength(1)
  })

  it.each([
    ['upload failure', { failUpload: true }],
    ['missing remote asset', { missingAsset: true }],
    ['same-size remote corruption', { corruptDownload: true }],
    ['newer Latest release', { latest: 'v3.4.9' }],
  ] as const)('leaves the release private on %s', async (_name, options) => {
    const api = remote(options)
    await expect(publishRelease({ repo, tag, dir: fixture(), gh: api.gh,
      verifyPublic: async () => { throw new Error('must not reach public verification') } })).rejects.toThrow()
    expect(api.release?.draft).toBe(true)
    expect(api.calls.some(call => call[1] === 'edit')).toBe(false)
    expect(api.latest).toBe('latest' in options ? options.latest : 'v3.4.7')
  })

  it('resumes an existing partial draft without making a second release', async () => {
    const dir = fixture(); const options = { failUpload: true }; const api = remote(options)
    const input = { repo, tag, dir, gh: api.gh, verifyPublic: async () => {} }
    await expect(publishRelease(input)).rejects.toThrow(/partial upload/)
    expect(api.bytes.size).toBe(1)
    expect(api.release?.draft).toBe(true)
    options.failUpload = false
    await publishRelease(input)
    expect(api.release?.draft).toBe(false)
    expect(api.calls.filter(call => call[1] === 'create')).toHaveLength(1)
  })

  it('publishes a draft GitHub hides from the by-tag endpoint, without making a second one', async () => {
    const api = remote({ existingDraft: true })
    const result = await publishRelease({ repo, tag, dir: fixture(), gh: api.gh, verifyPublic: async () => {} })
    expect(result.alreadyPublished).toBe(false)
    expect(api.release?.draft).toBe(false)
    expect(api.calls.some(call => call[1] === 'create')).toBe(false)
  })

  it('refuses to publish when two releases share the tag', async () => {
    const api = remote({ duplicateDraft: true })
    await expect(publishRelease({ repo, tag, dir: fixture(), gh: api.gh, verifyPublic: async () => {} }))
      .rejects.toThrow(/More than one release/)
    expect(api.calls.some(call => ['create', 'upload', 'edit'].includes(call[1]))).toBe(false)
  })

  it('waits for Latest to catch up after publishing', async () => {
    const api = remote({ latestLag: 2 })
    const waits: number[] = []
    const result = await publishRelease({ repo, tag, dir: fixture(), gh: api.gh, verifyPublic: async () => {},
      wait: async (ms: number) => { waits.push(ms) } })
    expect(result.alreadyPublished).toBe(false)
    expect(waits).toHaveLength(2)
  })

  it('never modifies an already-published release on a verified rerun', async () => {
    const dir = fixture(); const api = remote()
    const input = { repo, tag, dir, gh: api.gh, verifyPublic: async () => {} }
    await publishRelease(input)
    api.calls.length = 0
    expect((await publishRelease(input)).alreadyPublished).toBe(true)
    expect(api.calls.some(call => ['create', 'edit', 'upload'].includes(call[1]))).toBe(false)
  })

  it('fails a published rerun with changed bytes instead of replacing a downloaded installer', async () => {
    const dir = fixture(); const api = remote()
    const input = { repo, tag, dir, gh: api.gh, verifyPublic: async () => {} }
    await publishRelease(input)
    api.calls.length = 0
    api.bytes.set(exe, Buffer.from('x'.repeat(api.bytes.get(exe)!.length)))
    await expect(publishRelease(input)).rejects.toThrow(/differs/)
    expect(api.calls.some(call => ['create', 'edit', 'upload'].includes(call[1]))).toBe(false)
  })

  it('fails the run if publication cannot be confirmed publicly', async () => {
    const api = remote()
    await expect(publishRelease({ repo, tag, dir: fixture(), gh: api.gh,
      verifyPublic: async () => { throw new Error('public metadata unavailable') } })).rejects.toThrow(/public metadata/)
  })
})

describe('update manifest validation before creating a release', () => {
  it.each(['version', 'hash', 'size', 'path', 'traversal', 'missing blockmap', 'unexpected file'])('rejects %s defects locally', async defect => {
    const dir = fixture(); const api = remote()
    const file = path.join(dir, 'latest.yml')
    const info = yaml.load(fs.readFileSync(file, 'utf8'))
    if (defect === 'version') info.version = '3.4.7'
    if (defect === 'hash') info.files[0].sha512 = 'incorrect'
    if (defect === 'size') info.files[0].size++
    if (defect === 'path') info.path = 'missing.exe'
    if (defect === 'traversal') info.files[0].url = '../outside.exe'
    if (defect === 'missing blockmap') fs.unlinkSync(path.join(dir, `${exe}.blockmap`))
    if (defect === 'unexpected file') fs.writeFileSync(path.join(dir, 'stale.exe'), 'stale')
    fs.writeFileSync(file, yaml.dump(info))
    await expect(publishRelease({ repo, tag, dir, gh: api.gh })).rejects.toThrow()
    expect(api.calls).toHaveLength(0)
  })

  it('requires the Mac zip even when the dmg is present', async () => {
    const dir = fixture(); const file = path.join(dir, 'latest-mac.yml')
    const info = yaml.load(fs.readFileSync(file, 'utf8'))
    info.files = info.files.filter((entry: { url: string }) => entry.url === dmg)
    info.path = dmg; info.sha512 = info.files[0].sha512
    fs.writeFileSync(file, yaml.dump(info))
    await expect(releaseManifest(dir, version)).rejects.toThrow(/updater zip/)
  })
})

describe('single release trigger and serialization', () => {
  const workflow = yaml.load(fs.readFileSync(path.resolve(__dirname, '../.github/workflows/release.yml'), 'utf8'))
  const autoTag = fs.readFileSync(path.resolve(__dirname, '../.github/workflows/auto-tag.yml'), 'utf8')
  it('dispatches tag builds once, never builds on every push, and keeps branch builds unpublished', () => {
    expect(workflow.on).toHaveProperty('workflow_dispatch')
    expect(workflow.on).not.toHaveProperty('push')
    expect(autoTag).toContain('gh workflow run "release.yml" --ref "${{ steps.pkg.outputs.version }}"')
    expect(workflow.jobs['publish-release'].if).toContain("startsWith(github.ref, 'refs/tags/v')")
  })
  it('serializes publication across tag versions without cancelling an upload', () => {
    expect(workflow.jobs['publish-release'].concurrency).toEqual({
      group: 'desktop-release-publication', 'cancel-in-progress': false,
    })
    expect(workflow.jobs['publish-release'].needs).toEqual(['build-win', 'build-mac'])
    expect(workflow.jobs['build-win'].needs).toBe('packaged-selftest')
  })
})

describe('release body', () => {
  const write = (entries: unknown) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-notes-'))
    const file = path.join(dir, 'release-notes.json')
    fs.writeFileSync(file, JSON.stringify(entries))
    return file
  }

  it('highlight: headline, highlight titles with their line, then the also list', () => {
    const file = write([{
      version: '9.9.9', date: '2026-01-01', kind: 'highlight', headline: 'Big one.', hero: '9.9.9/hero.webp',
      highlights: [{ label: 'A', title: 'First thing', line: 'It does this.', media: { image: 'x.webp' }, action: { label: 'Go', route: '/stats' } }],
      also: [{ area: 'Matches', text: 'Smaller fix.' }],
    }])
    expect(releaseBody('9.9.9', file)).toBe('Big one.\n\n## Highlights\n- **First thing** It does this.\n\n## Also\n- Matches: Smaller fix.')
  })

  it('minor: the one-line summary', () => {
    const file = write([{ version: '9.9.8', date: '2026-01-01', kind: 'minor', summary: ' Fixes and polish. ' }])
    expect(releaseBody('9.9.8', file)).toBe('Fixes and polish.')
  })

  it('no entry or no file: the old fallback line', () => {
    const file = write([])
    expect(releaseBody('9.9.7', file)).toBe('See commit history for changes.')
    expect(releaseBody('9.9.7', path.join(path.dirname(file), 'missing.json'))).toBe('See commit history for changes.')
  })

  it('the shipped package version has a real release body', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    expect(releaseBody(pkg.version)).not.toBe('See commit history for changes.')
  })
})
