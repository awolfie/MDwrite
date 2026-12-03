// The document model. Every node and mark here has a Markdown representation;
// formatting that Markdown cannot store (underline, fonts, colours, alignment...)
// is deliberately absent so it can never be created in the editor.
//
// This module must stay importable without a DOM: the Markdown tests build the
// schema in plain Node with `getSchema(schemaExtensions())`.

import { Extension, InputRule, Mark, Node, mergeAttributes, type AnyExtension } from '@tiptap/core'
import { isAlertType, type AlertType } from '../markdown/alerts'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Code from '@tiptap/extension-code'
import katex from 'katex'
import { PreviewCodeBlock } from './code-block-view'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, TextSelection } from '@tiptap/pm/state'
import { previewHasContent, renderHtmlPreview } from './html-preview'
import { CellCheckbox, TableCellTyping } from './cell-checkbox'

/** Raw HTML block from the source file, kept verbatim. */
export const HtmlBlock = Node.create({
  name: 'htmlBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return { html: { default: '' } }
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-type="html-block"]',
        getAttrs: (el) => ({ html: (el as HTMLElement).getAttribute('data-html') ?? '' })
      }
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'html-block',
        'data-html': node.attrs.html,
        class: 'md-raw md-raw-block',
        title: 'Raw HTML (kept as-is in the Markdown file)'
      }),
      node.attrs.html
    ]
  }
})

/** Inline raw HTML tag such as `<kbd>` or `</span>`, kept verbatim. */
export const HtmlInline = Node.create({
  name: 'htmlInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { html: { default: '' } }
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-type="html-inline"]',
        getAttrs: (el) => ({ html: (el as HTMLElement).getAttribute('data-html') ?? '' })
      }
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'html-inline',
        'data-html': node.attrs.html,
        class: 'md-raw md-raw-inline',
        title: 'Raw HTML (kept as-is in the Markdown file)'
      }),
      node.attrs.html
    ]
  }
})

// Markdown has no syntax for these, but GitHub renders the HTML tags, so files use them.
// Written back as `<sub>…</sub>`, `<sup>…</sup>` and `<kbd>…</kbd>`.
export const Subscript = Mark.create({
  name: 'subscript',
  excludes: 'superscript',
  parseHTML: () => [{ tag: 'sub' }],
  renderHTML: ({ HTMLAttributes }) => ['sub', HTMLAttributes, 0],
  addKeyboardShortcuts() {
    return { 'Mod-,': () => this.editor.commands.toggleMark(this.name) }
  }
})

export const Superscript = Mark.create({
  name: 'superscript',
  excludes: 'subscript',
  parseHTML: () => [{ tag: 'sup' }],
  renderHTML: ({ HTMLAttributes }) => ['sup', HTMLAttributes, 0],
  addKeyboardShortcuts() {
    return { 'Mod-.': () => this.editor.commands.toggleMark(this.name) }
  }
})

export const Kbd = Mark.create({
  name: 'kbd',
  parseHTML: () => [{ tag: 'kbd' }],
  renderHTML: ({ HTMLAttributes }) => ['kbd', HTMLAttributes, 0]
})

/** Inline math `$…$` (GitHub syntax), shown with KaTeX. Double-click to edit the LaTeX. */
export const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { latex: { default: '' } }
  },
  parseHTML() {
    return [{ tag: 'span[data-math]', getAttrs: (el) => ({ latex: (el as HTMLElement).dataset.math ?? '' }) }]
  },
  renderHTML({ node }) {
    return ['span', { 'data-math': node.attrs.latex, class: 'md-math' }, node.attrs.latex]
  },
  addInputRules() {
    // Typing the closing `$` of `$x^2$` makes an equation. Like GitHub, `$` must hug the
    // content on both sides, so "costs $5 and $10" stays text.
    return [
      new InputRule({
        find: /(^|[^$\\])\$([^\s$](?:[^$]*[^\s$\\])?)\$$/,
        handler: ({ state, range, match }) => {
          const from = range.from + match[1].length
          state.tr.replaceWith(from, range.to, this.type.create({ latex: match[2] }))
        }
      })
    ]
  }
})

function mathInlineView(
  initial: PMNode,
  getPos: (() => number | undefined) | boolean,
  onEdit: SchemaOptions['onEditMath']
) {
  const dom = document.createElement('span')
  dom.className = 'md-math'
  dom.title = 'Equation: double-click to edit'
  const render = (node: PMNode) => {
    dom.dataset.math = node.attrs.latex
    katex.render(node.attrs.latex || '\\square', dom, { throwOnError: false })
  }
  render(initial)
  let current = initial
  dom.addEventListener('dblclick', (e) => {
    const pos = typeof getPos === 'function' ? getPos() : undefined
    if (pos === undefined || !onEdit) return
    e.preventDefault()
    onEdit(pos, current)
  })
  return {
    dom,
    update: (node: PMNode) => {
      if (node.type !== initial.type) return false
      if (node.attrs.latex !== current.attrs.latex) render(node)
      current = node
      return true
    },
    ignoreMutation: () => true
  }
}

/** GitHub footnote reference `[^label]`. */
export const FootnoteReference = Node.create({
  name: 'footnoteReference',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { label: { default: '1' } }
  },
  parseHTML() {
    return [{ tag: 'sup[data-footnote-ref]', getAttrs: (el) => ({ label: (el as HTMLElement).dataset.footnoteRef ?? '1' }) }]
  },
  renderHTML({ node }) {
    return ['sup', { 'data-footnote-ref': node.attrs.label, class: 'md-fnref', title: `Footnote ${node.attrs.label}` }, node.attrs.label]
  },
  addKeyboardShortcuts() {
    // Word's Ctrl+Alt+F. On macOS Cmd+Option+F is Replace.
    // (Double-clicking a reference jumps to its note: see addProseMirrorPlugins.)
    const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
    const keys: Record<string, () => boolean> = {}
    if (!mac) keys['Mod-Alt-f'] = () => this.editor.commands.insertFootnote()
    return keys
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleDoubleClickOn(view, _pos, node) {
            if (node.type.name !== 'footnoteReference') return false
            let target = -1
            view.state.doc.descendants((n, p) => {
              if (target < 0 && n.type.name === 'footnoteDefinition' && n.attrs.label === node.attrs.label) target = p
              return target < 0
            })
            if (target < 0) return false
            const end = target + view.state.doc.nodeAt(target)!.content.size
            view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(end), -1)).scrollIntoView())
            return true
          }
        }
      })
    ]
  },
  addCommands() {
    return {
      insertFootnote:
        () =>
        ({ state, tr, dispatch }) => {
          // Next free number, a reference at the cursor, and its definition at the end (like Word).
          const used = new Set<string>()
          state.doc.descendants((n) => {
            if (n.type.name === 'footnoteReference' || n.type.name === 'footnoteDefinition') used.add(n.attrs.label)
          })
          let k = 1
          while (used.has(String(k))) k++
          if (dispatch) {
            const { nodes } = state.schema
            tr.replaceSelectionWith(nodes.footnoteReference.create({ label: String(k) }), false)
            const end = tr.doc.content.size
            tr.insert(end, nodes.footnoteDefinition.create({ label: String(k) }, nodes.paragraph.create()))
            tr.setSelection(TextSelection.create(tr.doc, end + 2)).scrollIntoView()
          }
          return true
        }
    }
  }
})

/** GitHub footnote definition `[^label]: text` (more blocks indented by 4 spaces). */
export const FootnoteDefinition = Node.create({
  name: 'footnoteDefinition',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return { label: { default: '1' } }
  },
  parseHTML() {
    return [{ tag: 'div[data-footnote]', getAttrs: (el) => ({ label: (el as HTMLElement).dataset.footnote ?? '1' }) }]
  },
  renderHTML({ node }) {
    return ['div', { 'data-footnote': node.attrs.label, class: 'md-footnote' }, 0]
  }
})

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    footnote: {
      /** Insert a numbered footnote reference at the cursor and its definition at the end. */
      insertFootnote: () => ReturnType
    }
    alert: {
      /** Wrap the selected blocks in an alert, or change the type of the alert around them. */
      setAlert: (type: AlertType) => ReturnType
      /** Turn the alert around the selection back into plain paragraphs. */
      unsetAlert: () => ReturnType
    }
  }
}

/** GitHub alert (`> [!NOTE]` …): a blockquote with a type. The title is drawn by CSS. */
export const Alert = Node.create({
  name: 'alert',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return {
      type: {
        default: 'note' as AlertType,
        parseHTML: (el) => {
          const t = el.getAttribute('data-alert')
          return isAlertType(t) ? t : 'note'
        },
        renderHTML: (attrs) => ({ 'data-alert': attrs.type, class: `md-alert md-alert-${attrs.type}` })
      }
    }
  },
  parseHTML() {
    return [{ tag: 'div[data-type="alert"]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'alert' }), 0]
  },
  addCommands() {
    return {
      setAlert:
        (type) =>
        ({ editor, commands }) =>
          editor.isActive('alert') ? commands.updateAttributes('alert', { type }) : commands.wrapIn('alert', { type }),
      unsetAlert:
        () =>
        ({ commands }) =>
          commands.lift('alert')
    }
  },
  addInputRules() {
    // Typing "[!NOTE] " (any type) at the start of a paragraph or quote makes an alert.
    return [
      new InputRule({
        find: /^\[!(note|tip|important|warning|caution)\]\s$/i,
        handler: ({ state, range, match, chain }) => {
          const $from = state.doc.resolve(range.from)
          if ($from.parent.type.name !== 'paragraph' || $from.depth > 2) return null
          const type = match[1].toLowerCase() as AlertType
          const inQuote = $from.depth === 2 && $from.node(1).type.name === 'blockquote'
          if ($from.depth === 2 && !inQuote) return null
          const c = chain().deleteRange(range)
          if (inQuote) c.lift('blockquote')
          c.wrapIn('alert', { type }).run()
        }
      })
    ]
  }
})

/** YAML front matter (`---` ... `---` at the top of the file), kept verbatim. */
export const FrontMatter = Node.create({
  name: 'frontMatter',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return { yaml: { default: '' } }
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-type="front-matter"]',
        getAttrs: (el) => ({ yaml: (el as HTMLElement).getAttribute('data-yaml') ?? '' })
      }
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'front-matter',
        'data-yaml': node.attrs.yaml,
        class: 'md-raw md-front-matter',
        title: 'Document properties (YAML front matter)'
      }),
      node.attrs.yaml
    ]
  }
})

// Markdown details that have no visual meaning but must survive a round trip.
const tightAttr = {
  tight: {
    default: true,
    parseHTML: (el: HTMLElement) => el.getAttribute('data-tight') !== 'false',
    renderHTML: (attrs: Record<string, unknown>) => (attrs.tight ? {} : { 'data-tight': 'false' })
  }
}

const alignAttr = {
  align: {
    default: null as string | null,
    parseHTML: (el: HTMLElement) => {
      const a = el.style.textAlign || el.getAttribute('align')
      return a === 'left' || a === 'center' || a === 'right' ? a : null
    },
    renderHTML: (attrs: Record<string, unknown>) =>
      attrs.align ? { style: `text-align: ${attrs.align}` } : {}
  }
}

export interface SchemaOptions {
  /** Maps an image `src` from the Markdown file to a URL the editor can display. */
  resolveImageSrc?: (src: string) => string
  /** A picture's corner handle was dragged: show it `width` CSS pixels wide (null = actual size). */
  onImageResize?: (pos: number, width: number | null, node: import('@tiptap/pm/model').Node) => void
  /** Inline math was double-clicked: edit its LaTeX. */
  onEditMath?: (pos: number, node: import('@tiptap/pm/model').Node) => void
}

export function schemaExtensions(options: SchemaOptions = {}): AnyExtension[] {
  const resolve = options.resolveImageSrc ?? ((src: string) => src)
  return [
    StarterKit.configure({
      underline: false,
      // It would append an empty paragraph to freshly opened files, marking them as modified.
      trailingNode: false,
      // Replaced below: Markdown allows **`bold code`**, TipTap's default code mark excludes all others.
      code: false,
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null }
      },
      bulletList: {},
      orderedList: {},
      // Replaced below by a code block that previews ```math (and $$) blocks.
      codeBlock: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] }
    }),
    Code.extend({ excludes: '' }),
    PreviewCodeBlock.configure({ languageClassPrefix: 'language-' }),
    MathInline.extend({
      addNodeView() {
        return ({ node, getPos }) => mathInlineView(node, getPos, options.onEditMath)
      }
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    CellCheckbox,
    TableCellTyping,
    Table.configure({ resizable: false, allowTableNodeSelection: true }),
    TableRow,
    TableHeader.extend({
      addAttributes() {
        return { ...this.parent?.(), ...alignAttr }
      }
    }),
    TableCell.extend({
      addAttributes() {
        return { ...this.parent?.(), ...alignAttr }
      }
    }),
    Image.configure({ inline: true, allowBase64: true }).extend({
      addAttributes() {
        // Display size in CSS pixels, written as <img width="…"> (GitHub honours it). Only set by
        // MDwrite's own resizing or a file's <img> tag: sizes on pasted web pictures are dropped.
        const size = (name: string) => ({
          default: null as number | null,
          parseHTML: (el: HTMLElement) => Number(el.getAttribute(`data-md-${name}`)) || null,
          renderHTML: (attrs: Record<string, unknown>) => (attrs[name] ? { [`data-md-${name}`]: attrs[name] } : {})
        })
        return { ...this.parent?.(), width: size('width'), height: size('height') }
      },
      addNodeView() {
        return ({ node, getPos }) => {
          // <span class="md-image"><img><handles/></span>; corner handles show when selected.
          const dom = document.createElement('span')
          dom.className = 'md-image'
          const img = document.createElement('img')
          img.draggable = false
          dom.append(img)
          for (const corner of ['nw', 'ne', 'sw', 'se']) {
            const handle = document.createElement('span')
            handle.className = 'md-image-handle'
            handle.dataset.corner = corner
            dom.append(handle)
          }
          let current = node
          const apply = (n: typeof node) => {
            current = n
            img.src = resolve(n.attrs.src ?? '')
            img.alt = n.attrs.alt ?? ''
            img.style.width = n.attrs.width ? `${n.attrs.width}px` : ''
            img.style.height = !n.attrs.width && n.attrs.height ? `${n.attrs.height}px` : ''
            if (n.attrs.title) img.title = n.attrs.title
            else img.removeAttribute('title')
          }
          apply(node)

          dom.addEventListener('pointerdown', (e) => {
            const handle = e.target as HTMLElement
            const corner = handle.dataset.corner
            if (!corner || !options.onImageResize) return
            e.preventDefault()
            e.stopPropagation()
            const startX = e.clientX
            const startWidth = img.getBoundingClientRect().width
            const zoom = startWidth / img.offsetWidth || 1
            const sign = corner.endsWith('w') ? -1 : 1
            handle.setPointerCapture(e.pointerId)
            const move = (ev: PointerEvent) => {
              const width = Math.max(16, startWidth + sign * (ev.clientX - startX))
              img.style.width = `${width / zoom}px`
            }
            const up = () => {
              handle.removeEventListener('pointermove', move)
              handle.removeEventListener('pointerup', up)
              const shown = img.getBoundingClientRect().width
              const pos = typeof getPos === 'function' ? getPos() : undefined
              if (pos === undefined || Math.abs(shown - startWidth) < 2 || !img.naturalWidth) {
                img.style.width = ''
                return
              }
              // The picture is shown at the width it was dragged to (at 100% zoom); the file keeps
              // its full resolution. As wide as the file or wider means "actual size" (no width).
              const width = Math.round(shown / zoom)
              options.onImageResize!(pos, width >= img.naturalWidth ? null : width, current)
            }
            handle.addEventListener('pointermove', move)
            handle.addEventListener('pointerup', up)
          })

          return {
            dom,
            update: (updated) => {
              if (updated.type !== node.type) return false
              apply(updated)
              return true
            },
            // Handle drags restyle the <img>; that's not a document change.
            ignoreMutation: () => true,
            stopEvent: (e) => !!(e.target as HTMLElement).dataset?.corner
          }
        }
      }
    }),
    HtmlBlock.extend({
      addNodeView() {
        return ({ node }) => htmlView('div', node, resolve)
      }
    }),
    HtmlInline.extend({
      addNodeView() {
        return ({ node }) => htmlView('span', node, resolve)
      }
    }),
    Alert,
    Subscript,
    Superscript,
    Kbd,
    FootnoteReference,
    FootnoteDefinition,
    FrontMatter,
    ListAttributes
  ]
}

/**
 * Raw HTML shown the way GitHub renders it (sanitized with GitHub's allowlist), e.g. a
 * `<br>` on its own line as an empty line, `<details>` with its summary, `<img width>`.
 * HTML that shows nothing on GitHub (a comment, a lone `</details>`) stays a grey chip so
 * it can still be seen and deleted. The file keeps the HTML exactly as written.
 */
function htmlView(tag: 'div' | 'span', initial: PMNode, resolveSrc: (src: string) => string) {
  const dom = document.createElement(tag)
  const render = (node: PMNode) => {
    const html: string = node.attrs.html
    // Inline HTML arrives one tag at a time; only a self-contained <img> renders on its own.
    const preview = tag === 'div' || /^<img\b/i.test(html) ? renderHtmlPreview(html, document, { resolveSrc }) : null
    const shown = !!preview && previewHasContent(preview)
    const spacer = shown && /^\s*(<br\s*\/?>\s*)+$/i.test(html)
    dom.className = shown
      ? `md-html md-html-${tag === 'div' ? 'block' : 'inline'}${spacer ? ' md-html-spacer' : ''}`
      : `md-raw md-raw-${tag === 'div' ? 'block' : 'inline'}`
    dom.dataset.type = tag === 'div' ? 'html-block' : 'html-inline'
    dom.title = spacer ? 'Line break (<br>), kept as-is in the file' : `HTML, kept as-is in the file:\n${html}`
    dom.replaceChildren(shown ? preview! : document.createTextNode(html))
  }
  render(initial)
  // Links in rendered HTML must not navigate the editor window.
  dom.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('a')) e.preventDefault()
  })
  return {
    dom,
    update: (node: PMNode) => {
      if (node.type !== initial.type) return false
      render(node)
      return true
    },
    ignoreMutation: () => true
  }
}

/** Adds Markdown list-marker attributes to the list nodes defined by StarterKit/TaskList. */
const ListAttributes = Extension.create({
  name: 'listAttributes',
  addGlobalAttributes() {
    return [
      { types: ['bulletList', 'orderedList', 'taskList'], attributes: tightAttr },
      {
        types: ['bulletList', 'taskList'],
        attributes: {
          bullet: { default: '-', rendered: false }
        }
      },
      {
        types: ['orderedList'],
        attributes: {
          delimiter: { default: '.', rendered: false }
        }
      }
    ]
  }
})
