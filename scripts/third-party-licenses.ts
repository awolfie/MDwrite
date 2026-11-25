// Collects the licenses of the third-party packages that end up in a build, for the
// Help > About > Third-party licenses dialog. Used as a Vite plugin by electron.vite.config.ts.
//
// In a build it looks at the modules Rollup actually bundled, so the list matches what ships.
// The dev server can't know that up front, so it serves every production dependency instead.
// A bundled package whose license isn't recognised, or that has no license text, fails the
// build: add it to OVERRIDES after checking its terms by hand.

import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'

export interface LicenseEntry {
  name: string
  version: string
  /** SPDX expression from package.json, e.g. "MIT" or "(MPL-2.0 OR Apache-2.0)". */
  license: string
  /** Project page, when the package names one. */
  url?: string
  /** Full license text, including the copyright notice. */
  text: string
  /** Apache-style NOTICE file, when the package has one. */
  notice?: string
  /** Extra note shown with the entry (e.g. where to get the source). */
  note?: string
}

/** Licenses MDwrite can ship packages under. Anything else needs a deliberate decision. */
export const ACCEPTED_LICENSES = new Set([
  'MIT',
  'ISC',
  '0BSD',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  'Unlicense',
  'CC0-1.0',
  'Python-2.0',
  'PSF-2.0',
  '(MPL-2.0 OR Apache-2.0)',
  'EPL-2.0'
])

/** Per-package notes and corrections, checked by hand. */
export const OVERRIDES: Record<string, Partial<LicenseEntry>> = {
  // package.json has no "license" field; its license file and readme say MIT.
  khroma: { license: 'MIT' },
  elkjs: {
    note:
      'Used unmodified, as part of Mermaid diagram layout. Its source code is available from ' +
      'https://github.com/kieler/elkjs under the Eclipse Public License 2.0.'
  }
}

const LICENSE_FILE = /^(licen[sc]e|copying)([-._].*)?$/i
const NOTICE_FILE = /^notice(\..*)?$/i

/**
 * The package directory a module id belongs to (the innermost `node_modules/<name>` or
 * `node_modules/@scope/<name>`), or null for MDwrite's own source and virtual modules.
 */
export function packageDirOf(id: string): string | null {
  const clean = id.replace(/^\0+/, '').replace(/[?#].*$/, '').replace(/\\/g, '/')
  const marker = '/node_modules/'
  const at = clean.lastIndexOf(marker)
  if (at < 0) return null
  const rest = clean.slice(at + marker.length).split('/')
  const nameParts = rest[0]?.startsWith('@') ? rest.slice(0, 2) : rest.slice(0, 1)
  if (!nameParts.length || nameParts.some((p) => !p)) return null
  return clean.slice(0, at + marker.length) + nameParts.join('/')
}

function readFirst(dir: string, pattern: RegExp): string | undefined {
  let files: string[]
  try {
    files = fs.readdirSync(dir)
  } catch {
    return undefined
  }
  const file = files.filter((f) => pattern.test(f)).sort((a, b) => a.length - b.length)[0]
  if (!file) return undefined
  const full = path.join(dir, file)
  return fs.statSync(full).isFile() ? fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n').trim() : undefined
}

function licenseOf(pkg: Record<string, unknown>): string | undefined {
  const l = pkg.license ?? pkg.licenses
  if (typeof l === 'string') return l
  if (l && typeof l === 'object' && !Array.isArray(l) && typeof (l as { type?: unknown }).type === 'string')
    return (l as { type: string }).type
  if (Array.isArray(l)) {
    const types = l.map((x) => (typeof x === 'string' ? x : x?.type)).filter(Boolean)
    if (types.length === 1) return types[0]
    if (types.length > 1) return `(${types.join(' OR ')})`
  }
  return undefined
}

function urlOf(pkg: Record<string, unknown>): string | undefined {
  if (typeof pkg.homepage === 'string' && /^https?:\/\//.test(pkg.homepage)) return pkg.homepage
  const repo = typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository as { url?: string })?.url
  if (!repo) return undefined
  const gh = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(repo)
  if (gh) return `https://github.com/${gh[1]}`
  const m = /^(?:git\+)?(?:https?|git|ssh):\/\/(?:git@)?([^/]+)\/(.+?)(?:\.git)?$/.exec(repo)
  return m ? `https://${m[1]}/${m[2]}` : undefined
}

/** Reads one package's license details. Throws if they're missing or not accepted. */
export function readPackageLicense(dir: string): LicenseEntry {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as Record<string, unknown>
  const name = String(pkg.name)
  const override = OVERRIDES[name] ?? {}
  const entry: LicenseEntry = {
    name,
    version: String(pkg.version ?? ''),
    license: licenseOf(pkg) ?? '',
    url: urlOf(pkg),
    text: readFirst(dir, LICENSE_FILE) ?? '',
    notice: readFirst(dir, NOTICE_FILE),
    ...override
  }
  if (!entry.license) throw new Error(`${name}@${entry.version}: package.json has no license (add it to OVERRIDES)`)
  if (!ACCEPTED_LICENSES.has(entry.license))
    throw new Error(`${name}@${entry.version}: license "${entry.license}" isn't in ACCEPTED_LICENSES`)
  if (!entry.text) throw new Error(`${name}@${entry.version}: no LICENSE file found (add its text to OVERRIDES)`)
  return entry
}

/**
 * License entries for a set of package directories, sorted by name, one per name@version.
 * Throws on a package it can't account for, unless `skipped` is given to collect those instead.
 */
export function collectLicenses(dirs: Iterable<string>, skipped?: string[]): LicenseEntry[] {
  const seen = new Map<string, LicenseEntry>()
  for (const dir of new Set(dirs)) {
    let e: LicenseEntry
    try {
      e = readPackageLicense(dir)
    } catch (err) {
      if (!skipped) throw err
      skipped.push((err as Error).message)
      continue
    }
    seen.set(`${e.name}@${e.version}`, e)
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

/** Every non-dev package in package-lock.json (used by the dev server). */
export function productionPackageDirs(root: string): string[] {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, { dev?: boolean; optional?: boolean }>
  }
  return Object.entries(lock.packages)
    .filter(([k, v]) => k && !v.dev && fs.existsSync(path.join(root, k, 'package.json')))
    .map(([k]) => path.join(root, k).replace(/\\/g, '/'))
}

export const LICENSES_FILE = 'third-party-licenses.js'

function asModule(entries: LicenseEntry[]): string {
  return `export default ${JSON.stringify(entries)}\n`
}

/**
 * Writes `third-party-licenses.js` (an ES module whose default export is LicenseEntry[]) next
 * to the renderer's index.html. `alsoInclude` names packages that ship without being bundled,
 * such as Electron itself.
 */
export function thirdPartyLicenses(options: { root: string; alsoInclude?: string[] }): Plugin {
  const extra = (options.alsoInclude ?? []).map((n) => path.join(options.root, 'node_modules', n))
  return {
    name: 'mdwrite-third-party-licenses',
    configureServer(server) {
      server.middlewares.use(`/${LICENSES_FILE}`, (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript')
        // Lenient: this list includes packages that never reach the bundle (e.g. Node-only
        // optional dependencies). The build checks what actually ships.
        res.end(asModule(collectLicenses([...productionPackageDirs(options.root), ...extra], [])))
      })
    },
    generateBundle() {
      const dirs: string[] = []
      for (const id of this.getModuleIds()) {
        const dir = packageDirOf(id)
        if (dir) dirs.push(dir)
      }
      const entries = collectLicenses([...dirs, ...extra])
      this.emitFile({ type: 'asset', fileName: LICENSES_FILE, source: asModule(entries) })
    }
  }
}
