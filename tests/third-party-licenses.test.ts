// @vitest-environment jsdom
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  ACCEPTED_LICENSES,
  collectLicenses,
  packageDirOf,
  productionPackageDirs,
  readPackageLicense
} from '../scripts/third-party-licenses'
import { copyrightLine, filterLicenses } from '../src/renderer/src/ui/about-dialog'

const root = path.resolve(import.meta.dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdwrite-licenses-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

function fakePackage(name: string, pkg: Record<string, unknown>, files: Record<string, string> = {}): string {
  const dir = path.join(tmp, 'node_modules', name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...pkg }))
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text)
  return dir
}

describe('packageDirOf', () => {
  it('maps a bundled module to its package directory', () => {
    expect(packageDirOf('C:\\r\\node_modules\\markdown-it\\lib\\index.mjs')).toBe('C:/r/node_modules/markdown-it')
    expect(packageDirOf('/r/node_modules/@tiptap/core/dist/index.js')).toBe('/r/node_modules/@tiptap/core')
  })

  it('uses the innermost node_modules for nested copies', () => {
    expect(packageDirOf('/r/node_modules/mermaid/node_modules/uuid/dist/index.js')).toBe(
      '/r/node_modules/mermaid/node_modules/uuid'
    )
  })

  it('drops query strings and virtual-module prefixes', () => {
    expect(packageDirOf('/r/node_modules/pdfjs-dist/build/pdf.worker.min.mjs?url')).toBe('/r/node_modules/pdfjs-dist')
    expect(packageDirOf('\0/r/node_modules/katex/dist/katex.mjs?commonjs-proxy')).toBe('/r/node_modules/katex')
  })

  it('ignores MDwrite source and virtual modules', () => {
    expect(packageDirOf('/r/src/renderer/src/app.ts')).toBeNull()
    expect(packageDirOf('\0vite/modulepreload-polyfill')).toBeNull()
  })
})

describe('readPackageLicense', () => {
  it('reads the license, text, NOTICE and project URL', () => {
    const dir = fakePackage(
      'good',
      { license: 'Apache-2.0', repository: { url: 'git+https://github.com/someone/good.git' } },
      { 'LICENSE.txt': 'Apache License\r\nCopyright 2020 Someone\r\n', NOTICE: 'Notice text' }
    )
    expect(readPackageLicense(dir)).toEqual({
      name: 'good',
      version: '1.0.0',
      license: 'Apache-2.0',
      url: 'https://github.com/someone/good',
      text: 'Apache License\nCopyright 2020 Someone',
      notice: 'Notice text'
    })
  })

  it('accepts the older "licenses" array and github: shorthand', () => {
    const dir = fakePackage('old', { licenses: [{ type: 'MIT' }], repository: 'github:a/b' }, { 'license.md': 'MIT text' })
    expect(readPackageLicense(dir)).toMatchObject({ license: 'MIT', url: 'https://github.com/a/b' })
  })

  it('fails for a missing license, an unknown license or no license text', () => {
    expect(() => readPackageLicense(fakePackage('none', {}, { LICENSE: 'x' }))).toThrow(/no license/)
    expect(() => readPackageLicense(fakePackage('gpl', { license: 'GPL-3.0' }, { LICENSE: 'x' }))).toThrow(
      /ACCEPTED_LICENSES/
    )
    expect(() => readPackageLicense(fakePackage('notext', { license: 'MIT' }))).toThrow(/no LICENSE file/)
  })
})

describe('collectLicenses', () => {
  it('lists each name@version once, sorted', () => {
    const b = fakePackage('b-pkg', { license: 'MIT' }, { LICENSE: 'b' })
    const a = fakePackage('a-pkg', { license: 'ISC' }, { LICENSE: 'a' })
    expect(collectLicenses([b, a, b]).map((e) => e.name)).toEqual(['a-pkg', 'b-pkg'])
  })

  it('can skip packages it cannot account for, instead of failing', () => {
    const ok = fakePackage('ok-pkg', { license: 'MIT' }, { LICENSE: 'ok' })
    const bad = fakePackage('bad-pkg', { license: 'MIT' })
    const skipped: string[] = []
    expect(collectLicenses([ok, bad], skipped).map((e) => e.name)).toEqual(['ok-pkg'])
    expect(skipped).toEqual([expect.stringMatching(/^bad-pkg@1\.0\.0: no LICENSE file/)])
  })

  it('accepts every production dependency MDwrite has today', () => {
    // Only pdf.js's Node-only canvas binaries (never bundled or shipped) lack a license file.
    const skipped: string[] = []
    const entries = collectLicenses(productionPackageDirs(root), skipped)
    expect(skipped.filter((s) => !s.startsWith('@napi-rs/canvas'))).toEqual([])
    expect(entries.length).toBeGreaterThan(50)
    for (const e of entries) {
      expect(ACCEPTED_LICENSES.has(e.license)).toBe(true)
      expect(e.text.length).toBeGreaterThan(0)
    }
    expect(entries.find((e) => e.name === 'elkjs')?.note).toMatch(/github\.com\/kieler\/elkjs/)
  })
})

describe('About dialog helpers', () => {
  it("reads MDwrite's copyright line from LICENSE", () => {
    expect(copyrightLine()).toMatch(/^Copyright \(c\) \d{4} /)
  })

  it('filters by package name or license', () => {
    const entries = [
      { name: 'katex', version: '1', license: 'MIT', text: '' },
      { name: 'elkjs', version: '1', license: 'EPL-2.0', text: '' }
    ]
    expect(filterLicenses(entries, '  KaT ').map((e) => e.name)).toEqual(['katex'])
    expect(filterLicenses(entries, 'epl').map((e) => e.name)).toEqual(['elkjs'])
    expect(filterLicenses(entries, '')).toHaveLength(2)
  })
})
