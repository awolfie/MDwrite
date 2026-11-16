import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import MarkdownIt from 'markdown-it'
import type { Token } from 'markdown-it'
import { mathPlugin } from '../src/renderer/src/markdown/math'

const require = createRequire(import.meta.url)
const { tests } = require('commonmark-spec') as {
  tests: { markdown: string; section: string; number: number }[]
}

const md = new MarkdownIt('commonmark').use(mathPlugin)
const plain = new MarkdownIt('commonmark')

/** Every token in the document, including inline children. */
function all(src: string): Token[] {
  return md.parse(src, {}).flatMap((t) => [t, ...(t.children ?? [])])
}
const inlineMath = (src: string) => all(src).filter((t) => t.type === 'math_inline')
const blockMath = (src: string) => all(src).filter((t) => t.type === 'math_block')
const texts = (src: string) =>
  all(src)
    .filter((t) => t.type === 'text')
    .map((t) => t.content)
    .join('')

describe('inline math: $...$', () => {
  it('parses a simple expression', () => {
    const [t, ...rest] = inlineMath('a $x^2$ b')
    expect(rest).toEqual([])
    expect(t.content).toBe('x^2')
    expect(t.markup).toBe('$')
    expect(texts('a $x^2$ b')).toBe('a  b')
  })

  it('keeps surrounding text and finds several expressions', () => {
    expect(inlineMath('$a$ and $b$').map((t) => t.content)).toEqual(['a', 'b'])
  })

  it('keeps backslashes raw and does not close on \\$', () => {
    const [t] = inlineMath('$\\alpha\\$x$')
    expect(t.content).toBe('\\alpha\\$x')
  })

  it('allows a soft line break inside', () => {
    const [t] = inlineMath('$a\nb$')
    expect(t.content).toBe('a\nb')
  })

  it('allows a space inside as long as the delimiters touch the content', () => {
    expect(inlineMath('$a + b$')[0].content).toBe('a + b')
  })

  it.each([
    ['costs $5 and $10'],
    ['$ x $'],
    ['$x $'],
    ['$5'],
    ['a $ b'],
    ['a $$ b'],
    ['$$'],
    ['a $x$5 b'],
    ['$x']
  ])('stays plain text: %s', (src) => {
    expect(inlineMath(src)).toEqual([])
    expect(texts(src)).toBe(src)
  })

  it('does not close on a $ followed by a digit, but a later $ can', () => {
    expect(inlineMath('$a$5 b$ c')[0].content).toBe('a$5 b')
  })

  it('leaves a backslash-escaped \\$ as a literal dollar', () => {
    expect(inlineMath('\\$x$')).toEqual([])
    expect(texts('\\$x$')).toBe('$x$')
    expect(inlineMath('price \\$5 and \\$x\\$')).toEqual([])
    expect(md.renderInline('\\$a$ \\$b$')).toBe('$a$ $b$')
  })

  it('does not parse math inside code spans', () => {
    expect(inlineMath('`$x$`')).toEqual([])
  })
})

describe('inline math: $`...`$', () => {
  it('parses the backtick form with raw content', () => {
    const [t] = inlineMath('see $`a$b`$ ok')
    expect(t.content).toBe('a$b')
    expect(t.markup).toBe('$`')
  })

  it('allows leading/trailing spaces and digits after the closer', () => {
    expect(inlineMath('$` x `$5')[0].content).toBe(' x ')
  })

  it('falls back to plain text when unclosed', () => {
    expect(inlineMath('$`x')).toEqual([])
  })
})

describe('block math', () => {
  it('parses a one-line block', () => {
    const [t, ...rest] = blockMath('$$x^2$$')
    expect(rest).toEqual([])
    expect(t.content).toBe('x^2')
    expect(t.markup).toBe('$$')
    expect(t.block).toBe(true)
    expect(t.map).toEqual([0, 1])
  })

  it('parses a multi-line block', () => {
    const src = 'before\n\n$$\n\\int_0^1 x\\,dx\n= \\frac12\n$$\n\nafter'
    const [t] = blockMath(src)
    expect(t.content).toBe('\\int_0^1 x\\,dx\n= \\frac12')
    expect(t.map).toEqual([2, 6])
    expect(md.parse(src, {}).map((x) => x.type)).toEqual([
      'paragraph_open',
      'inline',
      'paragraph_close',
      'math_block',
      'paragraph_open',
      'inline',
      'paragraph_close'
    ])
  })

  it('includes text on the opening and closing lines', () => {
    const [t] = blockMath('$$ a\nb $$')
    expect(t.content).toBe('a\nb')
  })

  it('allows up to 3 spaces of indentation', () => {
    expect(blockMath('   $$x$$')).toHaveLength(1)
  })

  it('can interrupt a paragraph', () => {
    const tokens = md.parse('text\n$$\nx\n$$', {})
    expect(tokens.map((x) => x.type)).toEqual(['paragraph_open', 'inline', 'paragraph_close', 'math_block'])
  })

  it('is not math when unclosed', () => {
    expect(blockMath('$$\nx\ny')).toEqual([])
    expect(blockMath('$$ x')).toEqual([])
    expect(blockMath('$$$$')).toEqual([])
    // An unclosed opener does not break the paragraph above it.
    expect(md.parse('text\n$$ x', {}).map((x) => x.type)).toEqual(['paragraph_open', 'inline', 'paragraph_close'])
  })

  it('is code when indented 4 spaces', () => {
    const tokens = md.parse('    $$x$$', {})
    expect(tokens.map((x) => x.type)).toEqual(['code_block'])
  })

  it('works inside a blockquote', () => {
    const src = '> $$\n> x^2\n> $$\n\nafter'
    const [t] = blockMath(src)
    expect(t.content).toBe('x^2')
    expect(md.parse(src, {}).map((x) => x.type)).toEqual([
      'blockquote_open',
      'math_block',
      'blockquote_close',
      'paragraph_open',
      'inline',
      'paragraph_close'
    ])
  })

  it('does not run past the end of a blockquote', () => {
    expect(blockMath('> $$\n> x\n\n$$')).toEqual([])
  })

  it('works inside a list item', () => {
    const src = '- item\n\n  $$\n  a\n  $$\n- next'
    const [t] = blockMath(src)
    expect(t.content).toBe('a')
    expect(t.map).toEqual([2, 5])
    const types = md.parse(src, {}).map((x) => x.type)
    expect(types).toContain('math_block')
    expect(types.filter((x) => x === 'list_item_open')).toHaveLength(2)
  })

  it('does not run past the end of a list item', () => {
    expect(blockMath('- $$\n  x\n- y $$')).toEqual([])
  })

  it('is not recognised as inline math', () => {
    expect(inlineMath('$$\nx\n$$')).toEqual([])
  })
})

describe('rendering', () => {
  it('renders inline math as MathML in a span', () => {
    const h = md.render('a $x^2$ b')
    expect(h).toContain('<span class="math math-inline"><span class="katex"><math')
    expect(h).not.toContain('math-display')
  })

  it('renders the backtick form', () => {
    expect(md.render('$`\\alpha`$')).toContain('<span class="math math-inline"><span class="katex"><math')
  })

  it('renders block math as display MathML', () => {
    const h = md.render('$$\n\\frac{a}{b}\n$$')
    expect(h).toContain('<div class="math math-display"><span class="katex"><math')
    expect(h).toContain('display="block"')
    expect(h.endsWith('</div>\n')).toBe(true)
  })

  it('renders a ```math fence as display math', () => {
    const h = md.render('```math\n\\sqrt{x}\n```')
    expect(h).toContain('<div class="math math-display"><span class="katex"><math')
    expect(h).not.toContain('<pre')
  })

  it('leaves other fences alone', () => {
    const src = '```js\nlet a = 1 // $x$\n```'
    expect(md.render(src)).toBe(plain.render(src))
    expect(md.render('```\nplain\n```')).toBe(plain.render('```\nplain\n```'))
  })

  it('does not throw on invalid LaTeX', () => {
    expect(() => md.render('$\\notacommand{$')).not.toThrow()
    expect(() => md.render('$$\n\\frac{\n$$')).not.toThrow()
  })

  it('leaves plain dollar text untouched', () => {
    expect(md.render('costs $5 and $10')).toBe(plain.render('costs $5 and $10'))
  })
})

describe('CommonMark regression', () => {
  const withDollar = tests.filter((t) => t.markdown.includes('$'))
  const without = tests.filter((t) => !t.markdown.includes('$'))

  it('renders every example without a $ exactly as without the plugin', () => {
    const diffs = without.filter((t) => md.render(t.markdown) !== plain.render(t.markdown)).map((t) => t.number)
    expect(diffs).toEqual([])
  })

  // Examples containing a "$" that render differently with the plugin: see EXPECTED_DIFFS.
  const EXPECTED_DIFFS: number[] = []

  it('only the expected examples containing a $ render differently', () => {
    expect(withDollar.length).toBeGreaterThan(0)
    const diffs = withDollar.filter((t) => md.render(t.markdown) !== plain.render(t.markdown)).map((t) => t.number)
    expect(diffs).toEqual(EXPECTED_DIFFS)
  })
})
