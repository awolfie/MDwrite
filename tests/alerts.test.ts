import { describe, expect, it } from 'vitest'
import { fresh, preserved, html, schema } from './helpers'
import { parseMarkdown } from '../src/renderer/src/markdown'

const types = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']

function topNode(md: string) {
  return parseMarkdown(schema, md).doc.firstChild!
}

describe('GitHub alerts', () => {
  for (const t of types) {
    it(`parses [!${t}] into an alert`, () => {
      const node = topNode(`> [!${t}]\n> Body text.\n`)
      expect(node.type.name).toBe('alert')
      expect(node.attrs.type).toBe(t.toLowerCase())
      expect(node.textContent).toBe('Body text.')
    })
  }

  it('renders GitHub markup', () => {
    expect(html('> [!WARNING]\n> Careful.\n')).toBe(
      '<div class="markdown-alert markdown-alert-warning"><p class="markdown-alert-title">Warning</p><p>Careful.</p></div>'
    )
  })

  it('accepts lower case and a hard break after the marker', () => {
    expect(topNode('> [!tip]  \n> Hi\n').attrs.type).toBe('tip')
  })

  it('accepts a blank quote line after the marker', () => {
    const node = topNode('> [!NOTE]\n>\n> Para one.\n>\n> Para two.\n')
    expect(node.type.name).toBe('alert')
    expect(node.childCount).toBe(2)
  })

  it('is not an alert when text follows the marker on the same line', () => {
    expect(topNode('> [!NOTE] inline text\n').type.name).toBe('blockquote')
  })

  it('is not an alert for unknown types', () => {
    expect(topNode('> [!EXAMPLE]\n> x\n').type.name).toBe('blockquote')
  })

  it('is not an alert when nested in a list (GitHub ignores those)', () => {
    const list = topNode('- > [!NOTE]\n  > x\n')
    expect(list.type.name).toBe('bulletList')
    let sawAlert = false
    list.descendants((n) => {
      if (n.type.name === 'alert') sawAlert = true
    })
    expect(sawAlert).toBe(false)
  })

  const cases: Record<string, string> = {
    simple: '> [!NOTE]\n> Useful information.\n',
    rich: '> [!IMPORTANT]\n> **Bold** and a [link](https://x.y).\n>\n> - item one\n> - item two\n>\n> ```js\n> code()\n> ```\n',
    emptyBody: '> [!CAUTION]\n',
    afterParagraph: 'Intro.\n\n> [!TIP]\n> A tip.\n\nOutro.\n',
    adjacent: '> [!NOTE]\n> One.\n\n> [!WARNING]\n> Two.\n',
    quoteWithMarkerText: '> \[!NOTE\] not an alert\n'
  }
  for (const [name, src] of Object.entries(cases)) {
    it(`${name}: round-trips (fresh)`, () => {
      expect(html(fresh(src))).toBe(html(src))
      const once = fresh(src)
      expect(fresh(once)).toBe(once)
    })
    it(`${name}: round-trips (preserved)`, () => {
      expect(preserved(src)).toBe(src)
    })
  }

  it('writes the marker in upper case on its own line', () => {
    expect(fresh('> [!note]\n> Text\n')).toBe('> [!NOTE]\n> Text\n')
  })
})
