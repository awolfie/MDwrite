// Resized pictures are written as <img src width>, the way GitHub READMEs size screenshots.
import { describe, expect, it } from 'vitest'
import { parseMarkdown, serializeMarkdown } from '../src/renderer/src/markdown'
import { fresh, preserved, html, schema } from './helpers'

const first = (md: string) => parseMarkdown(schema, md).doc.firstChild!

describe('Picture display size', () => {
  const cases: Record<string, string> = {
    block: '<img src="images/shot.png" alt="Screenshot" width="600">\n',
    inline: 'Before <img src="a b.png" alt="A &amp; B" width="200"> after.\n',
    heightOnly: '<img src="x.png" height="80">\n',
    selfClosing: '<img src="x.png" width="50" />\n'
  }
  for (const [name, md] of Object.entries(cases)) {
    it(`${name}: unedited file written back unchanged`, () => {
      expect(preserved(md)).toBe(md)
    })
    it(`${name}: renders the same after a full re-serialization, and is stable`, () => {
      const once = fresh(md)
      expect(html(once).replace(/ \/>/g, '>')).toBe(html(md).replace(/ \/>/g, '>'))
      expect(fresh(once)).toBe(once)
    })
  }

  it('reads <img width> as a picture with a size', () => {
    const p = first(cases.block)
    expect(p.type.name).toBe('paragraph')
    expect(p.firstChild!.type.name).toBe('image')
    expect(p.firstChild!.attrs).toMatchObject({ src: 'images/shot.png', alt: 'Screenshot', width: 600, height: null })
    expect(first(cases.inline).child(1).attrs).toMatchObject({ src: 'a b.png', alt: 'A & B', width: 200 })
  })

  it('keeps other <img> tags as HTML', () => {
    for (const md of ['<img src="x.png">\n', '<img src="x.png" width="50%">\n', '<img src="x.png" width="9" style="border:0">\n']) {
      expect(first(md).type.name).toBe('htmlBlock')
      expect(fresh(md)).toBe(md)
    }
  })

  it('writes a sized picture as <img> and an unsized one as ![]()', () => {
    const img = (attrs: Record<string, unknown>) =>
      serializeMarkdown(schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, schema.nodes.image.create(attrs))))
    expect(img({ src: 'p.png', alt: 'Say "hi"', width: 320 })).toBe('<img src="p.png" alt="Say &quot;hi&quot;" width="320">\n')
    expect(img({ src: 'p.png', alt: 'P' })).toBe('![P](p.png)\n')
  })
})
