// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { schemaExtensions } from '../src/renderer/src/editor/schema'
import { parseMarkdown, serializeMarkdown } from '../src/renderer/src/markdown'
import { fresh, html, preserved, schema } from './helpers'

const table = (...rows: string[]) => ['| A | B |', '| --- | --- |', ...rows].join('\n') + '\n'

/** The first body cell's paragraph, as a short description. */
function firstBodyCell(markdown: string): string {
  const { doc } = parseMarkdown(schema, markdown)
  const row = doc.firstChild!.child(1)
  return row.firstChild!.firstChild!.toString()
}

describe('Checkboxes in table cells: reading and writing', () => {
  it('reads [x] and [ ] at the start of a cell as checkboxes', () => {
    expect(firstBodyCell(table('| [x] done | b |'))).toBe('paragraph(cellCheckbox, " done")')
    expect(firstBodyCell(table('| [ ] | b |'))).toBe('paragraph(cellCheckbox)')
    const { doc } = parseMarkdown(schema, table('| [X] | b |'))
    expect(doc.firstChild!.child(1).firstChild!.firstChild!.firstChild!.attrs.checked).toBe(true)
  })

  it('writes them back as [x] / [ ], keeping the rest of the cell', () => {
    expect(fresh(table('| [x] done | [ ] |', '| [ ] - Bug #194 | b |'))).toBe(
      table('| [x] done | [ ] |', '| [ ] - Bug #194 | b |')
    )
  })

  it('reads the "- [x]" that earlier versions wrote, and writes it as "[x]"', () => {
    expect(firstBodyCell(table('| - [x] | b |'))).toBe('paragraph(cellCheckbox)')
    expect(fresh(table('| - [x] | - [ ] note |'))).toBe(table('| [x] | [ ] note |'))
  })

  it('keeps an untouched table exactly as written', () => {
    const md = table('| - [x] | [ ] |')
    expect(preserved(md)).toBe(md)
  })

  it('leaves escaped or later brackets, and links, as text', () => {
    expect(firstBodyCell(table('| \\[x] a | b |'))).toBe('paragraph("[x] a")')
    expect(firstBodyCell(table('| a [x] | b |'))).toBe('paragraph("a [x]")')
    expect(firstBodyCell(table('| [x]y | b |'))).toBe('paragraph("[x]y")')
    expect(firstBodyCell('[x]: https://example.com\n\n' + table('| [x] | b |').trimEnd())).toMatch(/link/)
  })

  it('leaves task lists outside tables alone', () => {
    const { doc } = parseMarkdown(schema, '- [x] a\n- [ ] b\n')
    expect(doc.firstChild!.type.name).toBe('taskList')
  })

  it('shows disabled checkboxes in exported HTML', () => {
    expect(html(table('| [x] a | [ ] |'))).toContain(
      '<td><input type="checkbox" class="cell-checkbox" disabled checked> a</td><td><input type="checkbox" class="cell-checkbox" disabled></td>'
    )
  })
})

describe('Typing in table cells', () => {
  beforeAll(() => {
    const rect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }
    const rects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
    Range.prototype.getBoundingClientRect = () => rect as DOMRect
    Range.prototype.getClientRects = rects
    Element.prototype.getClientRects = rects
    document.elementFromPoint = () => null
  })

  let editor: Editor | undefined
  afterEach(() => editor?.destroy())

  /** An editor with `markdown`, the caret at the end of the first body cell. */
  function make(markdown: string): Editor {
    editor = new Editor({ extensions: schemaExtensions(), content: parseMarkdown(schema, markdown).doc.toJSON() })
    let pos = -1
    editor.state.doc.descendants((n, p) => {
      if (pos < 0 && n.type.name === 'tableCell') pos = p + n.nodeSize - 2
      return pos < 0
    })
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)))
    return editor
  }

  /** Types like the keyboard: each character goes through handleTextInput (input rules etc.). */
  function type(e: Editor, text: string): void {
    for (const ch of text) {
      const { from, to } = e.state.selection
      const handled = e.view.someProp('handleTextInput', (f) =>
        f(e.view, from, to, ch, () => e.state.tr.insertText(ch, from, to))
      )
      if (!handled) e.view.dispatch(e.state.tr.insertText(ch, from, to))
    }
  }

  const saved = (e: Editor) => serializeMarkdown(e.state.doc)

  it('"[ ] " and "[x] " at the start of a cell make a cell checkbox', () => {
    const e = make(table('|  | b |'))
    type(e, '[x] Done')
    expect(saved(e)).toBe(table('| [x] Done | b |'))
    expect(e.state.doc.firstChild!.child(1).firstChild!.firstChild!.firstChild!.type.name).toBe('cellCheckbox')
  })

  it('"[ ] " later in a cell stays text', () => {
    const e = make(table('| a | b |'))
    type(e, ' [ ] x')
    expect(saved(e)).toBe(table('| a [ ] x | b |'))
  })

  it('list, heading and quote shortcuts stay text in a cell', () => {
    for (const typed of ['- a', '1. a', '# a', '> a', '---']) {
      const e = make(table('|  | b |'))
      type(e, typed)
      const cell = e.state.doc.firstChild!.child(1).firstChild!
      expect(cell.childCount).toBe(1)
      expect(cell.firstChild!.type.name).toBe('paragraph')
      expect(cell.textContent).toBe(typed)
      e.destroy()
    }
    editor = undefined
  })

  it('shortcuts still work outside tables', () => {
    editor = new Editor({ extensions: schemaExtensions(), content: '<p></p>' })
    type(editor, '[ ] task')
    expect(editor.state.doc.firstChild!.type.name).toBe('taskList')
  })

  it('Checklist in a cell adds, then removes, the checkbox', () => {
    const e = make(table('| note | b |'))
    e.commands.toggleCellCheckbox()
    expect(saved(e)).toBe(table('| [ ] note | b |'))
    e.commands.toggleCellCheckbox()
    expect(saved(e)).toBe(table('| note | b |'))
  })
})
