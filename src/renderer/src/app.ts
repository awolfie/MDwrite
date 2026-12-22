// Application controller: document tabs, file commands, shortcuts, autosave and recovery.

import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { NodeSelection } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import { pathToAssetUrl, type DiskChange, type MenuCommand, type OpenedFile, type PrintSettings } from '../../shared/ipc'
import { cropRecipe, initialRecipe, isOriginal, rotateRecipe } from './editor/image-recipe'
import { loadBitmap, outputFormat, renderRecipe } from './editor/image-render'
import { cropDialog, sizeDialog } from './ui/picture-dialogs'
import { mathDialog } from './ui/math-dialog'
import { printPage } from './ui/print-page'
import { compareDialog } from './ui/compare-dialog'
import { NavigationPane } from './ui/navigation-pane'
import { renderDiagrams } from './editor/mermaid'
import type { PictureOp } from './ui/ribbon'
import { DocumentTab, normalizeText, type DocumentInit } from './document-tab'
import { renderDocumentHtml, slugify } from './export/document-html'
import type { LostFormatting } from './editor/paste-clean'
import { hadSettings, settings, saveSettings } from './settings'
import { Ribbon } from './ui/ribbon'
import { aboutDialog, licensesDialog, type AboutInfo } from './ui/about-dialog'
import { Backstage, FindBar, NoticeBar, StatusBar, infoDialog, promptDialog } from './ui/panels'
import { debounce, h, toast } from './ui/dom'
import { basename, fromRepoRoot, isAbsolute, join, relativeInside, stripExtension } from './util/path'

const api = window.mdwrite
const isMac = api.platform === 'darwin'
const samePath = (a: string, b: string) =>
  api.platform === 'linux' ? a === b : a.toLowerCase() === b.toLowerCase()

const RECOVERY_DELAY = 3000
const AUTOSAVE_DELAY = 2000
const ZOOM_MIN = 0.1
const ZOOM_MAX = 5

export class App {
  private tabs: DocumentTab[] = []
  private active: DocumentTab | null = null
  private ribbon: Ribbon
  private findBar: FindBar
  private status: StatusBar
  private notice = new NoticeBar()
  private nav = new NavigationPane({ close: () => this.setNavPane(false) })
  private updateNavSoon = debounce(() => this.nav.update(this.active?.editor ?? null), 150)
  private backstage: Backstage
  private workspace = h('main.workspace')
  private tabBar = h('div.doc-tabs', { role: 'tablist' })
  private recoveryTimers = new Map<string, number>()
  private autosaveTimers = new Map<string, number>()
  private recoveryWritten = new Set<string>()
  private lastDirty = new Map<string, boolean>()
  private refreshQueued = false
  private closing = false

  constructor(root: HTMLElement) {
    const editor = () => this.active?.editor ?? null
    this.ribbon = new Ribbon({
      editor,
      openBackstage: () => this.backstage.show(),
      insertLink: () => void this.insertLink(),
      insertImage: () => void this.insertImage(),
      find: () => this.findBar.open(false),
      replace: () => this.findBar.open(true),
      zoomBy: (d) => this.zoomBy(d),
      zoomReset: () => this.setZoom(1),
      setPageView: (on) => this.setPageView(on),
      isPageView: () => settings.pageView,
      toggleTheme: () => this.setTheme(this.isDark() ? 'light' : 'dark'),
      isDark: () => this.isDark(),
      toggleSpellcheck: () => this.setSpellcheck(!settings.spellcheck),
      isSpellcheck: () => settings.spellcheck,
      wordCount: () => this.showWordCount(),
      editPicture: (op) => void this.editPicture(op),
      insertEquation: () => void this.insertEquation(),
      setAutosave: (on) => this.setAutosave(on),
      toggleNavPane: () => this.setNavPane(!settings.navPane),
      isNavPane: () => settings.navPane,
      isAutosave: () => settings.autosave
    })
    this.findBar = new FindBar(editor)
    this.status = new StatusBar({
      setPageView: (on) => this.setPageView(on),
      setZoom: (z) => this.setZoom(z),
      zoomBy: (d) => this.zoomBy(d),
      wordCount: () => this.showWordCount()
    })
    this.backstage = new Backstage({
      newDocument: () => this.newDocument(),
      open: () => void this.open(),
      openRecent: (p) => void this.openPath(p),
      save: () => void this.save(),
      saveAs: () => void this.saveAs(),
      reload: () => void this.reloadFromDisk(),
      printPage: (close) =>
        printPage(
          {
            settings: () => this.printSettings(),
            saveSettings: (s) => saveSettings({ printPaper: s.pageSize, printLandscape: s.landscape }),
            preview: async (s) => {
              if (!this.active) throw new Error('No document is open.')
              return api.printPreview(await this.documentHtml('print', s), this.active.baseDir, s)
            },
            print: (s) => void this.print(s)
          },
          close
        ),
      exportPdf: () => void this.exportPdf(),
      exportHtml: () => void this.exportHtml(),
      close: () => void this.closeTab(this.active),
      recent: () => api.recentGet(),
      docInfo: () => ({ title: this.active?.title ?? '', path: this.active?.path ?? null }),
      reveal: (p) => api.revealInFolder(p),
      appVersion: () => api.appVersion(),
      about: () => void this.showAbout(aboutDialog),
      thirdPartyLicenses: () => void this.showAbout(licensesDialog)
    })
    this.workspace.append(this.findBar.el)
    const body = h('div.body-row', {}, this.nav.el, this.workspace)
    root.append(this.ribbon.el, this.tabBar, this.notice.el, body, this.status.el, this.backstage.el)
  }

  async start(): Promise<void> {
    this.applyTheme()
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.applyTheme())
    this.applyView()
    this.installShortcuts()
    this.installDragDrop()

    api.onMenuCommand((cmd) => void this.handleMenu(cmd))
    api.onDiskChanged((change) => this.onDiskChange(change))
    api.onOpenFiles((files) => this.openFiles(files))
    api.onBeforeClose(() => void this.requestClose())

    const initial = await api.getInitialFiles().catch(() => [])
    if (initial.length) this.openFiles(initial)
    else this.newDocument()
    this.nav.setVisible(settings.navPane)

    const recovered = await api.recoveryList().catch(() => [])
    if (recovered.length) {
      const n = recovered.length
      this.notice.show(
        `MDwrite didn't close properly last time. ${n} unsaved document${n > 1 ? 's were' : ' was'} recovered.`,
        [
          {
            label: 'Open recovered',
            run: async () => {
              for (const r of recovered) {
                const repo = r.path ? await api.repoInfo(r.path).catch(() => null) : null
                this.addTab({ path: r.path, markdown: r.markdown, dirty: true, title: r.title, repo })
                void api.recoveryRemove(r.id)
              }
            }
          },
          { label: 'Discard', run: () => recovered.forEach((r) => void api.recoveryRemove(r.id)) }
        ]
      )
    }
    // Recovered documents matter more; the update note is skipped then.
    await this.announceUpdate(recovered.length === 0)
  }

  /** Once after an update: "MDwrite was updated to 0.2.0" with a link to what's new. */
  private async announceUpdate(show: boolean): Promise<void> {
    const version = await api.appVersion().catch(() => null)
    if (!version || settings.lastVersion === version) return
    // A missing lastVersion with saved settings means the previous version predates this note.
    const updated = settings.lastVersion !== null || hadSettings
    saveSettings({ lastVersion: version })
    if (!show || !updated) return
    this.notice.show(`MDwrite was updated to version ${version}.`, [
      { label: 'What’s new', run: () => api.openExternal(`https://github.com/awolfie/MDwrite/releases/tag/v${version}`) }
    ])
  }

  // ------------------------------------------------------------------ tabs

  private addTab(init: DocumentInit): DocumentTab {
    const tab = new DocumentTab(
      init,
      {
        onChange: () => this.onChange(tab),
        onSelection: () => this.onSelection(tab),
        onPasteLostFormatting: (lost) => this.onPasteLost(lost),
        onImageFiles: (files, pos) => void this.insertImageFiles(tab, files, pos),
        onImageResize: (pos, width, node) => void this.editPicture({ resizeTo: width, pos, node }),
        onEditMath: (pos, node) => void this.editMath(pos, node),
        onOtherFiles: (files) => void this.openDroppedFiles(files),
        onOpenLink: (href) => void this.openLink(href)
      },
      settings.spellcheck
    )
    tab.editor.on('transaction', () => tab === this.active && this.queueRefresh())
    this.tabs.push(tab)
    if (tab.path) {
      // A recovered document differs from its file anyway: what's on disk now is the baseline.
      if (tab.diskText === null) {
        void api.readDisk(tab.path).then((disk) => {
          if (disk !== null && tab.diskText === null) tab.diskText = normalizeText(disk)
        })
      }
      this.syncWatched()
    }
    this.workspace.append(tab.host)
    this.activate(tab)
    if (init.dirty) this.onChange(tab)
    return tab
  }

  private activate(tab: DocumentTab): void {
    this.active = tab
    for (const t of this.tabs) t.host.classList.toggle('active', t === tab)
    this.renderTabBar()
    this.updateTitle()
    this.updateCounts()
    this.findBar.search()
    this.nav.update(tab.editor)
    // A change on disk to this document that arrived while it was in the background.
    if (tab.pendingDisk || tab.missingOnDisk) this.showDiskNotice(tab)
    else if (this.diskNoticeTab && this.diskNoticeTab !== tab) this.hideDiskNotice()
    this.queueRefresh()
    requestAnimationFrame(() => tab.editor.commands.focus())
  }

  private renderTabBar(): void {
    this.tabBar.replaceChildren(
      ...this.tabs.map((t) => {
        const el = h(
          'div.doc-tab',
          { role: 'tab', title: t.path ?? t.title, 'aria-selected': String(t === this.active) },
          h('span.doc-tab-title', {}, t.title),
          h('button.doc-tab-close', { type: 'button', title: 'Close (Ctrl+W)', 'aria-label': `Close ${t.title}` }, '×')
        )
        el.classList.toggle('active', t === this.active)
        el.classList.toggle('dirty', t.dirty)
        el.addEventListener('mousedown', (e) => {
          const target = e.target as HTMLElement
          if (e.button === 1 || target.classList.contains('doc-tab-close')) {
            e.preventDefault()
            void this.closeTab(t)
          } else if (e.button === 0) this.activate(t)
        })
        return el
      }),
      h('button.doc-tab-new', { type: 'button', title: 'New document (Ctrl+N)', onclick: () => this.newDocument() }, '+')
    )
  }

  private async closeTab(tab: DocumentTab | null): Promise<boolean> {
    if (!tab) return true
    if (tab.dirty) {
      this.activate(tab)
      const choice = await api.confirmUnsaved(tab.title)
      if (choice === 'cancel') return false
      if (choice === 'save' && !(await this.save(tab))) return false
    }
    this.clearTimers(tab)
    void api.recoveryRemove(tab.id)
    const i = this.tabs.indexOf(tab)
    this.tabs.splice(i, 1)
    if (this.diskNoticeTab === tab) this.hideDiskNotice()
    tab.destroy()
    this.syncWatched()
    if (!this.closing) {
      if (!this.tabs.length) this.newDocument()
      else if (tab === this.active) this.activate(this.tabs[Math.min(i, this.tabs.length - 1)])
      else this.renderTabBar()
    }
    return true
  }

  private async requestClose(): Promise<void> {
    if (this.closing) return
    this.closing = true
    for (const tab of [...this.tabs]) {
      if (!(await this.closeTab(tab))) {
        this.closing = false
        if (!this.tabs.length) this.newDocument()
        else {
          this.activate(this.active && this.tabs.includes(this.active) ? this.active : this.tabs[0])
        }
        return
      }
    }
    api.closeWindow()
  }

  // ------------------------------------------------------------------ change tracking

  private onChange(tab: DocumentTab): void {
    const dirty = tab.dirty
    if (this.lastDirty.get(tab.id) !== dirty) {
      this.lastDirty.set(tab.id, dirty)
      this.renderTabBar()
      if (tab === this.active) this.updateTitle()
    }
    if (tab === this.active) {
      this.updateCountsSoon()
      this.updateNavSoon()
    }
    this.scheduleRecovery(tab)
    // AutoSave waits while the file on disk was changed or deleted by another program.
    if (settings.autosave && tab.path && dirty && !tab.pendingDisk && !tab.missingOnDisk) {
      window.clearTimeout(this.autosaveTimers.get(tab.id))
      this.autosaveTimers.set(
        tab.id,
        window.setTimeout(() => void this.save(tab, { quiet: true }), AUTOSAVE_DELAY)
      )
    }
  }

  private onSelection(tab: DocumentTab): void {
    if (tab !== this.active) return
    this.updateCountsSoon()
    this.nav.highlight()
  }

  /** View > Navigation Pane. */
  private setNavPane(on: boolean): void {
    saveSettings({ navPane: on })
    this.nav.setVisible(on)
    this.nav.update(this.active?.editor ?? null)
    this.queueRefresh()
  }

  private scheduleRecovery(tab: DocumentTab): void {
    window.clearTimeout(this.recoveryTimers.get(tab.id))
    this.recoveryTimers.set(
      tab.id,
      window.setTimeout(() => {
        if (!this.tabs.includes(tab)) return
        if (tab.dirty) {
          this.recoveryWritten.add(tab.id)
          void api
            .recoveryWrite({ id: tab.id, path: tab.path, title: tab.title, markdown: tab.toMarkdown(), savedAt: Date.now() })
            .catch(() => undefined)
        } else if (this.recoveryWritten.delete(tab.id)) {
          void api.recoveryRemove(tab.id)
        }
      }, RECOVERY_DELAY)
    )
  }

  private clearTimers(tab: DocumentTab): void {
    window.clearTimeout(this.recoveryTimers.get(tab.id))
    window.clearTimeout(this.autosaveTimers.get(tab.id))
  }

  private queueRefresh(): void {
    if (this.refreshQueued) return
    this.refreshQueued = true
    requestAnimationFrame(() => {
      this.refreshQueued = false
      this.ribbon.refresh()
    })
  }

  private updateCountsSoon = debounce(() => this.updateCounts(), 300)

  private countText(editor: Editor, from: number, to: number) {
    const text = editor.state.doc.textBetween(from, to, '\n', ' ')
    let words = 0
    for (const _ of text.matchAll(/\S+/g)) words++
    return { words, chars: text.replace(/\n/g, '').length, charsNoSpaces: text.replace(/\s/g, '').length, text }
  }

  private updateCounts(): void {
    const e = this.active?.editor
    if (!e) return
    const all = this.countText(e, 0, e.state.doc.content.size)
    const { from, to, empty } = e.state.selection
    const sel = empty ? null : this.countText(e, from, to).words
    this.status.setCounts(all.words, all.chars, sel)
  }

  private showWordCount(): void {
    const e = this.active?.editor
    if (!e) return
    const c = this.countText(e, 0, e.state.doc.content.size)
    let paragraphs = 0
    e.state.doc.descendants((n) => {
      if (n.isTextblock && n.textContent.trim()) paragraphs++
    })
    infoDialog('Word Count', [
      ['Words', c.words.toLocaleString()],
      ['Characters (no spaces)', c.charsNoSpaces.toLocaleString()],
      ['Characters (with spaces)', c.chars.toLocaleString()],
      ['Paragraphs', paragraphs.toLocaleString()]
    ])
  }

  private updateTitle(): void {
    const t = this.active
    if (!t) return
    api.setTitle(`${t.title}${t.dirty ? ' •' : ''} - MDwrite`)
    api.setEdited(t.dirty)
  }

  // ------------------------------------------------------------------ file commands

  newDocument(): void {
    this.addTab({ path: null, markdown: '' })
  }

  private async open(): Promise<void> {
    this.openFiles(await api.openDialog())
  }

  private async openPath(path: string): Promise<void> {
    try {
      this.openFiles([await api.readFile(path)])
    } catch (err) {
      void api.showMessage({ type: 'error', message: `Couldn't open ${basename(path)}.`, detail: String(err) })
    }
  }

  /**
   * Ctrl+click on a link. Web and mail links open in the browser / mail app; `#heading` jumps
   * to that heading; links to Markdown files open them here (and jump to `#heading`). Links to
   * any other local file show it in its folder instead of running it, so a document can't
   * start a program.
   */
  private async openLink(href: string): Promise<void> {
    const tab = this.active
    const link = href.trim()
    if (!tab || !link) return
    if (link.startsWith('#')) return this.goToHeading(tab, link.slice(1))
    const windowsPath = /^[a-z]:[\\/]/i.test(link)
    if (!windowsPath && /^[a-z][a-z0-9+.-]*:/i.test(link) && !/^file:/i.test(link)) {
      if (/^(https?|mailto):/i.test(link)) api.openExternal(link)
      else toast(`MDwrite can't open links like ${link}`)
      return
    }
    let [target, fragment] = [fromRepoRoot(link.replace(/[?#].*$/, ''), tab.repo), /#(.*)$/.exec(link)?.[1] ?? '']
    if (/^file:/i.test(target)) target = target.replace(/^file:\/\/(\/(?=[a-z]:))?/i, '')
    try {
      target = decodeURI(target)
    } catch {
      // Not percent-encoded after all: use as written.
    }
    if (!isAbsolute(target)) {
      if (!tab.baseDir) return void toast('Save the document first to open links to files next to it.')
      target = join(tab.baseDir, target)
    }
    if (/\.(md|markdown|mdown|mkd|mkdn)$/i.test(target)) {
      await this.openPath(target)
      if (fragment && this.active && this.active !== tab) this.goToHeading(this.active, fragment)
    } else {
      api.revealInFolder(target)
    }
  }

  /** Put the caret on the heading whose GitHub-style anchor is `anchor`. */
  private goToHeading(tab: DocumentTab, anchor: string): void {
    let wanted = anchor
    try {
      wanted = decodeURIComponent(anchor)
    } catch {
      // keep as written
    }
    wanted = wanted.toLowerCase()
    const used = new Set<string>()
    let found = -1
    tab.editor.state.doc.descendants((node, pos) => {
      if (found >= 0) return false
      if (node.type.name !== 'heading') return true
      const base = slugify(node.textContent)
      if (!base) return false
      let slug = base
      for (let n = 1; used.has(slug); n++) slug = `${base}-${n}`
      used.add(slug)
      if (slug === wanted) found = pos
      return false
    })
    if (found < 0) return void toast(`There's no heading “${anchor}” in this document.`)
    tab.editor.chain().focus().setTextSelection(found + 1).scrollIntoView().run()
  }

  private openFiles(files: OpenedFile[]): void {
    for (const f of files) {
      const existing = this.tabs.find((t) => t.path && samePath(t.path, f.path))
      if (existing) {
        this.activate(existing)
        continue
      }
      const pristine = this.tabs.length === 1 && this.tabs[0].isPristineUntitled ? this.tabs[0] : null
      this.addTab({ path: f.path, markdown: f.content, eol: f.eol, bom: f.bom, repo: f.repo })
      if (pristine) void this.closeTab(pristine)
      void api.recentAdd(f.path)
    }
  }

  private async openDroppedFiles(files: File[]): Promise<void> {
    for (const file of files) {
      const path = api.pathForFile(file)
      if (path && /\.(md|markdown|mdown|mkd|mkdn|txt)$/i.test(path)) await this.openPath(path)
    }
  }

  async save(tab = this.active, opts: { quiet?: boolean } = {}): Promise<boolean> {
    if (!tab) return false
    if (!tab.path) return this.saveAs(tab)
    return this.writeTo(tab, tab.path, opts.quiet)
  }

  async saveAs(tab = this.active): Promise<boolean> {
    if (!tab) return false
    const path = await api.saveAsDialog(tab.path ? basename(tab.path) : `${tab.title}.md`)
    if (!path) return false
    return this.writeTo(tab, path)
  }

  private async writeTo(tab: DocumentTab, path: string, quiet = false): Promise<boolean> {
    // Never silently overwrite changes another program made since MDwrite read or wrote the file.
    if (tab.path && samePath(path, tab.path) && tab.diskText !== null) {
      const disk = await api.readDisk(path).catch(() => null)
      if (disk !== null && normalizeText(disk) !== tab.diskText) {
        tab.pendingDisk = { text: normalizeText(disk), eol: disk.includes('\r\n') ? '\r\n' : '\n' }
        if (quiet) {
          if (tab === this.active) this.showDiskNotice(tab)
          return false
        }
        const choice = await api.showMessage({
          type: 'warning',
          message: `${tab.title} was changed by another program since you opened it.`,
          detail: 'Saving now replaces those changes with your version.',
          buttons: ['Overwrite', 'Compare…', 'Cancel']
        })
        if (choice === 1) await this.compareWithDisk(tab)
        if (choice !== 0) return false
      }
    }
    const doc = tab.editor.state.doc
    const markdown = tab.toMarkdown()
    try {
      await api.writeFile(path, markdown, { eol: tab.eol, bom: tab.bom })
    } catch (err) {
      void api.showMessage({ type: 'error', message: `Couldn't save ${basename(path)}.`, detail: String(err) })
      return false
    }
    const renamed = tab.path !== path
    tab.markSaved(path, doc, markdown)
    if (this.diskNoticeTab === tab) this.hideDiskNotice()
    if (renamed) this.syncWatched()
    window.clearTimeout(this.autosaveTimers.get(tab.id))
    if (this.recoveryWritten.delete(tab.id)) void api.recoveryRemove(tab.id)
    if (renamed) void api.recentAdd(path)
    this.lastDirty.set(tab.id, tab.dirty)
    this.renderTabBar()
    this.updateTitle()
    if (!quiet) toast(`Saved ${tab.title}`)
    if (renamed) tab.repo = await api.repoInfo(path).catch(() => null)
    return true
  }

  // ------------------------------------------------------------------ changes by other programs

  private diskNoticeTab: DocumentTab | null = null

  /** Tell the main process which files to watch: the open documents saved to disk. */
  private syncWatched(): void {
    api.watchFiles(this.tabs.flatMap((t) => (t.path ? [t.path] : [])))
  }

  /**
   * A watched file changed (or vanished). MDwrite's own saves arrive here too and are ignored:
   * the text equals what was written.
   */
  private onDiskChange({ path, content }: DiskChange): void {
    const tab = this.tabs.find((t) => t.path && samePath(t.path, path))
    if (!tab) return
    if (content === null) {
      if (tab.missingOnDisk) return
      tab.missingOnDisk = true
      tab.markUnsaved()
      this.onChange(tab)
    } else {
      const disk = content
      const text = normalizeText(disk)
      const wasMissing = tab.missingOnDisk
      tab.missingOnDisk = false
      if (text === tab.diskText) {
        // Back to what MDwrite knows (e.g. the other program undid its change).
        if (tab.pendingDisk || wasMissing) {
          tab.pendingDisk = null
          if (this.diskNoticeTab === tab) this.hideDiskNotice()
        }
        return
      }
      if (tab.pendingDisk?.text === text) return
      tab.pendingDisk = { text, eol: disk.includes('\r\n') ? '\r\n' : '\n' }
    }
    if (tab === this.active) this.showDiskNotice(tab)
  }

  private showDiskNotice(tab: DocumentTab): void {
    const name = tab.title
    if (tab.missingOnDisk) {
      this.notice.show(`${name} was deleted or moved by another program. Your text is still open here; save it to keep it.`, [
        { label: 'Save', run: () => void this.save(tab) },
        { label: 'Save As…', run: () => void this.saveAs(tab) }
      ])
    } else if (!tab.pendingDisk) {
      return
    } else if (!tab.dirty) {
      this.notice.show(`${name} was changed by another program.`, [
        { label: 'Reload', run: () => this.reloadTab(tab) },
        { label: 'Keep this version', run: () => this.keepMine(tab) }
      ])
    } else {
      this.notice.show(`${name} was changed by another program, and you have unsaved changes here.`, [
        { label: 'Compare…', run: () => void this.compareWithDisk(tab) },
        { label: 'Reload theirs', run: () => this.reloadTab(tab) },
        { label: 'Keep mine', run: () => this.keepMine(tab) }
      ])
    }
    this.diskNoticeTab = tab
  }

  private hideDiskNotice(): void {
    this.diskNoticeTab = null
    this.notice.hide()
  }

  /** Load the version on disk (undoable: Ctrl+Z brings back what was there). */
  private reloadTab(tab: DocumentTab, disk = tab.pendingDisk): void {
    if (!disk) return
    tab.reloadFrom(disk.text, disk.eol)
    if (this.recoveryWritten.delete(tab.id)) void api.recoveryRemove(tab.id)
    if (this.diskNoticeTab === tab) this.hideDiskNotice()
    this.onChange(tab)
    toast(`Reloaded ${tab.title}`)
  }

  /** Keep the text in MDwrite; it's marked unsaved because the file on disk now differs. */
  private keepMine(tab: DocumentTab): void {
    if (!tab.pendingDisk) return
    tab.diskText = tab.pendingDisk.text
    tab.pendingDisk = null
    tab.markUnsaved()
    if (this.diskNoticeTab === tab) this.hideDiskNotice()
    this.onChange(tab)
  }

  /** Show the differences, then keep mine, reload theirs, or save mine as a copy and reload. */
  private async compareWithDisk(tab: DocumentTab): Promise<void> {
    if (!tab.path) return
    if (!tab.pendingDisk) {
      const disk = await api.readDisk(tab.path).catch(() => null)
      if (disk === null) return void toast(`${tab.title} isn’t on disk anymore.`)
      tab.pendingDisk = { text: normalizeText(disk), eol: disk.includes('\r\n') ? '\r\n' : '\n' }
    }
    const pending = tab.pendingDisk
    const mine = tab.toMarkdown()
    const choice = await compareDialog(tab.title, pending.text, mine)
    if (choice === 'keep') this.keepMine(tab)
    else if (choice === 'reload') this.reloadTab(tab, pending)
    else if (choice === 'copy') {
      const copy = await api.saveAsDialog(`${stripExtension(tab.title)} (my version).md`)
      if (!copy) return
      try {
        await api.writeFile(copy, mine, { eol: tab.eol, bom: tab.bom })
      } catch (err) {
        return void api.showMessage({ type: 'error', message: `Couldn’t save ${basename(copy)}.`, detail: String(err) })
      }
      this.reloadTab(tab, pending)
      await this.openPath(copy)
    } else if (tab === this.active) {
      this.showDiskNotice(tab)
    }
  }

  /** File > Reload from Disk. */
  private async reloadFromDisk(tab = this.active): Promise<void> {
    if (!tab) return
    if (!tab.path) return void toast('This document hasn’t been saved to a file yet.')
    const disk = await api.readDisk(tab.path).catch(() => null)
    if (disk === null) return void toast(`${tab.title} isn’t on disk anymore.`)
    if (tab.dirty) {
      const choice = await api.showMessage({
        type: 'question',
        message: `Reload ${tab.title} from disk?`,
        detail: 'Your unsaved changes are replaced by the version on disk. Undo (Ctrl+Z) brings them back.',
        buttons: ['Reload', 'Cancel']
      })
      if (choice !== 0) return
    }
    this.reloadTab(tab, { text: normalizeText(disk), eol: disk.includes('\r\n') ? '\r\n' : '\n' })
  }

  private exportName(ext: string): string {
    return `${stripExtension(this.active?.title ?? 'Document')}.${ext}`
  }

  /** Paper and orientation from File > Print (Letter in North America and a few others, else A4). */
  private printSettings(): PrintSettings {
    const letter = /^en-(US|CA)|^es-(MX|CO|VE|CL)|^fil/i.test(navigator.language)
    return { pageSize: settings.printPaper ?? (letter ? 'Letter' : 'A4'), landscape: settings.printLandscape }
  }

  private async documentHtml(mode: 'export' | 'print', page = this.printSettings()): Promise<string> {
    const t = this.active!
    // The export/print window runs no scripts, so Mermaid diagrams go in as SVG.
    const sources: string[] = []
    t.editor.state.doc.descendants((n) => {
      if (n.type.name === 'codeBlock' && n.attrs.language === 'mermaid') sources.push(n.textContent)
    })
    const diagrams = sources.length ? await renderDiagrams(sources) : undefined
    return renderDocumentHtml(t.toMarkdown(), {
      title: stripExtension(t.title),
      mode,
      baseDir: t.baseDir,
      repo: t.repo,
      pageSize: mode === 'print' ? (page.pageSize.toLowerCase() as 'letter' | 'a4' | 'legal') : 'auto',
      landscape: mode === 'print' && page.landscape,
      diagrams
    })
  }

  /** The Print button on File > Print: opens the system print dialog. */
  private async print(page = this.printSettings()): Promise<void> {
    if (!this.active) return
    try {
      await api.print(await this.documentHtml('print', page), this.active.baseDir, page)
    } catch (err) {
      void api.showMessage({ type: 'error', message: 'Printing failed.', detail: String(err) })
    }
  }

  private async exportPdf(): Promise<void> {
    if (!this.active) return
    try {
      const page = this.printSettings()
      const p = await api.exportPdf(this.exportName('pdf'), await this.documentHtml('print', page), this.active.baseDir, page)
      if (p) toast(`Exported ${basename(p)}`)
    } catch (err) {
      void api.showMessage({ type: 'error', message: 'PDF export failed.', detail: String(err) })
    }
  }

  private async exportHtml(): Promise<void> {
    if (!this.active) return
    try {
      const p = await api.exportHtml(this.exportName('html'), await this.documentHtml('export'))
      if (p) toast(`Exported ${basename(p)}`)
    } catch (err) {
      void api.showMessage({ type: 'error', message: 'HTML export failed.', detail: String(err) })
    }
  }

  // ------------------------------------------------------------------ inserting

  private async insertLink(): Promise<void> {
    const e = this.active?.editor
    if (!e) return
    if (e.isActive('link')) e.commands.extendMarkRange('link')
    const { from, to, empty } = e.state.selection
    const text = e.state.doc.textBetween(from, to, ' ')
    const href = (e.getAttributes('link').href as string | undefined) ?? ''
    const result = await promptDialog(
      href ? 'Edit Link' : 'Insert Link',
      [
        { name: 'text', label: 'Text to display', value: text },
        { name: 'href', label: 'Address', value: href, placeholder: 'https://' }
      ],
      'OK',
      href ? { label: 'Remove Link', value: 'remove' } : undefined
    )
    if (result === null) return void e.commands.focus()
    if (result === 'extra') return void e.chain().focus().extendMarkRange('link').unsetLink().run()
    let url = result.href.trim()
    if (!url) return void e.commands.focus()
    if (/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(url)) url = `mailto:${url}`
    else if (/^www\./i.test(url)) url = `https://${url}`
    const label = result.text || url
    if (empty || label !== text) {
      e.chain()
        .focus()
        .insertContentAt({ from, to }, { type: 'text', text: label, marks: [{ type: 'link', attrs: { href: url } }] })
        .run()
    } else {
      e.chain().focus().setLink({ href: url }).run()
    }
  }

  private async insertImage(): Promise<void> {
    const tab = this.active
    if (!tab) return
    const path = await api.pickImage()
    if (!path) return
    const src = await api.importImageFile(tab.path, path)
    tab.editor.chain().focus().setImage({ src, alt: stripExtension(basename(path)) }).run()
  }

  private async insertImageFiles(tab: DocumentTab, files: File[], pos: number): Promise<void> {
    for (const file of files) {
      let src: string
      const path = api.pathForFile(file)
      if (path) {
        src = await api.importImageFile(tab.path, path)
      } else {
        // Clipboard image (e.g. a screenshot): it has to be stored next to the document.
        if (!tab.path) {
          const choice = await api.showMessage({
            type: 'question',
            message: 'Save the document to paste pictures',
            detail: 'Markdown files reference pictures stored next to them, so MDwrite needs to know where the document lives first.',
            buttons: ['Save As…', 'Cancel']
          })
          if (choice !== 0 || !(await this.saveAs(tab))) return
        }
        const ext = (file.type.split('/')[1] ?? 'png').replace('jpeg', 'jpg').replace(/\W.*$/, '')
        const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
        const bytes = new Uint8Array(await file.arrayBuffer())
        src = await api.saveImageBytes(tab.path!, `pasted-${stamp}.${ext}`, bytes)
      }
      const alt = path ? stripExtension(basename(path)) : ''
      tab.editor.chain().focus().insertContentAt(pos, { type: 'image', attrs: { src, alt: alt || null } }).run()
      pos = tab.editor.state.selection.to
    }
  }

  /**
   * Insert > Equation. On an empty line: a display equation (`$$` block, source shown with a
   * live preview). Elsewhere: an inline equation (`$…$`) edited in a dialog.
   */
  private async insertEquation(): Promise<void> {
    const editor = this.active?.editor
    if (!editor) return
    const { $from, empty } = editor.state.selection
    if (empty && $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0) {
      editor.chain().focus().setNode('codeBlock', { language: 'math', mathDelimiter: '$$' }).run()
      return
    }
    const selected = empty ? '' : editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, ' ')
    const latex = await mathDialog(selected)
    if (!latex) {
      editor.commands.focus()
      return
    }
    editor.chain().focus().insertContent({ type: 'mathInline', attrs: { latex } }).run()
  }

  /** Double-clicked inline equation: edit its LaTeX (empty removes it). */
  private async editMath(pos: number, node: PMNode): Promise<void> {
    const editor = this.active?.editor
    if (!editor) return
    const latex = await mathDialog(node.attrs.latex)
    if (latex === null) {
      editor.commands.focus()
      return
    }
    const current = editor.state.doc.nodeAt(pos)
    if (current?.type.name !== 'mathInline') return
    const tr = latex ? editor.state.tr.setNodeMarkup(pos, null, { latex }) : editor.state.tr.delete(pos, pos + 1)
    editor.view.dispatch(tr)
    editor.commands.focus()
  }

  /**
   * Picture Format commands. Edits are non-destructive: the original stays in its folder,
   * each edit writes a new `<name>-edit-<n>` file rendered from the original plus a recipe
   * (stored in `.mdwrite/`), and the document is pointed at it. Ctrl+Z points it back.
   */
  private async editPicture(op: PictureOp | { resizeTo: number | null; pos: number; node: PMNode }): Promise<void> {
    const tab = this.active
    if (!tab) return
    const e = tab.editor
    let pos: number
    let node: PMNode
    if (typeof op === 'object') {
      ;({ pos, node } = op)
    } else {
      const sel = e.state.selection
      if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'image') return
      pos = sel.from
      node = sel.node
    }

    const setAttrs = (attrs: Record<string, unknown>) => {
      if (e.state.doc.nodeAt(pos) !== node) return toast('The document changed while editing the picture. Try again.')
      e.chain()
        .focus()
        .command(({ tr }) => {
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs })
          tr.setSelection(NodeSelection.create(tr.doc, pos))
          // Each picture edit is its own undo step, however quickly they follow each other.
          closeHistory(tr)
          return true
        })
        .run()
    }

    // Resizing only changes the size the picture is shown at (written as <img width>); the
    // file keeps its full resolution, so text in screenshots stays sharp.
    if (typeof op === 'object') return setAttrs({ width: op.resizeTo, height: null })
    if (op === 'size') {
      const img = (e.view.nodeDOM(pos) as HTMLElement | null)?.querySelector('img')
      if (!img?.naturalWidth) return void toast('The picture hasn’t loaded yet.')
      const actual = { width: img.naturalWidth, height: img.naturalHeight }
      const shown: number = node.attrs.width ?? actual.width
      const width = await sizeDialog({ width: shown, height: Math.round((shown * actual.height) / actual.width) }, actual)
      if (width) setAttrs({ width: width === actual.width ? null : width, height: null })
      return
    }

    if (op === 'altText') {
      const r = await promptDialog('Alt Text', [
        { name: 'alt', label: 'Describe this picture for people who can’t see it', value: node.attrs.alt ?? '' }
      ])
      if (r && r !== 'extra') setAttrs({ alt: r.alt.trim() || null })
      return
    }

    const imagePath = tab.imagePath(node.attrs.src ?? '')
    if (!imagePath) return void toast('Only pictures stored on this computer can be edited.')
    const format = outputFormat(imagePath)
    if (!format) return void toast('GIF and SVG pictures can’t be edited without losing animation or quality.')
    if (!tab.path) {
      const choice = await api.showMessage({
        type: 'question',
        message: 'Save the document to edit pictures',
        detail: 'Edited pictures are stored next to the document, so MDwrite needs to know where it lives first.',
        buttons: ['Save As…', 'Cancel']
      })
      if (choice !== 0 || !(await this.saveAs(tab))) return
    }
    const docDir = tab.baseDir!

    try {
      const info = await api.imageEditInfo(imagePath)
      let originalPath = info.originalPath
      // Keep originals with the document: copy one from elsewhere into images/ first.
      if (relativeInside(docDir, originalPath) === null) {
        originalPath = join(docDir, await api.importImageFile(tab.path!, originalPath))
      }
      const bitmap = await loadBitmap(pathToAssetUrl(originalPath))
      try {
        const natural = { width: bitmap.width, height: bitmap.height }
        let recipe = info.recipe ?? initialRecipe(basename(originalPath), natural)
        // A picture shown at a set width keeps its size on the page: rotating shows it at what
        // was its height, cropping by the part kept. Reset goes back to actual size.
        const shownWidth: number | null = node.attrs.width
        let width = shownWidth
        if (op === 'reset') width = null
        else if (shownWidth && (op === 'rotateLeft' || op === 'rotateRight')) width = Math.round((shownWidth * recipe.height) / recipe.width)
        if (op === 'reset') recipe = initialRecipe(basename(originalPath), natural)
        else if (op === 'rotateLeft' || op === 'rotateRight') recipe = rotateRecipe(recipe, natural, op === 'rotateLeft' ? 'left' : 'right')
        else if (op === 'crop') {
          const frame = await cropDialog(pathToAssetUrl(imagePath), { width: recipe.width, height: recipe.height })
          if (!frame) return
          recipe = cropRecipe(recipe, natural, frame)
          if (shownWidth) width = Math.max(1, Math.round(shownWidth * frame.width))
        }

        let src: string
        if (isOriginal(recipe, natural)) {
          src = relativeInside(docDir, originalPath)!
        } else {
          const bytes = await renderRecipe(bitmap, recipe, format)
          src = await api.saveEditedImage(tab.path!, originalPath, bytes, format.ext, recipe)
        }
        setAttrs({ src, width, height: null })
      } finally {
        bitmap.close()
      }
    } catch (err) {
      void api.showMessage({ type: 'error', message: 'The picture couldn’t be edited.', detail: String(err) })
    }
  }

  private lostNoticeShown = 0

  private onPasteLost(lost: LostFormatting[]): void {
    // Like Word's paste notice, but only once in a while so repeated pastes don't nag.
    if (Date.now() - this.lostNoticeShown < 15000) return
    this.lostNoticeShown = Date.now()
    this.notice.show(
      `Some formatting can't be stored in Markdown and was removed: ${lost.join(', ')}. Text, headings, lists, links, tables and bold/italic were kept.`
    )
  }

  // ------------------------------------------------------------------ view

  private zoomBy(delta: number): void {
    this.setZoom(Math.round((settings.zoom + delta) * 10) / 10)
  }

  private setZoom(z: number): void {
    saveSettings({ zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) })
    this.applyView()
  }

  private setPageView(on: boolean): void {
    saveSettings({ pageView: on })
    this.applyView()
  }

  private applyView(): void {
    this.workspace.classList.toggle('web-view', !settings.pageView)
    this.workspace.style.setProperty('--zoom', String(settings.zoom))
    this.status.setView(settings.pageView, settings.zoom)
    this.queueRefresh()
  }

  private isDark(): boolean {
    return document.documentElement.dataset.theme === 'dark'
  }

  private setTheme(theme: 'light' | 'dark'): void {
    saveSettings({ theme })
    this.applyTheme()
  }

  private applyTheme(): void {
    const dark = settings.theme === 'dark' || (settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    this.queueRefresh()
  }

  private setSpellcheck(on: boolean): void {
    saveSettings({ spellcheck: on })
    for (const t of this.tabs) t.setSpellcheck(on)
    this.queueRefresh()
  }

  private setAutosave(on: boolean): void {
    saveSettings({ autosave: on })
    if (on) for (const t of this.tabs) if (t.path && t.dirty) void this.save(t, { quiet: true })
    toast(on ? 'AutoSave is on: changes are saved to the file as you type' : 'AutoSave is off')
  }

  // ------------------------------------------------------------------ shortcuts & menu

  private installShortcuts(): void {
    window.addEventListener(
      'keydown',
      (e) => {
        const mod = isMac ? e.metaKey : e.ctrlKey
        const key = e.key.toLowerCase()
        let cmd: MenuCommand | 'link' | 'underline' | 'nextTab' | 'prevTab' | null = null
        if (e.key === 'F12') cmd = 'saveAs'
        // Esc closes the File tab, unless it closes a dialog open on top of it.
        else if (e.key === 'Escape' && !this.backstage.el.hidden && !document.querySelector('.modal-backdrop')) {
          this.backstage.hide()
          e.preventDefault()
          return
        } else if (mod && !e.altKey) {
          if (key === 'n' && !e.shiftKey) cmd = 'new'
          else if (key === 'o') cmd = 'open'
          else if (key === 's') cmd = e.shiftKey ? 'saveAs' : 'save'
          else if (key === 'p') cmd = 'print'
          else if (key === 'f') cmd = 'find'
          else if (key === 'h' && !isMac) cmd = 'replace'
          else if (key === 'k') cmd = 'link'
          else if (key === 'w') cmd = 'close'
          else if (key === 'u' && !e.shiftKey) cmd = 'underline'
          else if (key === '=' || key === '+') cmd = 'zoomIn'
          else if (key === '-') cmd = 'zoomOut'
          else if (key === '0') cmd = 'zoomReset'
          else if (key === 'tab') cmd = e.shiftKey ? 'prevTab' : 'nextTab'
        } else if (mod && e.altKey && isMac && key === 'f') cmd = 'replace'
        if (!cmd) return
        e.preventDefault()
        e.stopPropagation()
        if (cmd === 'link') void this.insertLink()
        else if (cmd === 'underline') toast("Underline can't be saved in Markdown. Try Bold or Italic instead.")
        else if (cmd === 'nextTab' || cmd === 'prevTab') this.cycleTab(cmd === 'nextTab' ? 1 : -1)
        else void this.handleMenu(cmd)
      },
      true
    )
    this.workspace.addEventListener(
      'wheel',
      (e) => {
        if (!(isMac ? e.metaKey : e.ctrlKey)) return
        e.preventDefault()
        this.zoomBy(e.deltaY < 0 ? 0.1 : -0.1)
      },
      { passive: false }
    )
  }

  private cycleTab(dir: number): void {
    if (this.tabs.length < 2 || !this.active) return
    const i = this.tabs.indexOf(this.active)
    this.activate(this.tabs[(i + dir + this.tabs.length) % this.tabs.length])
  }

  private installDragDrop(): void {
    // Files dropped outside the editor (tab bar, ribbon, empty canvas) are opened.
    window.addEventListener('dragover', (e) => e.preventDefault())
    window.addEventListener('drop', (e) => {
      e.preventDefault()
      if (e.dataTransfer?.files.length) void this.openDroppedFiles(Array.from(e.dataTransfer.files))
    })
  }

  private async handleMenu(cmd: MenuCommand): Promise<void> {
    const e = this.active?.editor
    if (cmd.startsWith('openRecent:')) return this.openPath(cmd.slice('openRecent:'.length))
    switch (cmd) {
      case 'new':
        return this.newDocument()
      case 'open':
        return this.open()
      case 'save':
        return void (await this.save())
      case 'saveAs':
        return void (await this.saveAs())
      case 'reload':
        return void (await this.reloadFromDisk())
      case 'close':
        return void (await this.closeTab(this.active))
      case 'print':
        // Like Word, Ctrl+P opens File > Print with its preview.
        return this.backstage.show('print')
      case 'exportPdf':
        return this.exportPdf()
      case 'exportHtml':
        return this.exportHtml()
      case 'undo':
        return void e?.chain().focus().undo().run()
      case 'redo':
        return void e?.chain().focus().redo().run()
      case 'find':
        return this.findBar.open(false)
      case 'replace':
        return this.findBar.open(true)
      case 'zoomIn':
        return this.zoomBy(0.1)
      case 'zoomOut':
        return this.zoomBy(-0.1)
      case 'zoomReset':
        return this.setZoom(1)
      case 'toggleTheme':
        return this.setTheme(this.isDark() ? 'light' : 'dark')
      case 'togglePageView':
        return this.setPageView(!settings.pageView)
      case 'about':
        return void this.showAbout(aboutDialog)
    }
  }

  /** Help > About, or the buttons on File > Info. */
  private async showAbout(show: (info: AboutInfo) => void): Promise<void> {
    const version = await api.appVersion()
    show({ version, platform: api.platform, openExternal: (url) => api.openExternal(url) })
  }
}
