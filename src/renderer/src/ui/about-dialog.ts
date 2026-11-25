// Help > About MDwrite: version, copyright and MDwrite's license, and a list of the
// third-party packages in the build with their licenses (generated at build time by
// scripts/third-party-licenses.ts as third-party-licenses.js next to index.html).

import type { LicenseEntry } from '../../../../scripts/third-party-licenses'
import licenseText from '../../../../LICENSE?raw'
import { h } from './dom'

export const HOMEPAGE = 'https://github.com/awolfie/MDwrite'

const PLATFORM_NAMES: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }

export interface AboutInfo {
  version: string
  platform: string
  openExternal(url: string): void
}

/** "Copyright (c) 2026 awolfie", from the LICENSE file. */
export function copyrightLine(text: string = licenseText): string {
  return /^copyright.*$/im.exec(text)?.[0].trim() ?? ''
}

let licenses: Promise<LicenseEntry[]> | undefined

/** The generated list; loaded on first use because it's large (~230 kB). */
export function loadLicenses(): Promise<LicenseEntry[]> {
  licenses ??= import(/* @vite-ignore */ new URL('third-party-licenses.js', document.baseURI).href).then(
    (m: { default: LicenseEntry[] }) => m.default,
    (err) => {
      licenses = undefined
      throw err
    }
  )
  return licenses
}

/** Entries whose name or license contains `query` (case-insensitive). */
export function filterLicenses(entries: LicenseEntry[], query: string): LicenseEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return entries
  return entries.filter((e) => e.name.toLowerCase().includes(q) || e.license.toLowerCase().includes(q))
}

function link(label: string, url: string, info: AboutInfo): HTMLAnchorElement {
  return h('a.about-link', {
    href: url,
    onclick: (e: Event) => {
      e.preventDefault()
      info.openExternal(url)
    }
  }, label)
}

function showModal(dialog: HTMLElement, focus: HTMLElement): () => void {
  const backdrop = h('div.modal-backdrop', {}, dialog)
  // Give focus back (e.g. to File > Info, so Esc still closes it).
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const close = () => {
    backdrop.remove()
    if (opener?.isConnected) opener.focus()
  }
  backdrop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  })
  backdrop.addEventListener('mousedown', (e) => e.target === backdrop && close())
  document.body.append(backdrop)
  focus.focus()
  return close
}

export function aboutDialog(info: AboutInfo): void {
  const ok = h('button.primary', { type: 'button' }, 'Close')
  const credits = h('button', { type: 'button' }, 'Third-party licenses')
  const dialog = h(
    'div.modal.about-dialog',
    { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'About MDwrite' },
    h('h2', {}, 'About MDwrite'),
    h('p.about-name', {}, h('strong', {}, 'MDwrite'), ` version ${info.version}`),
    h('p', {}, 'A Word-style editor for Markdown. Files on disk are always plain Markdown.'),
    h(
      'table.info-table',
      {},
      h('tr', {}, h('td', {}, 'File format'), h('td', {}, 'CommonMark + GitHub Flavored Markdown')),
      h('tr', {}, h('td', {}, 'Platform'), h('td', {}, PLATFORM_NAMES[info.platform] ?? info.platform)),
      h('tr', {}, h('td', {}, 'Website'), h('td', {}, link(HOMEPAGE.replace(/^https:\/\//, ''), HOMEPAGE, info)))
    ),
    h('p.about-copyright', {}, copyrightLine(), '. Free software under the MIT License:'),
    h('pre.license-text.about-license', { tabindex: '0', 'aria-label': 'MDwrite license' }, licenseText.trim()),
    h('div.modal-actions', {}, credits, ok)
  )
  const close = showModal(dialog, ok)
  ok.addEventListener('click', close)
  credits.addEventListener('click', () => {
    close()
    licensesDialog(info)
  })
}

function entryView(e: LicenseEntry, info: AboutInfo): HTMLDetailsElement {
  const body = h('div.license-body')
  const details = h(
    'details.license-entry',
    {},
    h(
      'summary',
      {},
      h('span.license-name', {}, e.name),
      h('span.license-version', {}, e.version),
      h('span.license-id', {}, e.license)
    ),
    body
  )
  // Fill in the (long) text only when opened.
  details.addEventListener('toggle', () => {
    if (!details.open || body.childElementCount) return
    if (e.url) body.append(h('p', {}, link(e.url, e.url, info)))
    if (e.note) body.append(h('p.license-note', {}, e.note))
    body.append(h('pre.license-text', {}, e.text))
    if (e.notice) body.append(h('pre.license-text', {}, e.notice))
  })
  return details
}

export function licensesDialog(info: AboutInfo): void {
  const ok = h('button.primary', { type: 'button' }, 'Close')
  const back = h('button', { type: 'button' }, 'Back')
  const filter = h('input.license-filter', {
    type: 'search',
    placeholder: 'Filter by package or license',
    'aria-label': 'Filter packages'
  })
  const count = h('span.license-count')
  const list = h('div.license-list', { role: 'list' }, h('p.license-status', {}, 'Loading…'))
  const dialog = h(
    'div.modal.modal-wide.licenses-dialog',
    { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Third-party licenses' },
    h('h2', {}, 'Third-party licenses'),
    h(
      'p.license-intro',
      {},
      'MDwrite is built with these open-source packages, each used under the license shown. ' +
        'Click a package to read its license. Electron also includes Chromium and other components; ' +
        'their licenses are in LICENSES.chromium.html in the folder MDwrite is installed in.'
    ),
    h('div.license-tools', {}, filter, count),
    list,
    h('div.modal-actions', {}, back, ok)
  )
  const close = showModal(dialog, ok)
  ok.addEventListener('click', close)
  back.addEventListener('click', () => {
    close()
    aboutDialog(info)
  })

  let all: LicenseEntry[] = []
  const render = () => {
    const shown = filterLicenses(all, filter.value)
    count.textContent = shown.length === all.length ? `${all.length} packages` : `${shown.length} of ${all.length}`
    list.replaceChildren(...shown.map((e) => entryView(e, info)))
  }
  filter.addEventListener('input', render)
  loadLicenses().then(
    (entries) => {
      all = entries
      render()
    },
    () => list.replaceChildren(h('p.license-status', {}, `The license list couldn't be loaded. See ${HOMEPAGE}.`))
  )
}
