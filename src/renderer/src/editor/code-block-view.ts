// Code blocks with a live preview: ```math and $$ blocks render as equations, ```mermaid as
// diagrams. The source is shown only while the caret is in the block (like Typora); clicking
// the preview edits it.
//
// The node view is only created in the browser; this module stays importable in Node.

import CodeBlock from '@tiptap/extension-code-block'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import katex from 'katex'
import { renderMermaid } from './mermaid'

type Previewer = (source: string, el: HTMLElement) => void | Promise<void>

const PREVIEWERS: Record<string, Previewer> = {
  math: (source, el) => katex.render(source, el, { displayMode: true, throwOnError: false }),
  mermaid: async (source, el) => {
    el.innerHTML = await renderMermaid(source)
  }
}

/** Which preview a code block gets, if any. */
export function previewKind(node: PMNode): string | null {
  const lang = String(node.attrs.language ?? '').toLowerCase()
  return lang in PREVIEWERS ? lang : null
}

const editingKey = new PluginKey('codePreviewEditing')

/** Marks the code block holding the caret with `md-editing`, which shows its source. */
const editingPlugin = new Plugin({
  key: editingKey,
  props: {
    decorations(state) {
      const { $head } = state.selection
      for (let d = $head.depth; d > 0; d--) {
        const node = $head.node(d)
        if (node.type.name !== 'codeBlock') continue
        if (!previewKind(node)) return null
        const start = $head.before(d)
        return DecorationSet.create(state.doc, [Decoration.node(start, start + node.nodeSize, { class: 'md-editing' })])
      }
      return null
    }
  }
})

export const PreviewCodeBlock = CodeBlock.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      // '$$' when the block was written with dollar signs instead of a ```math fence.
      mathDelimiter: { default: null, rendered: false }
    }
  },
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), editingPlugin]
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('div')
      dom.className = 'md-code'
      const pre = document.createElement('pre')
      const code = document.createElement('code')
      pre.append(code)
      const preview = document.createElement('div')
      preview.className = 'md-code-preview'
      preview.contentEditable = 'false'
      dom.append(pre, preview)

      let current = node
      let shown = ''
      let timer: ReturnType<typeof setTimeout> | undefined

      const render = async (kind: string, source: string) => {
        if (!source.trim()) {
          preview.replaceChildren()
          preview.dataset.empty = kind === 'math' ? 'Empty equation: click to edit' : 'Empty diagram: click to edit'
          return
        }
        delete preview.dataset.empty
        const target = document.createElement('div')
        try {
          await PREVIEWERS[kind](source, target)
          preview.classList.remove('md-preview-error')
        } catch (err) {
          target.textContent = String((err as Error)?.message ?? err)
          preview.classList.add('md-preview-error')
        }
        if (shown === `${kind}\0${source}`) preview.replaceChildren(...target.childNodes)
      }

      const sync = (n: PMNode) => {
        current = n
        const lang = n.attrs.language
        code.className = lang ? `language-${lang}` : ''
        const kind = previewKind(n)
        dom.classList.toggle('md-has-preview', !!kind)
        preview.hidden = !kind
        if (kind) preview.dataset.kind = kind
        if (!kind) {
          preview.replaceChildren()
          shown = ''
          return
        }
        const key = `${kind}\0${n.textContent}`
        if (key === shown) return
        shown = key
        clearTimeout(timer)
        // Equations are cheap; diagrams re-render once typing pauses.
        if (kind === 'math') void render(kind, n.textContent)
        else timer = setTimeout(() => void render(kind, n.textContent), 300)
      }
      sync(node)

      // Clicking the rendered preview puts the caret at the end of the source.
      preview.addEventListener('mousedown', (e) => {
        e.preventDefault()
        const pos = typeof getPos === 'function' ? getPos() : undefined
        if (pos === undefined) return
        editor.chain().focus().setTextSelection(pos + 1 + current.content.size).run()
      })

      return {
        dom,
        contentDOM: code,
        update: (n: PMNode) => {
          if (n.type !== node.type) return false
          sync(n)
          return true
        },
        ignoreMutation: (m: { type: string; target: Node }) => m.type !== 'selection' && !code.contains(m.target),
        destroy: () => clearTimeout(timer)
      }
    }
  }
})
