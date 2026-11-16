// Builds the TipTap editor for one document tab.

import { Editor, Extension, InputRule } from '@tiptap/core'
import { Placeholder } from '@tiptap/extensions'
import { EditorState } from '@tiptap/pm/state'
import { Slice, type Node as PMNode } from '@tiptap/pm/model'
import { schemaExtensions } from './schema'
import { FindReplace } from './find-replace'
import { cleanPastedHtml, isCodeEditorHtml, type LostFormatting } from './paste-clean'
import { parseMarkdown, type SourceInfo } from '../markdown'

export interface EditorHooks {
  resolveImageSrc(src: string): string
  onChange(): void
  onSelection(): void
  onPasteLostFormatting(lost: LostFormatting[]): void
  /** Image files dropped or pasted; positions are document positions to insert at. */
  onImageFiles(files: File[], pos: number): void
  /** A picture's resize handle was dragged to a display width (null = actual size). */
  onImageResize(pos: number, width: number | null, node: PMNode): void
  /** Inline math was double-clicked. */
  onEditMath(pos: number, node: PMNode): void
  /** Non-image files dropped on the editor (e.g. .md files to open). */
  onOtherFiles(files: File[]): void
  /** A link was Ctrl+clicked (Cmd+clicked on macOS). */
  onOpenLink(href: string): void
}

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
const linkAt = (target: EventTarget | null) => (target as HTMLElement | null)?.closest?.('a[href]') ?? null

/**
 * Word's link behaviour: hovering a link shows its address and "Ctrl+Click to follow link", and
 * the pointer turns into a hand while Ctrl is held. The hint is a floating element outside the
 * editor, so ProseMirror's DOM isn't touched.
 */
function installLinkHints(): void {
  if ((window as { mdwriteLinkHints?: boolean }).mdwriteLinkHints) return
  ;(window as { mdwriteLinkHints?: boolean }).mdwriteLinkHints = true
  const tip = document.createElement('div')
  tip.className = 'link-tip'
  tip.hidden = true
  document.body.append(tip)
  const setMod = (on: boolean) => document.documentElement.classList.toggle('mod-down', on)
  window.addEventListener('keydown', (e) => setMod(isMac ? e.metaKey : e.ctrlKey))
  window.addEventListener('keyup', (e) => setMod(isMac ? e.metaKey : e.ctrlKey))
  window.addEventListener('blur', () => setMod(false))
  document.addEventListener('mouseover', (e) => {
    const a = linkAt(e.target)
    if (!a || !a.closest('.md-doc')) {
      tip.hidden = true
      return
    }
    tip.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'link-tip-href', textContent: a.getAttribute('href') }),
      Object.assign(document.createElement('div'), { textContent: `${isMac ? 'Cmd' : 'Ctrl'}+Click to follow link` })
    )
    const r = a.getBoundingClientRect()
    tip.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - 320))}px`
    tip.style.top = `${r.bottom + 6}px`
    tip.hidden = false
  })
  document.addEventListener('mousedown', () => (tip.hidden = true))
  document.addEventListener('scroll', () => (tip.hidden = true), true)
}

// Plain-text paste that is clearly Markdown gets parsed (e.g. copied from a .md file).
const MARKDOWN_HINT = /^(#{1,6} |\s*[-*+] \S|\s*\d+[.)] \S|> |```|\|.+\|)|\*\*\S|\[[^\]]+\]\([^)]+\)/m

const WordKeys = Extension.create({
  name: 'wordKeys',
  addInputRules() {
    return [
      // "- [ ] " : the "- " already made a bullet item, so turn that list into a checklist.
      new InputRule({
        find: /^\[([ xX]?)\]\s$/,
        handler: ({ state, range, match, chain }) => {
          const $from = state.doc.resolve(range.from)
          if ($from.depth < 2 || $from.node(-1).type.name !== 'listItem' || $from.index(-1) !== 0) return null
          chain()
            .deleteRange(range)
            .toggleTaskList()
            .updateAttributes('taskItem', { checked: /x/i.test(match[1] ?? '') })
            .run()
        }
      })
    ]
  },
  addKeyboardShortcuts() {
    return {
      // Word keeps Tab inside the document: indent lists, move between cells, else insert a tab.
      Tab: ({ editor }) => {
        if (editor.isActive('table')) return false
        if (editor.can().sinkListItem('listItem')) return editor.commands.sinkListItem('listItem')
        if (editor.can().sinkListItem('taskItem')) return editor.commands.sinkListItem('taskItem')
        if (editor.isActive('codeBlock')) return editor.commands.insertContent('\t')
        return true
      },
      'Shift-Tab': ({ editor }) => {
        if (editor.isActive('table')) return false
        if (editor.can().liftListItem('listItem')) return editor.commands.liftListItem('listItem')
        if (editor.can().liftListItem('taskItem')) return editor.commands.liftListItem('taskItem')
        return true
      },
      // Always leave a selected picture/table and put the caret at the very start/end, like Word.
      // (Chromium otherwise keeps a picture selected, and the next keystroke would replace it.)
      'Mod-Home': ({ editor }) => editor.commands.focus('start'),
      'Mod-End': ({ editor }) => editor.commands.focus('end'),
      'Mod-Shift-n': ({ editor }) => editor.commands.setParagraph(),
      // TipTap's Mod-Shift-s for strikethrough collides with Save As.
      'Mod-Shift-x': ({ editor }) => editor.commands.toggleStrike(),
      'Mod-Shift-l': ({ editor }) => editor.commands.toggleBulletList()
    }
  }
})

export function createEditor(element: HTMLElement, hooks: EditorHooks, spellcheck: boolean): Editor {
  installLinkHints()
  const editor: Editor = new Editor({
    element,
    extensions: [
      ...schemaExtensions({
        resolveImageSrc: (src) => hooks.resolveImageSrc(src),
        onImageResize: (pos, width, node) => hooks.onImageResize(pos, width, node),
        onEditMath: (pos, node) => hooks.onEditMath(pos, node)
      }),
      FindReplace,
      Placeholder.configure({ placeholder: 'Start typing…' }),
      WordKeys
    ],
    editorProps: {
      attributes: { class: 'md-doc', spellcheck: String(spellcheck) },
      transformPastedHTML(html) {
        const result = cleanPastedHtml(html)
        if (result.lost.length) hooks.onPasteLostFormatting(result.lost)
        return result.html
      },
      handlePaste(view, event) {
        const data = event.clipboardData
        if (!data) return false
        const images = Array.from(data.files).filter((f) => f.type.startsWith('image/'))
        if (images.length && !data.getData('text/html')) {
          hooks.onImageFiles(images, view.state.selection.from)
          return true
        }
        // Markdown as plain text, or copied from a code editor (Visual Studio, VS Code...),
        // which adds syntax-coloured HTML that would otherwise paste as one big code block.
        const text = data.getData('text/plain')
        const html = data.getData('text/html')
        if (
          text &&
          MARKDOWN_HINT.test(text) &&
          (!html || isCodeEditorHtml(html)) &&
          !editor.isActive('codeBlock')
        ) {
          const { doc } = parseMarkdown(view.state.schema, text.replace(/\r\n?/g, '\n'))
          const single = doc.childCount === 1 && doc.firstChild!.type.name === 'paragraph'
          const slice = single ? new Slice(doc.firstChild!.content, 0, 0) : new Slice(doc.content, 1, 1)
          view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView())
          return true
        }
        return false
      },
      handleDOMEvents: {
        // Ctrl+click (Cmd+click) follows a link instead of placing the caret, as in Word.
        mousedown: (_view, event) => {
          if (!(isMac ? event.metaKey : event.ctrlKey) || event.button !== 0) return false
          const a = linkAt(event.target)
          if (!a) return false
          event.preventDefault()
          hooks.onOpenLink(a.getAttribute('href') ?? '')
          return true
        },
        click: (_view, event) => {
          if (!(isMac ? event.metaKey : event.ctrlKey) || !linkAt(event.target)) return false
          event.preventDefault()
          return true
        }
      },
      handleDrop(view, event, _slice, moved) {
        if (moved || !event.dataTransfer?.files.length) return false
        const files = Array.from(event.dataTransfer.files)
        const images = files.filter((f) => f.type.startsWith('image/'))
        const others = files.filter((f) => !f.type.startsWith('image/'))
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from
        if (images.length) hooks.onImageFiles(images, pos)
        if (others.length) hooks.onOtherFiles(others)
        event.preventDefault()
        return true
      }
    },
    onUpdate: () => hooks.onChange(),
    onSelectionUpdate: () => hooks.onSelection()
  })
  return editor
}

/**
 * Load Markdown into the editor. The parsed document is installed as-is (not copied
 * through JSON) so its top-level nodes keep their identity for source preservation.
 */
export function loadMarkdown(editor: Editor, markdown: string): { doc: PMNode; source: SourceInfo } {
  const { doc, source } = parseMarkdown(editor.schema, markdown)
  const state = EditorState.create({ doc, plugins: editor.state.plugins })
  editor.view.updateState(state)
  return { doc, source }
}
