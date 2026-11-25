// Smaller pieces of chrome: find bar, status bar, notice bar, modal dialogs, backstage.

import type { Editor } from '@tiptap/core'
import { ArrowLeft, ChevronDown, ChevronUp, FilePlus, FileText, Globe, X, type IconNode } from 'lucide'
import { copyrightLine } from './about-dialog'
import { h, icon } from './dom'

// ---------------------------------------------------------------- find & replace

export class FindBar {
  readonly el: HTMLDivElement
  private find = h('input.find-input', { type: 'text', placeholder: 'Find', 'aria-label': 'Find' })
  private replace = h('input.replace-input', { type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with' })
  private count = h('span.find-count')
  private replaceRow: HTMLDivElement
  private caseBox = h('input', { type: 'checkbox' })
  private wordBox = h('input', { type: 'checkbox' })

  constructor(private editor: () => Editor | null) {
    const btn = (ic: IconNode, title: string, fn: () => void) =>
      h('button.rb', { type: 'button', title, 'aria-label': title, onclick: fn }, icon(ic))
    const wide = (label: string, fn: () => void) => h('button.rb.rb-wide', { type: 'button', onclick: fn }, h('span', {}, label))
    this.replaceRow = h(
      'div.replace-row',
      {},
      this.replace,
      wide('Replace', () => this.replaceOne()),
      wide('Replace All', () => this.replaceAll())
    )
    this.el = h(
      'div.find-bar',
      { hidden: true, role: 'search' },
      h(
        'div.find-row',
        {},
        this.find,
        this.count,
        btn(ChevronUp, 'Previous (Shift+Enter)', () => this.step(-1)),
        btn(ChevronDown, 'Next (Enter)', () => this.step(1)),
        btn(X, 'Close (Esc)', () => this.close())
      ),
      this.replaceRow,
      h(
        'div.find-options',
        {},
        h('label', {}, this.caseBox, ' Match case'),
        h('label', {}, this.wordBox, ' Whole words only')
      )
    )
    this.find.addEventListener('input', () => this.search())
    this.caseBox.addEventListener('change', () => this.search())
    this.wordBox.addEventListener('change', () => this.search())
    this.find.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        this.step(e.shiftKey ? -1 : 1)
      }
    })
    this.replace.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        this.replaceOne()
      }
    })
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        this.close()
      }
    })
  }

  open(withReplace: boolean): void {
    const e = this.editor()
    this.el.hidden = false
    this.replaceRow.hidden = !withReplace
    if (e && !e.state.selection.empty) {
      const { from, to } = e.state.selection
      const text = e.state.doc.textBetween(from, to, ' ')
      if (text.length < 200 && !text.includes('\n')) this.find.value = text
    }
    this.find.focus()
    this.find.select()
    this.search()
  }

  close(): void {
    this.el.hidden = true
    this.editor()?.commands.clearSearch()
    this.editor()?.commands.focus()
  }

  get isOpen(): boolean {
    return !this.el.hidden
  }

  /** Re-apply the search to the active editor (after switching tabs). */
  search(): void {
    const e = this.editor()
    if (!e || this.el.hidden) return
    e.commands.setSearchOptions({ caseSensitive: this.caseBox.checked, wholeWord: this.wordBox.checked })
    e.commands.setSearchTerm(this.find.value)
    this.updateCount()
  }

  private step(dir: 1 | -1): void {
    const e = this.editor()
    if (!e) return
    if (dir > 0) e.commands.findNext()
    else e.commands.findPrevious()
    this.updateCount()
  }

  private replaceOne(): void {
    const e = this.editor()
    if (!e) return
    const s = e.storage.findReplace
    const cur = s.results[s.currentIndex]
    const sel = e.state.selection
    // First press selects the match (like Word); the next press replaces it.
    if (!cur || sel.from !== cur.from || sel.to !== cur.to) e.commands.findNext()
    else e.commands.replaceCurrent(this.replace.value)
    this.updateCount()
  }

  private replaceAll(): void {
    const e = this.editor()
    if (!e) return
    e.commands.replaceAll(this.replace.value)
    const n = e.storage.findReplace.lastReplaceCount ?? 0
    this.updateCount()
    this.count.textContent = `${n} replaced`
  }

  private updateCount(): void {
    // Storage syncs after the view updates; read it on the next frame.
    requestAnimationFrame(() => {
      const e = this.editor()
      if (!e) return
      const s = e.storage.findReplace
      if (!this.find.value) this.count.textContent = ''
      else if (!s.results.length) this.count.textContent = 'No results'
      else this.count.textContent = `${s.currentIndex + 1} of ${s.results.length}${s.truncated ? '+' : ''}`
    })
  }
}

// ---------------------------------------------------------------- status bar

export interface StatusActions {
  setPageView(on: boolean): void
  setZoom(z: number): void
  zoomBy(delta: number): void
  wordCount(): void
}

export class StatusBar {
  readonly el: HTMLElement
  private words = h('button.sb-item', { type: 'button', title: 'Word Count' })
  private info = h('span.sb-item')
  private pageBtn: HTMLButtonElement
  private webBtn: HTMLButtonElement
  private slider = h('input.sb-zoom-slider', { type: 'range', min: 10, max: 500, step: 10, 'aria-label': 'Zoom' })
  private zoomLabel = h('button.sb-zoom-label', { type: 'button', title: 'Reset zoom to 100%' })

  constructor(a: StatusActions) {
    this.words.addEventListener('click', () => a.wordCount())
    this.pageBtn = h('button.sb-view', { type: 'button', title: 'Print Layout', onclick: () => a.setPageView(true) }, icon(FileText, 14))
    this.webBtn = h('button.sb-view', { type: 'button', title: 'Web Layout', onclick: () => a.setPageView(false) }, icon(Globe, 14))
    this.slider.addEventListener('input', () => a.setZoom(Number(this.slider.value) / 100))
    this.zoomLabel.addEventListener('click', () => a.setZoom(1))
    this.el = h(
      'footer.statusbar',
      {},
      this.words,
      this.info,
      h('span.sb-spacer'),
      this.pageBtn,
      this.webBtn,
      h(
        'div.sb-zoom',
        {},
        h('button.sb-zoom-out', { type: 'button', title: 'Zoom Out', onclick: () => a.zoomBy(-0.1) }, '−'),
        this.slider,
        h('button.sb-zoom-in', { type: 'button', title: 'Zoom In', onclick: () => a.zoomBy(0.1) }, '+'),
        this.zoomLabel
      )
    )
  }

  setCounts(words: number, chars: number, selWords: number | null): void {
    const fmt = (n: number) => n.toLocaleString()
    this.words.textContent = selWords === null ? `${fmt(words)} words` : `${fmt(selWords)} of ${fmt(words)} words`
    this.words.title = `${fmt(chars)} characters`
  }

  setInfo(text: string): void {
    this.info.textContent = text
  }

  setView(page: boolean, zoom: number): void {
    this.pageBtn.classList.toggle('active', page)
    this.webBtn.classList.toggle('active', !page)
    this.slider.value = String(Math.round(zoom * 100))
    this.zoomLabel.textContent = `${Math.round(zoom * 100)}%`
  }
}

// ---------------------------------------------------------------- notice bar

export class NoticeBar {
  readonly el = h('div.notice-bar', { hidden: true, role: 'status' })

  show(text: string, actions: { label: string; run: () => void }[] = []): void {
    this.el.replaceChildren(
      h('span.notice-icon', {}, 'ⓘ'),
      h('span.notice-text', {}, text),
      ...actions.map((a) =>
        h('button.notice-action', { type: 'button', onclick: () => (this.hide(), a.run()) }, a.label)
      ),
      h('button.notice-close', { type: 'button', title: 'Dismiss', onclick: () => this.hide() }, '×')
    )
    this.el.hidden = false
  }

  hide(): void {
    this.el.hidden = true
  }
}

// ---------------------------------------------------------------- modal dialogs

export interface Field {
  name: string
  label: string
  value?: string
  placeholder?: string
}

/** Word-style modal with text fields. Resolves to the values, or null when cancelled. */
export function promptDialog(
  title: string,
  fields: Field[],
  okLabel = 'OK',
  extra?: { label: string; value: string }
): Promise<Record<string, string> | 'extra' | null> {
  return new Promise((resolve) => {
    const inputs = fields.map((f) =>
      h('input', { type: 'text', name: f.name, value: f.value ?? '', placeholder: f.placeholder ?? '' })
    )
    const done = (v: Record<string, string> | 'extra' | null) => {
      backdrop.remove()
      resolve(v)
    }
    const submit = () => done(Object.fromEntries(inputs.map((i) => [i.name, i.value])))
    const form = h(
      'form.modal',
      { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', {}, title),
      ...fields.map((f, i) => h('label.field', {}, h('span', {}, f.label), inputs[i])),
      h(
        'div.modal-actions',
        {},
        extra ? h('button', { type: 'button', onclick: () => done('extra') }, extra.label) : null,
        h('button', { type: 'button', onclick: () => done(null) }, 'Cancel'),
        h('button.primary', { type: 'submit' }, okLabel)
      )
    )
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      submit()
    })
    form.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') done(null)
    })
    const backdrop = h('div.modal-backdrop', {}, form)
    backdrop.addEventListener('mousedown', (e) => e.target === backdrop && done(null))
    document.body.append(backdrop)
    ;(inputs.find((i) => !i.value) ?? inputs[0])?.focus()
  })
}

export function infoDialog(title: string, rows: [string, string][]): void {
  const close = () => backdrop.remove()
  const ok = h('button.primary', { type: 'button', onclick: close }, 'Close')
  const backdrop = h(
    'div.modal-backdrop',
    {},
    h(
      'div.modal',
      { role: 'dialog', 'aria-modal': 'true' },
      h('h2', {}, title),
      h(
        'table.info-table',
        {},
        ...rows.map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', { style: 'text-align:right;padding-left:24px' }, v)))
      ),
      h('div.modal-actions', {}, ok)
    )
  )
  backdrop.addEventListener('keydown', (e) => e.key === 'Escape' && close())
  document.body.append(backdrop)
  ok.focus()
}

// ---------------------------------------------------------------- backstage (File tab)

export interface BackstageActions {
  newDocument(): void
  open(): void
  openRecent(path: string): void
  save(): void
  saveAs(): void
  reload(): void
  /** The content of File > Print (preview and settings); `close` leaves the backstage. */
  printPage(close: () => void): HTMLElement
  exportPdf(): void
  exportHtml(): void
  close(): void
  recent(): Promise<string[]>
  docInfo(): { title: string; path: string | null }
  reveal(path: string): void
  appVersion(): Promise<string>
  /** Open the About dialog (MDwrite's license) or the third-party licenses list over the backstage. */
  about(): void
  thirdPartyLicenses(): void
}

export class Backstage {
  readonly el: HTMLDivElement
  private content = h('section.backstage-content')
  private items = new Map<string, HTMLButtonElement>()

  constructor(private a: BackstageActions) {
    const nav = h('nav.backstage-nav', {})
    nav.append(h('button.backstage-back', { type: 'button', title: 'Back (Esc)', onclick: () => this.hide() }, icon(ArrowLeft, 20)))
    const item = (id: string, label: string, fn: () => void) => {
      const b = h('button.backstage-item', { type: 'button', onclick: fn }, label)
      this.items.set(id, b)
      nav.append(b)
    }
    item('home', 'Home', () => this.page('home'))
    item('new', 'New', () => this.act(a.newDocument))
    item('open', 'Open', () => this.page('open'))
    nav.append(h('hr.backstage-sep'))
    item('info', 'Info', () => this.page('info'))
    item('save', 'Save', () => this.act(a.save))
    item('saveAs', 'Save As', () => this.act(a.saveAs))
    item('reload', 'Reload from Disk', () => this.act(a.reload))
    item('print', 'Print', () => this.page('print'))
    item('export', 'Export', () => this.page('export'))
    nav.append(h('hr.backstage-sep'))
    item('close', 'Close', () => this.act(a.close))
    this.el = h('div.backstage', { hidden: true }, nav, this.content)
    this.el.addEventListener('keydown', (e) => e.key === 'Escape' && this.hide())
  }

  show(page = 'home'): void {
    this.el.hidden = false
    void this.page(page)
    this.el.querySelector<HTMLButtonElement>('.backstage-back')?.focus()
  }

  hide(): void {
    this.el.hidden = true
  }

  private act(fn: () => void): void {
    this.hide()
    fn()
  }

  private card(ic: IconNode, label: string, fn: () => void): HTMLButtonElement {
    return h('button.backstage-card', { type: 'button', onclick: () => this.act(fn) }, icon(ic, 32), h('span', {}, label))
  }

  private async page(id: string): Promise<void> {
    for (const [k, b] of this.items) b.classList.toggle('active', k === id)
    const c = this.content
    if (id === 'home' || id === 'open') {
      const recent = await this.a.recent()
      c.replaceChildren(
        h('h1', {}, id === 'home' ? 'Good to see you' : 'Open'),
        h(
          'div.backstage-cards',
          {},
          this.card(FilePlus, 'Blank document', this.a.newDocument),
          this.card(FileText, 'Browse…', this.a.open)
        ),
        h('h2', {}, 'Recent'),
        recent.length
          ? h(
              'ul.recent-list',
              {},
              ...recent.map((p) =>
                h(
                  'li',
                  {},
                  h(
                    'button.recent-item',
                    { type: 'button', title: p, onclick: () => this.act(() => this.a.openRecent(p)) },
                    h('span.recent-name', {}, p.split(/[\\/]/).pop() ?? p),
                    h('span.recent-path', {}, p)
                  )
                )
              )
            )
          : h('p.backstage-empty', {}, 'Documents you open will appear here.')
      )
    } else if (id === 'info') {
      const info = this.a.docInfo()
      const version = await this.a.appVersion()
      const wide = (label: string, fn: () => void) =>
        h('button.rb.rb-wide', { type: 'button', onclick: fn }, h('span', {}, label))
      c.replaceChildren(
        h('h1', {}, 'Info'),
        h('h2', {}, info.title),
        h('p', {}, info.path ?? 'This document has not been saved yet.'),
        info.path
          ? h('button.rb.rb-wide', { type: 'button', onclick: () => this.a.reveal(info.path!) }, h('span', {}, 'Open file location'))
          : '',
        h('h2', {}, 'About the file format'),
        h(
          'p',
          {},
          'MDwrite saves plain Markdown (CommonMark with GitHub tables, task lists and strikethrough). ' +
            'Fonts, colours, underline, alignment and page layout cannot be stored in Markdown, so MDwrite does not offer them.'
        ),
        h('h2', {}, 'About MDwrite'),
        h(
          'p.backstage-about',
          {},
          `MDwrite version ${version}. ${copyrightLine()}. Free software under the MIT License, ` +
            'built with open-source packages that have their own licenses.'
        ),
        h(
          'div.backstage-buttons',
          {},
          wide('About MDwrite', () => this.a.about()),
          wide('Third-party licenses', () => this.a.thirdPartyLicenses())
        )
      )
    } else if (id === 'print') {
      c.replaceChildren(h('h1', {}, 'Print'), this.a.printPage(() => this.hide()))
    } else if (id === 'export') {
      c.replaceChildren(
        h('h1', {}, 'Export'),
        h(
          'div.backstage-cards',
          {},
          this.card(FileText, 'PDF document', this.a.exportPdf),
          this.card(Globe, 'Web page (HTML)', this.a.exportHtml)
        )
      )
    }
  }
}
