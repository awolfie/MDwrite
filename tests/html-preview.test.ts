// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { previewHasContent, renderHtmlPreview } from '../src/renderer/src/editor/html-preview'

function render(html: string, resolveSrc?: (s: string) => string): DocumentFragment {
  return renderHtmlPreview(html, document, resolveSrc ? { resolveSrc } : undefined)
}

function htmlOf(fragment: DocumentFragment): string {
  const div = document.createElement('div')
  div.appendChild(fragment.cloneNode(true))
  return div.innerHTML
}

describe('renderHtmlPreview', () => {
  it('keeps a standalone br and counts it as content', () => {
    const f = render('<br>')
    expect(f.querySelector('br')).not.toBeNull()
    expect(previewHasContent(f)).toBe(true)
  })

  it('renders details/summary with open set', () => {
    const f = render('<details><summary>Title</summary>Body</details>')
    const d = f.querySelector('details')!
    expect(d.hasAttribute('open')).toBe(true)
    expect(d.querySelector('summary')!.textContent).toBe('Title')
    expect(previewHasContent(f)).toBe(true)
  })

  it('handles an unclosed details block', () => {
    const f = render('<details>\n<summary>Hi</summary>')
    const d = f.querySelector('details')!
    expect(d).not.toBeNull()
    expect(d.hasAttribute('open')).toBe(true)
    expect(d.querySelector('summary')!.textContent).toBe('Hi')
  })

  it('shows nothing for a closing tag alone', () => {
    const f = render('</details>')
    expect(previewHasContent(f)).toBe(false)
    expect(f.childNodes.length).toBe(0)
  })

  it('shows nothing for a comment alone', () => {
    const f = render('<!-- just a comment -->')
    expect(previewHasContent(f)).toBe(false)
    expect(htmlOf(f)).not.toContain('comment')
  })

  it('removes comments between content', () => {
    expect(htmlOf(render('a<!-- x -->b'))).toBe('ab')
  })

  it('keeps img width and calls resolveSrc for relative paths', () => {
    const resolve = vi.fn((s: string) => `file:///repo/${s}`)
    const f = render('<img src="x.png" width="200" alt="X">', resolve)
    const img = f.querySelector('img')!
    expect(resolve).toHaveBeenCalledWith('x.png')
    expect(img.getAttribute('src')).toBe('file:///repo/x.png')
    expect(img.getAttribute('width')).toBe('200')
    expect(img.getAttribute('alt')).toBe('X')
    expect(previewHasContent(f)).toBe(true)
  })

  it('removes a relative img when there is no resolver', () => {
    expect(render('<img src="x.png">').querySelector('img')).toBeNull()
  })

  it('removes an img without src', () => {
    expect(render('<img alt="nothing">', (s) => s).querySelector('img')).toBeNull()
  })

  it('keeps http images untouched and does not resolve them', () => {
    const resolve = vi.fn((s: string) => `x:${s}`)
    const f = render('<img src="https://example.com/a.png">', resolve)
    expect(f.querySelector('img')!.getAttribute('src')).toBe('https://example.com/a.png')
    expect(resolve).not.toHaveBeenCalled()
  })

  it('keeps data:image sources but drops javascript: sources', () => {
    const f = render('<img src="data:image/png;base64,AAAA"><img src="  JaVa\nScript:alert(1)">', (s) => s)
    const imgs = f.querySelectorAll('img')
    expect(imgs.length).toBe(1)
    expect(imgs[0].getAttribute('src')).toBe('data:image/png;base64,AAAA')
  })

  it('removes javascript: hrefs (case and whitespace insensitive)', () => {
    const f = render('<a href=" JaVa&#x09;Script:alert(1)">x</a>')
    const a = f.querySelector('a')!
    expect(a.hasAttribute('href')).toBe(false)
    expect(a.textContent).toBe('x')
  })

  it('removes data: and vbscript: hrefs', () => {
    expect(render('<a href="data:text/html,<b>x</b>">x</a>').querySelector('a')!.hasAttribute('href')).toBe(false)
    expect(render('<a href="vbscript:msgbox(1)">x</a>').querySelector('a')!.hasAttribute('href')).toBe(false)
  })

  it('keeps http, mailto, anchor and relative hrefs, with rel and no target', () => {
    for (const href of ['https://example.com/', 'http://a.b', 'mailto:a@b.c', '#sec', 'docs/x.md', '../y']) {
      const a = render(`<a href="${href}" target="_blank">x</a>`).querySelector('a')!
      expect(a.getAttribute('href')).toBe(href)
      expect(a.getAttribute('rel')).toBe('noopener noreferrer')
      expect(a.hasAttribute('target')).toBe(false)
    }
  })

  it('strips on* handlers, style, class and id', () => {
    const f = render('<p onclick="x()" style="color:red" class="c" id="i" onmouseover="y()">t</p>')
    const p = f.querySelector('p')!
    expect(p.attributes.length).toBe(0)
    expect(p.textContent).toBe('t')
  })

  it('drops script and style with their content', () => {
    const f = render('<script>alert(1)</script><style>p{color:red}</style><p>ok</p>')
    expect(htmlOf(f)).toBe('<p>ok</p>')
  })

  it('drops iframes, forms and svg with their content', () => {
    const f = render('<iframe src="x">fallback</iframe><form><input value="v">F</form><svg><text>S</text></svg>z')
    expect(htmlOf(f)).toBe('z')
  })

  it('unwraps unknown tags', () => {
    expect(htmlOf(render('<foo><b>bold</b> text</foo>'))).toBe('<b>bold</b> text')
  })

  it('keeps p align', () => {
    const p = render('<p align="center">hi</p>').querySelector('p')!
    expect(p.getAttribute('align')).toBe('center')
  })

  it('treats center like a centred div', () => {
    const d = render('<center>hi</center>').querySelector('div')!
    expect(d.getAttribute('align')).toBe('center')
    expect(d.textContent).toBe('hi')
  })

  it('keeps kbd, sub and sup', () => {
    const f = render('<kbd>Ctrl</kbd> H<sub>2</sub>O x<sup>2</sup>')
    expect(f.querySelector('kbd')!.textContent).toBe('Ctrl')
    expect(f.querySelector('sub')!.textContent).toBe('2')
    expect(f.querySelector('sup')!.textContent).toBe('2')
  })

  it('keeps tables with colspan', () => {
    const f = render('<table><tr><td colspan="2" style="x:y">a</td></tr></table>')
    expect(f.querySelector('table')).not.toBeNull()
    const td = f.querySelector('td')!
    expect(td.getAttribute('colspan')).toBe('2')
    expect(td.hasAttribute('style')).toBe(false)
    expect(previewHasContent(f)).toBe(true)
  })

  it('returns nodes owned by the target document', () => {
    const other = document.implementation.createHTMLDocument('x')
    const f = renderHtmlPreview('<p>a</p>', other)
    expect(f.querySelector('p')!.ownerDocument).toBe(other)
  })
})

describe('previewHasContent', () => {
  it('is false for whitespace only', () => {
    expect(previewHasContent(render('  \n '))).toBe(false)
  })

  it('is true for text, hr', () => {
    expect(previewHasContent(render('hello'))).toBe(true)
    expect(previewHasContent(render('<hr>'))).toBe(true)
  })

  it('is false for an empty div', () => {
    expect(previewHasContent(render('<div></div>'))).toBe(false)
  })
})
