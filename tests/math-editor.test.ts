import { describe, expect, it } from 'vitest'
import { parseMarkdown, serializeMarkdown } from '../src/renderer/src/markdown'
import { fresh, preserved, html, schema } from './helpers'

const doc = (md: string) => parseMarkdown(schema, md).doc

describe('Math in the editor model', () => {
  const cases: Record<string, string> = {
    inline: 'Euler: $e^{i\\pi} + 1 = 0$ and $\\sqrt{2}$.\n',
    backtickForm: 'Price $`a$b`$ here.\n',
    dollarsInText: 'It costs $5 and $10.\n',
    block: '$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$\n',
    oneLineBlock: '$$x^2$$\n',
    fence: '```math\nx^2 + y^2 = z^2\n```\n',
    inList: '- item $a_1$\n- $$\n  b\n  $$\n'
  }

  for (const [name, md] of Object.entries(cases)) {
    it(`${name}: renders identically after a full re-serialization`, () => {
      const once = fresh(md)
      expect(html(once)).toBe(html(md))
      expect(fresh(once)).toBe(once)
    })
    it(`${name}: unedited file is written back unchanged`, () => {
      expect(preserved(md)).toBe(md)
    })
  }

  it('parses inline math as an equation node', () => {
    const p = doc(cases.inline).child(0)
    expect(p.child(1).type.name).toBe('mathInline')
    expect(p.child(1).attrs.latex).toBe('e^{i\\pi} + 1 = 0')
  })

  it('parses $$ blocks as math code blocks that remember their delimiter', () => {
    const block = doc(cases.block).child(0)
    expect(block.type.name).toBe('codeBlock')
    expect(block.attrs).toMatchObject({ language: 'math', mathDelimiter: '$$' })
    expect(fresh(cases.block)).toBe(cases.block)
    expect(doc(cases.fence).child(0).attrs).toMatchObject({ language: 'math', mathDelimiter: null })
  })

  it('keeps dollar amounts as text', () => {
    expect(doc(cases.dollarsInText).child(0).childCount).toBe(1)
  })

  it('writes inline math whose LaTeX contains $ in the backtick form', () => {
    const math = schema.nodes.mathInline.create({ latex: 'a$b' })
    const d = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [schema.text('x '), math]))
    expect(serializeMarkdown(d)).toBe('x $`a$b`$\n')
    expect(doc('x $`a$b`$\n').child(0).child(1).attrs.latex).toBe('a$b')
  })
})
