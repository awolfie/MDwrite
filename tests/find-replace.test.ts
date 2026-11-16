// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { FindReplace } from '../src/renderer/src/editor/find-replace'

// jsdom lacks layout APIs that ProseMirror's scrollIntoView uses.
beforeAll(() => {
  const rect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }
  const rects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => rect as DOMRect
  Range.prototype.getClientRects = rects
  Element.prototype.getClientRects = rects
  document.elementFromPoint = () => null
})

let editor: Editor | undefined

function make(content: string): Editor {
  editor = new Editor({ extensions: [StarterKit, FindReplace], content })
  return editor
}

function storage(e: Editor) {
  return e.storage.findReplace
}

function selectedText(e: Editor): string {
  const { from, to } = e.state.selection
  return e.state.doc.textBetween(from, to)
}

afterEach(() => {
  editor?.destroy()
  editor = undefined
})

describe('FindReplace', () => {
  it('finds all occurrences', () => {
    const e = make('<p>foo bar foo</p><p>another foo</p>')
    e.commands.setSearchTerm('foo')
    expect(storage(e).results).toHaveLength(3)
    expect(storage(e).currentIndex).toBe(0)
    for (const r of storage(e).results) {
      expect(e.state.doc.textBetween(r.from, r.to)).toBe('foo')
    }
  })

  it('returns no results and index -1 for no match or empty term', () => {
    const e = make('<p>hello</p>')
    e.commands.setSearchTerm('zzz')
    expect(storage(e).results).toEqual([])
    expect(storage(e).currentIndex).toBe(-1)
    e.commands.setSearchTerm('')
    expect(storage(e).results).toEqual([])
    expect(e.commands.findNext()).toBe(false)
    expect(e.commands.findPrevious()).toBe(false)
  })

  it('is case-insensitive by default and honours caseSensitive', () => {
    const e = make('<p>Foo foo FOO</p>')
    e.commands.setSearchTerm('foo')
    expect(storage(e).results).toHaveLength(3)
    e.commands.setSearchOptions({ caseSensitive: true })
    expect(storage(e).results).toHaveLength(1)
    expect(storage(e).caseSensitive).toBe(true)
    e.commands.setSearchOptions({ caseSensitive: false })
    expect(storage(e).results).toHaveLength(3)
  })

  it('handles characters whose lowercase has a different length', () => {
    // U+0130 lowercases to two code units; positions must still be right.
    const e = make('<p>İİ foo</p>')
    e.commands.setSearchTerm('FOO')
    const [r] = storage(e).results
    expect(storage(e).results).toHaveLength(1)
    expect(e.state.doc.textBetween(r.from, r.to)).toBe('foo')
  })

  it('supports whole-word matching', () => {
    const e = make('<p>cat concat cat_x cat. cats Cat é-cat écat</p>')
    e.commands.setSearchTerm('cat')
    expect(storage(e).results.length).toBe(8)
    e.commands.setSearchOptions({ wholeWord: true })
    // "cat", "cat.", "Cat", "é-cat"
    expect(storage(e).results).toHaveLength(4)
    expect(storage(e).wholeWord).toBe(true)
  })

  it('does not match across paragraphs', () => {
    const e = make('<p>foo</p><p>bar</p>')
    e.commands.setSearchTerm('foobar')
    expect(storage(e).results).toHaveLength(0)
    e.commands.setSearchTerm('foo bar')
    expect(storage(e).results).toHaveLength(0)
  })

  it('matches across bold/plain boundaries within a paragraph', () => {
    const e = make('<p>foo<strong>bar</strong></p>')
    e.commands.setSearchTerm('foobar')
    expect(storage(e).results).toHaveLength(1)
    const [r] = storage(e).results
    expect(e.state.doc.textBetween(r.from, r.to)).toBe('foobar')
  })

  it('treats regex special characters literally', () => {
    const e = make('<p>a.b axb (x) x a.b</p>')
    e.commands.setSearchTerm('a.b')
    expect(storage(e).results).toHaveLength(2)
    e.commands.setSearchTerm('(x)')
    expect(storage(e).results).toHaveLength(1)
    e.commands.setSearchTerm('[')
    expect(storage(e).results).toHaveLength(0)
    e.commands.setSearchTerm('\\')
    expect(storage(e).results).toHaveLength(0)
  })

  it('keeps positions correct around a hard break', () => {
    const e = make('<p>foo<br>bar foo<br>foo</p>')
    e.commands.setSearchTerm('foo')
    const results = storage(e).results
    expect(results).toHaveLength(3)
    for (const r of results) expect(e.state.doc.textBetween(r.from, r.to)).toBe('foo')
    e.commands.setSearchTerm('foobar')
    expect(storage(e).results).toHaveLength(0)
    e.commands.setSearchTerm('bar')
    const [r] = storage(e).results
    expect(e.state.doc.textBetween(r.from, r.to)).toBe('bar')
  })

  it('findNext / findPrevious wrap and set the selection', () => {
    const e = make('<p>foo one foo two foo</p>')
    e.commands.setSearchTerm('foo')
    const { results } = storage(e)
    expect(storage(e).currentIndex).toBe(0)

    expect(e.commands.findNext()).toBe(true)
    expect(storage(e).currentIndex).toBe(1)
    expect(e.state.selection.from).toBe(results[1].from)
    expect(e.state.selection.to).toBe(results[1].to)
    expect(selectedText(e)).toBe('foo')

    e.commands.findNext()
    expect(storage(e).currentIndex).toBe(2)
    e.commands.findNext()
    expect(storage(e).currentIndex).toBe(0)
    expect(e.state.selection.from).toBe(results[0].from)

    e.commands.findPrevious()
    expect(storage(e).currentIndex).toBe(2)
    expect(e.state.selection.from).toBe(results[2].from)
    e.commands.findPrevious()
    expect(storage(e).currentIndex).toBe(1)
  })

  it('starts at the first match at or after the selection', () => {
    const e = make('<p>foo one foo two foo</p>')
    e.commands.setTextSelection(9)
    e.commands.setSearchTerm('foo')
    expect(storage(e).currentIndex).toBe(1)
    e.commands.setTextSelection(e.state.doc.content.size - 1)
    e.commands.setSearchTerm('foo')
    expect(storage(e).currentIndex).toBe(0) // wrapped
  })

  it('replaceCurrent replaces and advances', () => {
    const e = make('<p>foo and foo and foo</p>')
    e.commands.setSearchTerm('foo')
    expect(e.commands.replaceCurrent('bazz')).toBe(true)
    expect(e.getText()).toBe('bazz and foo and foo')
    expect(storage(e).results).toHaveLength(2)
    expect(storage(e).currentIndex).toBe(0)
    expect(selectedText(e)).toBe('foo')
    expect(e.state.selection.from).toBe(storage(e).results[0].from)

    e.commands.replaceCurrent('')
    expect(e.getText()).toBe('bazz and  and foo')
    e.commands.replaceCurrent('x')
    expect(e.getText()).toBe('bazz and  and x')
    expect(storage(e).results).toHaveLength(0)
    expect(storage(e).currentIndex).toBe(-1)
    expect(e.commands.replaceCurrent('y')).toBe(false)
  })

  it('replaceCurrent does not loop when the replacement contains the term', () => {
    const e = make('<p>a a a</p>')
    e.commands.setSearchTerm('a')
    e.commands.replaceCurrent('aa')
    expect(e.getText()).toBe('aa a a')
    expect(storage(e).results).toHaveLength(4)
    // advanced past the replacement
    expect(storage(e).currentIndex).toBe(2)
  })

  it('replaceCurrent keeps the marks of the first matched character', () => {
    const e = make('<p>x <strong>foo</strong> y</p>')
    e.commands.setSearchTerm('foo')
    e.commands.replaceCurrent('quux')
    expect(e.getHTML()).toBe('<p>x <strong>quux</strong> y</p>')
  })

  it('replaceAll replaces everything in one undo step', () => {
    const html = '<p>foo bar foo</p><p>Foo <strong>foo</strong></p>'
    const e = make(html)
    const before = e.getHTML()
    e.commands.setSearchTerm('foo')
    expect(e.commands.replaceAll('longer')).toBe(true)
    expect(storage(e).lastReplaceCount).toBe(4)
    expect(e.getHTML()).toBe(
      '<p>longer bar longer</p><p>longer <strong>longer</strong></p>'
    )
    expect(storage(e).results).toHaveLength(0)

    e.commands.undo()
    expect(e.getHTML()).toBe(before)
  })

  it('replaceAll with a shorter or empty replacement', () => {
    const e = make('<p>foofoo foo</p>')
    e.commands.setSearchTerm('foo')
    e.commands.replaceAll('')
    expect(e.getText()).toBe(' ')
    expect(storage(e).lastReplaceCount).toBe(3)
  })

  it('replaceAll returns false when nothing matches', () => {
    const e = make('<p>hello</p>')
    e.commands.setSearchTerm('zzz')
    expect(e.commands.replaceAll('x')).toBe(false)
  })

  it('updates results after an edit', () => {
    const e = make('<p>foo bar</p>')
    e.commands.setSearchTerm('foo')
    expect(storage(e).results).toHaveLength(1)
    e.commands.insertContentAt(e.state.doc.content.size - 1, ' foo foo')
    expect(storage(e).results).toHaveLength(3)
    e.commands.setContent('<p>nothing</p>')
    expect(storage(e).results).toHaveLength(0)
    expect(storage(e).currentIndex).toBe(-1)
    e.commands.setContent('<p>foo</p>')
    expect(storage(e).results).toHaveLength(1)
  })

  it('renders decorations for matches and the current match', () => {
    const e = make('<p>foo bar foo</p>')
    e.commands.setSearchTerm('foo')
    const dom = e.view.dom
    expect(dom.querySelectorAll('.search-match')).toHaveLength(2)
    expect(dom.querySelectorAll('.search-match-current')).toHaveLength(1)

    e.commands.findNext()
    const current = dom.querySelectorAll('.search-match-current')
    expect(current).toHaveLength(1)
    const all = Array.from(dom.querySelectorAll('.search-match'))
    expect(all.indexOf(current[0])).toBe(1)

    e.commands.clearSearch()
    expect(dom.querySelectorAll('.search-match')).toHaveLength(0)
    expect(storage(e).searchTerm).toBe('')
    expect(storage(e).results).toEqual([])
    expect(storage(e).currentIndex).toBe(-1)
  })

  it('handles a ~1MB document and caps results at 10000', () => {
    const para = '<p>' + 'lorem ipsum dolor sit amet '.repeat(40) + '</p>'
    const e = make(para.repeat(1000)) // ~1.1MB of text
    const t0 = Date.now()
    e.commands.setSearchTerm('lorem')
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(storage(e).results).toHaveLength(10000)
    expect(storage(e).truncated).toBe(true)

    e.commands.setSearchTerm('amet')
    expect(storage(e).results).toHaveLength(10000)
    e.commands.setSearchTerm('zzzz')
    expect(storage(e).truncated).toBe(false)
  })
})
