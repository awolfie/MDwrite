// Checkboxes at the start of table cells, saved as `[ ]` / `[x]` (see markdown/cell-checkbox.ts),
// and typing in table cells: a GFM cell holds one line of text, so the Markdown shortcuts that
// make blocks (`- `, `1. `, `# `, `> `, `---` …) would build lists, headings or quotes that turn
// back into plain text once saved. In a cell those stay text, except `[ ] ` / `[x] ` at the
// start of the cell, which makes a cell checkbox.

import { Extension, Node } from '@tiptap/core'
import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    cellCheckbox: {
      /** In a table cell: add a checkbox at the start of the cell, or remove the one there. */
      toggleCellCheckbox: () => ReturnType
    }
  }
}

const CELLS = new Set(['tableCell', 'tableHeader'])

/** Depth of the table cell around `$pos`, or -1. */
export function cellDepth($pos: ResolvedPos): number {
  for (let d = $pos.depth; d > 0; d--) if (CELLS.has($pos.node(d).type.name)) return d
  return -1
}

/** `[ ] `, `[x] ` (or `[] `) typed at the start of a cell's first paragraph. */
const CHECKBOX_SHORTCUT = /^\s*\[([ xX]?)\]\s$/
/** The block shortcuts of StarterKit, TaskItem and alerts, as matched by their input rules. */
const BLOCK_SHORTCUT =
  /^\s*(?:[-+*]|\d+[.)]|>|#{1,6}|\[[ xX]?\]|\[![a-z]+\])\s$|^(?:---|—-|___\s|\*\*\*\s)$|^```[a-z]*\s$/i

export const CellCheckbox = Node.create({
  name: 'cellCheckbox',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,
  draggable: false,

  addAttributes() {
    return {
      checked: {
        default: false,
        parseHTML: (el) => (el as HTMLInputElement).hasAttribute('checked'),
        renderHTML: (attrs) => (attrs.checked ? { checked: '' } : {})
      }
    }
  },

  parseHTML() {
    return [{ tag: 'input[type="checkbox"][data-cell-checkbox]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['input', { ...HTMLAttributes, type: 'checkbox', 'data-cell-checkbox': '', class: 'md-cell-checkbox' }]
  },

  renderText({ node }) {
    return node.attrs.checked ? '[x]' : '[ ]'
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.className = 'md-cell-checkbox'
      input.contentEditable = 'false'
      input.checked = node.attrs.checked
      input.title = 'Click to tick or untick. Saved as [ ] or [x].'
      input.addEventListener('mousedown', (e) => e.stopPropagation())
      input.addEventListener('change', () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined
        if (pos === undefined || !editor.isEditable) {
          input.checked = !input.checked
          return
        }
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { checked: input.checked }))
      })
      let current = node
      return {
        dom: input,
        update: (updated: PMNode) => {
          if (updated.type !== current.type) return false
          current = updated
          input.checked = updated.attrs.checked
          return true
        },
        stopEvent: (e: Event) => e.target === input,
        ignoreMutation: () => true
      }
    }
  }
})

/** The cell's first paragraph and its position, if the selection is in a table cell. */
function firstCellParagraph(state: EditorState): { node: PMNode; pos: number } | null {
  const $from = state.selection.$from
  const d = cellDepth($from)
  if (d < 0) return null
  const cell = $from.node(d)
  const first = cell.firstChild
  if (!first?.isTextblock) return null
  return { node: first, pos: $from.start(d) }
}

/** The selection is in a table cell that starts with a checkbox (for the Checklist button). */
export function inCheckboxCell(state: EditorState): boolean {
  return firstCellParagraph(state)?.node.firstChild?.type.name === 'cellCheckbox'
}

function toggle(state: EditorState, tr: Transaction): boolean {
  const para = firstCellParagraph(state)
  if (!para) return false
  const start = para.pos + 1
  const lead = para.node.firstChild
  if (lead?.type.name === 'cellCheckbox') {
    const next = para.node.childCount > 1 ? para.node.child(1) : null
    const space = next?.isText && next.text!.startsWith(' ') ? 1 : 0
    tr.delete(start, start + 1 + space)
  } else {
    tr.insert(start, [state.schema.nodes.cellCheckbox.create(), state.schema.text(' ')])
  }
  return true
}

export const TableCellTyping = Extension.create({
  name: 'tableCellTyping',
  // Before TaskItem, the lists and headings, so their shortcuts never see text in a cell.
  priority: 1000,

  addCommands() {
    return {
      toggleCellCheckbox:
        () =>
        ({ state, tr, dispatch }) => {
          if (!firstCellParagraph(state)) return false
          return dispatch ? toggle(state, tr) : true
        }
    }
  },

  addKeyboardShortcuts() {
    // Checklist (Ctrl+Shift+9) in a table cell makes a cell checkbox instead of a list.
    return { 'Mod-Shift-9': () => this.editor.commands.toggleCellCheckbox() }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('tableCellTyping'),
        props: {
          handleTextInput(view, from, to, text) {
            const { state } = view
            const $from = state.doc.resolve(from)
            const d = cellDepth($from)
            if (d < 0 || !$from.parent.isTextblock) return false
            const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼') + text
            const firstInCell = $from.depth === d + 1 && $from.index(d) === 0
            if (firstInCell && CHECKBOX_SHORTCUT.test(before)) {
              const m = CHECKBOX_SHORTCUT.exec(before)!
              const start = $from.start()
              const tr = state.tr.replaceWith(start, to, [
                state.schema.nodes.cellCheckbox.create({ checked: /x/i.test(m[1]) }),
                state.schema.text(' ')
              ])
              view.dispatch(tr.setSelection(TextSelection.create(tr.doc, start + 2)).scrollIntoView())
              return true
            }
            if (!BLOCK_SHORTCUT.test(before)) return false
            // Type the character as text, so no list/heading/quote rule runs.
            view.dispatch(state.tr.insertText(text, from, to))
            return true
          }
        }
      })
    ]
  }
})
