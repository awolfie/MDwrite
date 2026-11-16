import { describe, expect, it } from 'vitest'
import { parseMarkdown, serializeMarkdown, createMarkdownIt } from '../src/renderer/src/markdown'
import { fresh, preserved, html, schema } from './helpers'

const doc = (md: string) => parseMarkdown(schema, md).doc

describe('GitHub footnotes', () => {
  const sample =
    'Text with a note[^1] and another[^big].\n\n[^1]: First note.\n\n' +
    '[^big]: A longer note\n    on two lines.\n\n    With a second paragraph.\n\n    - and a list\n\nAfter.\n'

  it('parses references and definitions in place', () => {
    const d = doc(sample)
    expect(d.child(0).child(1).type.name).toBe('footnoteReference')
    expect(d.child(0).child(1).attrs.label).toBe('1')
    expect(d.child(1).type.name).toBe('footnoteDefinition')
    expect(d.child(2).type.name).toBe('footnoteDefinition')
    expect(d.child(2).attrs.label).toBe('big')
    expect(d.child(2).childCount).toBe(3)
    expect(d.child(3).textContent).toBe('After.')
  })

  it('writes an unedited file back unchanged', () => {
    expect(preserved(sample)).toBe(sample)
  })

  it('re-serializes to the same rendering, and is stable', () => {
    const once = fresh(sample)
    expect(html(once)).toBe(html(sample))
    expect(fresh(once)).toBe(once)
    expect(once).toContain('[^big]: A longer note on two lines.\n\n    With a second paragraph.\n\n    - and a list')
  })

  it('a reference without a definition stays text', () => {
    const d = doc('Not a note[^x].\n')
    expect(d.child(0).childCount).toBe(1)
    expect(d.child(0).textContent).toBe('Not a note[^x].')
  })

  it('keeps definitions where they are when another block is edited', () => {
    const { doc: d, source } = parseMarkdown(schema, sample)
    const changed = d.type.create(null, [d.child(0), d.child(1), d.child(2), schema.nodes.paragraph.create(null, schema.text('Changed.'))])
    expect(serializeMarkdown(changed, { source })).toBe(sample.replace('After.', 'Changed.'))
  })

  it('has no inline footnotes (GitHub has none)', () => {
    expect(doc('Text ^[inline].\n').child(0).textContent).toBe('Text ^[inline].')
  })

  it('exports a footnotes section like GitHub', () => {
    const out = createMarkdownIt().render(sample)
    expect(out).toContain('class="footnotes"')
    expect(out).toContain('class="footnote-ref"')
  })
})
