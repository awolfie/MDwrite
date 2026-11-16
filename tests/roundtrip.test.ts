import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fresh, preserved, html } from './helpers'

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

const cases: Record<string, string> = {
  paragraph: 'Hello world\n',
  emphasis: 'Some **bold** and *italic* and ~~strike~~ and `code`.\n',
  nestedMarks: '***bold italic*** and **bold `code`** and [*link*](http://x.y)\n',
  headings: '# One\n\n## Two\n\n###### Six\n',
  bulletList: '- a\n- b\n  - c\n- d\n',
  orderedList: '3. three\n4. four\n',
  parenList: '1) one\n2) two\n',
  looseList: '- a\n\n- b\n',
  taskList: '- [ ] todo\n- [x] done\n',
  mixedTaskList: '- [ ] todo\n- not a task\n',
  adjacentLists: '- a\n- b\n\n* c\n* d\n',
  adjacentOrdered: '1. a\n\n1) b\n',
  blockquote: '> quote\n> more\n\n> another\n',
  codeFence: '```python\nprint("hi")\n\n# comment\n```\n',
  codeWithFence: '````\n```\ninside\n```\n````\n',
  indentedCode: '    code line\n    second\n',
  hr: 'a\n\n***\n\nb\n',
  table: '| a | b |\n| --- | :-: |\n| 1 | 2 |\n',
  tablePipes: '| a |\n| - |\n| x \| y |\n| `p\|q` |\n',
  image: '![alt *text*](a/b.png "T")\n',
  imageSpaces: '![x](<my pic.png>)\n',
  link: '[text](https://e.com/a_(b) "title")\n',
  autolink: '<https://example.com/x>\n',
  bareUrl: 'Visit https://example.com today.\n',
  hardBreak: 'a\\nb\n',
  hardBreakSpaces: 'a  \nb\n',
  brTag: 'a<br>b\n',
  htmlBlock: '<details>\n<summary>Hi</summary>\n\nBody\n\n</details>\n',
  htmlInline: 'Press <kbd>Ctrl</kbd>+<kbd>S</kbd>\n',
  htmlMarks: 'H<sub>2</sub>O, x<sup>2</sup>, <kbd>Ctrl</kbd>, <b>bold</b> <span>raw</span> <sub>open\n',
  entities: '&copy; &amp; &lt;tag&gt; &nbsp;x\n',
  escapes: '\# not heading\n\n\- not list\n\n1\. not list\n\n\*not em\*\n',
  specialText: 'a_b_c 2*3*4 [brackets] <angle> `tick\n',
  frontMatter: '---\ntitle: x\n---\n\nBody\n',
  emptyListItem: '- a\n-\n- c\n',
  headingInList: '- # Heading\n- b\n',
  codeInList: '- ```\n  code\n  ```\n- b\n',
  nestedQuoteList: '> - a\n>   > b\n',
  referenceLinks: '[a][r]\n\n[r]: /url "t"\n'
}

describe('Markdown round trip (fresh serialization)', () => {
  for (const [name, src] of Object.entries(cases)) {
    it(`${name}: renders identically`, () => {
      expect(html(fresh(src))).toBe(html(src))
    })
    it(`${name}: is stable on a second pass`, () => {
      const once = fresh(src)
      expect(fresh(once)).toBe(once)
    })
  }

  it('kitchen sink renders identically', () => {
    const src = fixture('kitchen-sink.md').replace(/^---[\s\S]*?---\n/, '')
    expect(html(fresh(src))).toBe(html(src))
  })
})

describe('Markdown round trip (source preserved)', () => {
  it('writes an unedited file back unchanged', () => {
    const src = fixture('kitchen-sink.md')
    expect(preserved(src)).toBe(src)
  })

  for (const [name, src] of Object.entries(cases)) {
    it(`${name}: renders identically`, () => {
      expect(html(preserved(src))).toBe(html(src))
    })
  }
})

describe('Editing keeps the rest of the file untouched', () => {
  it('only the edited block changes', async () => {
    const { schema } = await import('./helpers')
    const { parseMarkdown, serializeMarkdown } = await import('../src/renderer/src/markdown')
    const src = fixture('kitchen-sink.md')
    const { doc, source } = parseMarkdown(schema, src)
    // Find the "Loose list:" paragraph and append text to it, as typing would.
    let index = -1
    doc.forEach((child, _o, i) => {
      if (child.textContent === 'Loose list:') index = i
    })
    const para = doc.child(index)
    const edited = para.copy(para.content.addToEnd(schema.text(' (edited)')))
    const newDoc = doc.copy(doc.content.replaceChild(index, edited))
    const out = serializeMarkdown(newDoc, { source })
    expect(out).toBe(src.replace('Loose list:', 'Loose list: (edited)'))
  })
})

describe('Large documents', () => {
  it('parses and serializes ~1MB of Markdown quickly', () => {
    const chunk = fixture('kitchen-sink.md').replace(/^---[\s\S]*?---\n/, '')
    const big = Array.from({ length: Math.ceil(1_100_000 / chunk.length) }, () => chunk).join('\n')
    expect(big.length).toBeGreaterThan(1_000_000)
    const t0 = performance.now()
    const out = fresh(big)
    const t1 = performance.now()
    preserved(big)
    const t2 = performance.now()
    expect(out.length).toBeGreaterThan(900_000)
    expect(t1 - t0).toBeLessThan(5000)
    expect(t2 - t1).toBeLessThan(5000)
    console.log(`1MB: fresh round trip ${Math.round(t1 - t0)}ms, preserved ${Math.round(t2 - t1)}ms`)
  })
})
