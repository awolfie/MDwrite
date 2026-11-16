import { describe, expect, it } from 'vitest'
import {
  directoryToFileUrl,
  renderDocumentHtml,
  renderMarkdownBody
} from '../src/renderer/src/export/document-html'

const doc = (md: string, o: Partial<Parameters<typeof renderDocumentHtml>[1]> = {}) =>
  renderDocumentHtml(md, { title: 'T', mode: 'export', ...o })

describe('document shell', () => {
  it('is a complete standalone page', () => {
    const html = doc('# Hi')
    expect(html.startsWith('<!doctype html><html lang="en"><head><meta charset="utf-8">')).toBe(true)
    expect(html).toContain('<meta name="generator" content="MDwrite">')
    expect(html).toContain('<article class="markdown-body"><h1 id="hi">Hi</h1>')
    expect(html).toContain('max-width: 816px')
    expect(html).toContain('prefers-color-scheme: dark')
    expect(html).not.toContain('@page')
  })

  it('escapes the title', () => {
    const html = doc('x', { title: `A <b>&"'</b>` })
    expect(html).toContain('<title>A &lt;b&gt;&amp;&quot;&#39;&lt;/b&gt;</title>')
  })
})

describe('front matter', () => {
  const md = '---\ntitle: "From YAML"\ntags: [a]\n---\n\n# Body\n'

  it('is stripped from the body', () => {
    const body = renderMarkdownBody(md)
    expect(body).toContain('<h1 id="body">Body</h1>')
    expect(body).not.toContain('tags')
    expect(body).not.toContain('From YAML')
    expect(body).not.toContain('<hr')
  })

  it('supplies the title only when none is given', () => {
    expect(doc(md, { title: '' })).toContain('<title>From YAML</title>')
    expect(doc(md, { title: 'Given' })).toContain('<title>Given</title>')
    expect(doc('# x', { title: '' })).toContain('<title>Untitled</title>')
  })

  it('handles CRLF input', () => {
    expect(renderMarkdownBody('---\r\ntitle: x\r\n---\r\n\r\ntext')).toBe('<p>text</p>\n')
  })
})

describe('task lists', () => {
  it('renders checked and unchecked boxes', () => {
    const html = renderMarkdownBody('- [ ] todo\n- [x] done\n- [X] DONE\n')
    expect(html).toContain('<ul class="contains-task-list">')
    expect(html).toContain('<li class="task-list-item"><input type="checkbox" disabled> todo</li>')
    expect(html).toContain('<li class="task-list-item"><input type="checkbox" disabled checked> done</li>')
    expect(html).toContain('<input type="checkbox" disabled checked> DONE</li>')
    expect(html).not.toContain('[ ]')
    expect(html).not.toContain('[x]')
    expect(html).not.toContain('[X]')
  })

  it('marks only the task items in a mixed list', () => {
    const html = renderMarkdownBody('- plain\n- [x] task\n- [link](http://a.b)\n')
    expect(html).toContain('<li>plain</li>')
    expect(html).toContain('<li class="task-list-item"><input type="checkbox" disabled checked> task</li>')
    expect(html).toContain('<li><a href="http://a.b">link</a></li>')
    expect(html.match(/task-list-item/g)).toHaveLength(1)
  })

  it('works in ordered lists, loose lists and nesting', () => {
    expect(renderMarkdownBody('1. [ ] one\n')).toContain('<ol class="contains-task-list">')
    expect(renderMarkdownBody('- [ ] a\n\n- [x] b\n')).toContain(
      '<li class="task-list-item">\n<p><input type="checkbox" disabled> a</p>'
    )
    const nested = renderMarkdownBody('- parent\n  - [x] child\n')
    expect(nested).toContain('<li>parent\n<ul class="contains-task-list">')
  })

  it('requires whitespace or end after the marker', () => {
    expect(renderMarkdownBody('- [x]nope\n')).not.toContain('checkbox')
    expect(renderMarkdownBody('- [x]\n')).toContain('<input type="checkbox" disabled checked>')
    expect(renderMarkdownBody('- [y] no\n')).not.toContain('checkbox')
  })

  it('does not touch brackets outside list items', () => {
    expect(renderMarkdownBody('[ ] not a list\n')).toBe('<p>[ ] not a list</p>\n')
  })
})

describe('headings', () => {
  it('gets GitHub-style ids, deduplicated', () => {
    const html = renderMarkdownBody('# Hello, World!\n## Hello, World!\n### Hello, World!\n#### A `code` & B\n')
    expect(html).toContain('<h1 id="hello-world">')
    expect(html).toContain('<h2 id="hello-world-1">')
    expect(html).toContain('<h3 id="hello-world-2">')
    expect(html).toContain('<h4 id="a-code--b">')
  })

  it('restarts numbering for each render', () => {
    expect(renderMarkdownBody('# X')).toBe(renderMarkdownBody('# X'))
  })

  it('keeps unicode letters and skips empty slugs', () => {
    expect(renderMarkdownBody('# Über Café')).toContain('id="über-café"')
    expect(renderMarkdownBody('# !!!')).toContain('<h1>!!!</h1>')
  })
})

describe('content', () => {
  it('renders tables', () => {
    const html = renderMarkdownBody('| a | b |\n|---|:-:|\n| 1 | 2 |\n')
    expect(html).toContain('<table>')
    expect(html).toContain('<th>a</th>')
    expect(html).toContain('<td style="text-align:center">2</td>')
  })

  it('keeps relative image paths and external link hrefs', () => {
    const html = renderMarkdownBody('![alt](images/a%20b.png)\n\n[x](https://example.com/?a=1&b=2) <mailto:a@b.co>\n')
    expect(html).toContain('<img src="images/a%20b.png" alt="alt" />')
    expect(html).toContain('href="https://example.com/?a=1&amp;b=2"')
    expect(html).toContain('href="mailto:a@b.co"')
  })

  it('renders strikethrough and fenced code', () => {
    const html = renderMarkdownBody('~~gone~~\n\n```js\nlet a = 1 < 2\n```\n')
    expect(html).toContain('<s>gone</s>')
    expect(html).toContain('let a = 1 &lt; 2')
  })
})

describe('base href', () => {
  const baseOf = (html: string) => /<base href="([^"]*)">/.exec(html)?.[1]

  it('converts Windows paths', () => {
    const html = doc('x', { mode: 'print', baseDir: 'C:\\Users\\a b\\docs' })
    expect(baseOf(html)).toBe('file:///C:/Users/a%20b/docs/')
  })

  it('converts POSIX paths', () => {
    const html = doc('x', { mode: 'print', baseDir: '/home/x y/notes' })
    expect(baseOf(html)).toBe('file:///home/x%20y/notes/')
  })

  it('handles roots, trailing slashes, UNC and special characters', () => {
    expect(directoryToFileUrl('C:\\')).toBe('file:///C:/')
    expect(directoryToFileUrl('C:/docs/')).toBe('file:///C:/docs/')
    expect(directoryToFileUrl('/')).toBe('file:///')
    expect(directoryToFileUrl('\\\\srv\\share\\d')).toBe('file://srv/share/d/')
    expect(directoryToFileUrl('/a/#b/c?d/é')).toBe('file:///a/%23b/c%3Fd/%C3%A9/')
  })

  it('is print mode only, and only with a directory', () => {
    expect(doc('x', { mode: 'export', baseDir: '/home/x' })).not.toContain('<base')
    expect(doc('x', { mode: 'print', baseDir: null })).not.toContain('<base')
    expect(doc('x', { mode: 'print' })).not.toContain('<base')
  })
})

describe('print mode', () => {
  it('adds @page rules and drops the screen layout', () => {
    const html = doc('x', { mode: 'print' })
    expect(html).toContain('@page { margin: 1in; }')
    expect(html).toContain('white-space: pre-wrap')
    expect(html).toContain('break-inside: avoid')
    expect(html).not.toContain('max-width: 816px')
    expect(html).not.toContain('prefers-color-scheme')
  })

  it('sets the page size', () => {
    expect(doc('x', { mode: 'print', pageSize: 'letter' })).toContain('@page { margin: 1in; size: letter; }')
    expect(doc('x', { mode: 'print', pageSize: 'a4' })).toContain('@page { margin: 1in; size: A4; }')
    expect(doc('x', { mode: 'print', pageSize: 'legal', landscape: true })).toContain('@page { margin: 1in; size: legal landscape; }')
    expect(doc('x', { mode: 'print', pageSize: 'auto' })).not.toMatch(/@page[^}]*size:/)
  })

  it('ignores the page size in export mode', () => {
    expect(doc('x', { pageSize: 'a4' })).not.toContain('@page')
  })
})

describe('GitHub extras in export', () => {
  it('renders math as MathML (no fonts or scripts needed)', () => {
    const body = renderMarkdownBody('Inline $x^2$.\n\n$$\ny = mx + b\n$$\n')
    expect(body).toContain('class="math math-inline"')
    expect(body).toContain('class="math math-display"')
    expect(body).toContain('<math')
  })

  it('renders footnotes as a section at the end', () => {
    expect(renderMarkdownBody('A[^1].\n\n[^1]: Note.\n')).toContain('class="footnotes"')
  })
})

describe('Mermaid diagrams in export', () => {
  const md = '```mermaid\nflowchart LR\n  A --> B\n```\n\n```mermaid\nbroken\n```\n'
  it('uses the pre-rendered SVG, and falls back to code when there is none', () => {
    const out = doc(md, { diagrams: new Map([['flowchart LR\n  A --> B', '<svg id="d1"></svg>']]) })
    expect(out).toContain('<div class="mermaid-diagram"><svg id="d1"></svg></div>')
    expect(out).toContain('broken')
    expect(out.match(/<svg/g)).toHaveLength(1)
  })
})
