// One open document: its editor, file identity and save state.

import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { pathToAssetUrl, type RepoInfo } from '../../shared/ipc'
import { createEditor, loadMarkdown, type EditorHooks } from './editor/create-editor'
import { parseMarkdown, serializeMarkdown, type SourceInfo } from './markdown'
import { TextSelection } from '@tiptap/pm/state'
import { basename, dirname, fromRepoRoot, isAbsolute, join } from './util/path'
import { h } from './ui/dom'

let untitledCounter = 0

/** Text compared across disk reads: LF line endings, no BOM. */
export function normalizeText(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
}

export interface DocumentInit {
  path: string | null
  markdown: string
  eol?: '\n' | '\r\n'
  bom?: boolean
  /** The git repository the file is in, which `/paths` in the document start from. */
  repo?: RepoInfo | null
  /** Restored from crash recovery: content differs from the file on disk. */
  dirty?: boolean
  title?: string
}

export class DocumentTab {
  readonly id = `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  readonly host: HTMLDivElement
  readonly page: HTMLDivElement
  readonly editor: Editor
  path: string | null
  untitledName: string
  eol: '\n' | '\r\n'
  bom: boolean
  repo: RepoInfo | null
  /**
   * The file's text as MDwrite last read or wrote it (line endings normalised), to tell a real
   * change by another program from MDwrite's own save. Null when unknown (e.g. recovered).
   */
  diskText: string | null
  /** The file changed on disk and the user hasn't decided what to do yet. */
  pendingDisk: { text: string; eol: '\n' | '\r\n' } | null = null
  /** The file was deleted or moved by another program. */
  missingOnDisk = false
  private source: SourceInfo | undefined
  private savedDoc: PMNode
  private forcedDirty: boolean

  constructor(init: DocumentInit, hooks: Omit<EditorHooks, 'resolveImageSrc'>, spellcheck: boolean) {
    this.path = init.path
    this.untitledName = init.title ?? `Document${++untitledCounter}`
    this.eol = init.eol ?? '\n'
    this.bom = init.bom ?? false
    this.repo = init.repo ?? null
    this.page = h('div.page')
    this.host = h('div.editor-host', { 'data-tab': this.id }, this.page)
    this.editor = createEditor(
      this.page,
      { ...hooks, resolveImageSrc: (src) => this.resolveImageSrc(src) },
      spellcheck
    )
    const { doc, source } = loadMarkdown(this.editor, init.markdown)
    this.source = source
    this.savedDoc = doc
    this.forcedDirty = !!init.dirty
    this.diskText = init.path && !init.dirty ? normalizeText(init.markdown) : null
    this.editor.view.dom.classList.toggle('large-doc', init.markdown.length > 200_000)
  }

  get title(): string {
    return this.path ? basename(this.path) : this.untitledName
  }

  get dirty(): boolean {
    return this.forcedDirty || !this.editor.state.doc.eq(this.savedDoc)
  }

  /** True for a fresh, untouched, untitled document (Word replaces it when opening a file). */
  get isPristineUntitled(): boolean {
    return !this.path && !this.dirty && this.editor.state.doc.textContent === '' && this.editor.state.doc.childCount <= 1
  }

  toMarkdown(): string {
    return serializeMarkdown(this.editor.state.doc, { source: this.source })
  }

  /** Call after `markdown` (from toMarkdown(), when the doc was `doc`) was written to `path`. */
  markSaved(path: string, doc: PMNode, markdown: string): void {
    this.path = path
    this.savedDoc = doc
    this.forcedDirty = false
    this.diskText = normalizeText(markdown)
    this.pendingDisk = null
    this.missingOnDisk = false
  }

  /** Mark as unsaved even if the content looks unchanged (e.g. the file on disk differs now). */
  markUnsaved(): void {
    this.forcedDirty = true
  }

  /**
   * Replace the content with `markdown` from disk, as one undoable step (Ctrl+Z brings the
   * previous text back). Untouched blocks keep their source, as when opening a file.
   */
  reloadFrom(markdown: string, eol: '\n' | '\r\n' = this.eol): void {
    this.eol = eol
    const { doc, source } = parseMarkdown(this.editor.schema, markdown)
    const { state } = this.editor
    const tr = state.tr.replaceWith(0, state.doc.content.size, doc.content)
    const sel = Math.min(state.selection.from, tr.doc.content.size)
    tr.setSelection(TextSelection.near(tr.doc.resolve(sel)))
    this.editor.view.dispatch(tr)
    this.source = source
    this.savedDoc = this.editor.state.doc
    this.forcedDirty = false
    this.diskText = normalizeText(markdown)
    this.pendingDisk = null
    this.missingOnDisk = false
    this.editor.view.dom.classList.toggle('large-doc', markdown.length > 200_000)
  }

  get baseDir(): string | null {
    return this.path ? dirname(this.path) : null
  }

  /** Map an image src from the Markdown to something the editor can display. */
  resolveImageSrc(src: string): string {
    const path = this.imagePath(src)
    return path ? pathToAssetUrl(path) : src
  }

  /** Absolute file path for a local image src, or null for web/data images or unresolvable ones. */
  imagePath(src: string): string | null {
    if (!src || /^(https?|data|blob):/i.test(src)) return null
    const local = fromRepoRoot(src, this.repo)
    let decoded = local
    try {
      decoded = decodeURI(local)
    } catch {
      // Keep as written.
    }
    if (/^file:\/\//i.test(decoded)) return decoded.replace(/^file:\/\/\/?/i, '').replace(/^(?=[^a-zA-Z]|[a-zA-Z][^:])/, '/')
    if (isAbsolute(decoded)) return decoded
    return this.baseDir ? join(this.baseDir, decoded) : null
  }

  setSpellcheck(on: boolean): void {
    this.editor.view.dom.setAttribute('spellcheck', String(on))
  }

  destroy(): void {
    this.editor.destroy()
    this.host.remove()
  }
}
