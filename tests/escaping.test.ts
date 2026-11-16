// Edited paragraphs are written with as few backslashes as possible, but never in a way
// that changes what the paragraph means.
import { describe, expect, it } from 'vitest'
import type { Node as PMNode } from '@tiptap/pm/model'
import { parseMarkdown, serializeMarkdown } from '../src/renderer/src/markdown'
import { schema } from './helpers'

const n = schema.nodes
const para = (text: string) => n.paragraph.create(null, schema.text(text))
const write = (...blocks: PMNode[]) => serializeMarkdown(n.doc.create(null, blocks))
/** The text of the first block after writing a paragraph and reading the file back. */
const readBack = (md: string) => parseMarkdown(schema, md).doc.firstChild!

describe('Minimal escaping in edited paragraphs', () => {
  const plain: Record<string, string> = {
    multiplication: '2 * 3 = 6',
    snakeCase: 'Use file_name and snake_case here.',
    wikiLink: 'See [[Project Plan]] for details.',
    dollars: 'It costs $5 and $10.',
    tilde: 'About ~5 minutes.',
    brackets: 'Pick one [a] or [b].',
    windowsPath: 'Open C:\\Users\\me\\notes.md please.',
    backtick: 'A lone ` backtick.'
  }
  for (const [name, text] of Object.entries(plain)) {
    it(`${name}: written as typed`, () => {
      expect(write(para(text))).toBe(text + '\n')
      expect(readBack(write(para(text))).textContent).toBe(text)
    })
  }

  const needs: Record<string, string> = {
    emphasis: 'a *b* c',
    strongLike: 'use **this** literally',
    code: 'a `b` c',
    link: '[text](page.md)',
    strike: 'a ~~b~~ c',
    math: 'value $x$ here',
    escapeLike: 'a \\* b'
  }
  for (const [name, text] of Object.entries(needs)) {
    it(`${name}: literal syntax is escaped so it stays text`, () => {
      const md = write(para(text))
      expect(md).not.toBe(text + '\n')
      const back = readBack(md)
      expect(back.childCount).toBe(1)
      expect(back.textContent).toBe(text)
    })
  }

  it('does not turn "[x]" into a link when the file defines [x]', () => {
    const { source } = parseMarkdown(schema, 'Para\n\n[x]: /url\n')
    // The paragraph was retyped; the file's definition is still written.
    const md = serializeMarkdown(n.doc.create(null, para('see [x] now')), { source })
    expect(md).toContain('[x]: /url')
    const back = readBack(md)
    expect(back.textContent).toBe('see [x] now')
    expect(back.firstChild!.marks).toHaveLength(0)
    expect(md).toContain('\\[x')
  })

  it('does not turn "[^1]" into a footnote reference when the document has that footnote', () => {
    const def = n.footnoteDefinition.create({ label: '1' }, para('Note.'))
    const md = write(para('literal [^1] text'), def)
    expect(readBack(md).textContent).toBe('literal [^1] text')
    expect(readBack(md).childCount).toBe(1)
  })

  it('escapes markers that only mean something in context', () => {
    // In a quote, "[!NOTE]" on the first line would make an alert.
    const quote = n.blockquote.create(null, para('[!NOTE] not an alert'))
    expect(write(quote)).toBe('> \\[!NOTE] not an alert\n')
    expect(readBack(write(quote)).type.name).toBe('blockquote')
    // In a list item, "[ ] " would make a task.
    const list = n.bulletList.create(null, n.listItem.create(null, para('[ ] not a task')))
    expect(readBack(write(list)).type.name).toBe('bulletList')
  })

  it('still escapes block syntax at the start of a line', () => {
    expect(write(para('# not a heading'))).toBe('\\# not a heading\n')
    expect(write(para('- not a list'))).toBe('\\- not a list\n')
    expect(write(para('1. not a list'))).toBe('1\\. not a list\n')
    expect(write(para('``` not a fence'))).toBe('\\``` not a fence\n')
  })
})
