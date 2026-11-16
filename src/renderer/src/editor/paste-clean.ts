/**
 * Paste cleaner.
 *
 * Runs on clipboard HTML *before* ProseMirror parses it (wire into
 * `editorProps.transformPastedHTML`). It
 *   (a) turns source-specific markup (Word, Google Docs, LibreOffice, web pages)
 *       into the semantic HTML our schema understands, and
 *   (b) reports which kinds of formatting cannot be represented in Markdown and
 *       therefore get dropped, so the UI can show a notice.
 *
 * Only DOMParser is used (available in the Electron renderer and in jsdom).
 */

export type LostFormatting =
  | 'fonts'
  | 'font sizes'
  | 'colors'
  | 'highlighting'
  | 'underline'
  | 'alignment'
  | 'indentation'
  | 'superscript/subscript'
  | 'other'

export interface CleanResult {
  html: string
  lost: LostFormatting[]
}

const LOST_ORDER: LostFormatting[] = [
  'fonts',
  'font sizes',
  'colors',
  'highlighting',
  'underline',
  'alignment',
  'indentation',
  'superscript/subscript',
  'other'
]

// ---------------------------------------------------------------------------
// Tag tables
// ---------------------------------------------------------------------------

const HEADING_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']

const BLOCK_TAGS = new Set([
  'p',
  ...HEADING_TAGS,
  'blockquote',
  'ul',
  'ol',
  'li',
  'pre',
  'hr',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'caption',
  'colgroup',
  'col',
  'div',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'aside',
  'nav',
  'center',
  'figure',
  'figcaption',
  'details',
  'summary',
  'form',
  'fieldset',
  'hgroup',
  'dl',
  'dt',
  'dd',
  'address'
])
const BLOCK_SELECTOR = Array.from(BLOCK_TAGS).join(',')

/** Elements removed together with their content. */
const DROP_TAGS = new Set([
  'style',
  'script',
  'meta',
  'link',
  'title',
  'xml',
  'noscript',
  'template',
  'iframe',
  'object',
  'embed',
  'applet',
  'svg',
  'canvas',
  'audio',
  'video',
  'source',
  'track',
  'button',
  'select',
  'textarea',
  'option',
  'optgroup',
  'datalist',
  'map',
  'area',
  'base',
  'param',
  'frame',
  'frameset',
  'head'
])

/** Inline wrappers that are always unwrapped (their meaning, if any, is reported as lost). */
const UNWRAP_TAGS = new Set([
  'span',
  'font',
  'u',
  'ins',
  'mark',
  'small',
  'big',
  'abbr',
  'acronym',
  'label',
  'bdi',
  'bdo',
  'data',
  'time',
  'nobr',
  'picture',
  'math',
  'q',
  'wbr'
])

/** Block-ish containers that are flattened into paragraph boundaries. */
const DIV_TAGS = new Set([
  'div',
  'center',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'aside',
  'nav',
  'figure',
  'figcaption',
  'details',
  'summary',
  'form',
  'fieldset',
  'hgroup',
  'address',
  'dl',
  'dt',
  'dd'
])

/** Tags that survive into the output. */
const ALLOWED_TAGS = new Set([
  'sub',
  'sup',
  'kbd',
  'p',
  ...HEADING_TAGS,
  'blockquote',
  'ul',
  'ol',
  'li',
  'pre',
  'code',
  'hr',
  'br',
  'img',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'a',
  'strong',
  'em',
  's',
  'input'
])

const RENAME_TAGS: Record<string, string> = {
  b: 'strong',
  i: 'em',
  strike: 's',
  del: 's',
  tt: 'code',
  samp: 'code',
  cite: 'em',
  dfn: 'em',
  var: 'em'
}

const CELL_TAGS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th'])

// ---------------------------------------------------------------------------
// Small DOM helpers
// ---------------------------------------------------------------------------

const NON_WS = /[^\s ​﻿]/

function tagOf(el: Element): string {
  return el.localName.toLowerCase()
}

function isElement(n: Node | null | undefined): n is Element {
  return !!n && n.nodeType === 1
}

function hasText(el: Element): boolean {
  return NON_WS.test(el.textContent ?? '')
}

function hasOwnText(el: Element): boolean {
  for (const c of Array.from(el.childNodes)) {
    if (c.nodeType === 3 && NON_WS.test((c as Text).data)) return true
  }
  return false
}

function containsBlock(el: Element): boolean {
  return el.querySelector(BLOCK_SELECTOR) !== null
}

function unwrap(el: Element): void {
  const parent = el.parentNode
  if (!parent) return
  while (el.firstChild) parent.insertBefore(el.firstChild, el)
  parent.removeChild(el)
}

function rename(el: Element, tag: string): Element {
  const n = el.ownerDocument.createElement(tag)
  for (const a of Array.from(el.attributes)) {
    try {
      n.setAttribute(a.name, a.value)
    } catch {
      /* invalid attribute name from a broken source: skip it */
    }
  }
  while (el.firstChild) n.appendChild(el.firstChild)
  el.replaceWith(n)
  return n
}

function wrapChildren(el: Element, tag: string): Element {
  const w = el.ownerDocument.createElement(tag)
  while (el.firstChild) w.appendChild(el.firstChild)
  el.appendChild(w)
  return w
}

function allElements(root: Element): Element[] {
  return Array.from(root.querySelectorAll('*'))
}

// ---------------------------------------------------------------------------
// CSS helpers
// ---------------------------------------------------------------------------

type Style = Record<string, string>

function splitOutside(s: string, sep: string): string[] {
  const parts: string[] = []
  let cur = ''
  let quote = ''
  let depth = 0
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = ''
      cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      cur += ch
    } else if (ch === '(') {
      depth++
      cur += ch
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1)
      cur += ch
    } else if (ch === sep && depth === 0) {
      parts.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  parts.push(cur)
  return parts
}

function parseStyle(attr: string | null): Style {
  const out: Style = {}
  if (!attr) return out
  for (const decl of splitOutside(attr, ';')) {
    const i = decl.indexOf(':')
    if (i < 0) continue
    const name = decl.slice(0, i).trim().toLowerCase()
    const value = decl
      .slice(i + 1)
      .replace(/!important\s*$/i, '')
      .trim()
    if (name && value) out[name] = value
  }
  return out
}

/** Expand the `font` shorthand into longhands (only where the longhand is absent). */
function expandStyle(style: Style): Style {
  const f = style['font']
  if (!f) return style
  const m =
    /^((?:(?:italic|oblique|normal|small-caps|bold|bolder|lighter|[1-9]00)\s+)*)(\d*\.?\d+[a-z%]*|xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger)(?:\/\S+)?\s+(.+)$/i.exec(
      f.trim()
    )
  if (!m) return style
  const prefix = m[1].toLowerCase()
  if (!style['font-style'] && /\b(italic|oblique)\b/.test(prefix)) style['font-style'] = 'italic'
  if (!style['font-weight']) {
    const w = /\b(bolder|bold|lighter|[1-9]00)\b/.exec(prefix)
    if (w) style['font-weight'] = w[1]
  }
  if (!style['font-size']) style['font-size'] = m[2]
  if (!style['font-family']) style['font-family'] = m[3]
  return style
}

function stripPrefix(v: string): string {
  return v.replace(/^-(webkit|moz)-/, '')
}

function parseWeight(v?: string): boolean | undefined {
  if (!v) return undefined
  const s = v.trim().toLowerCase()
  if (s === 'bold' || s === 'bolder') return true
  if (s === 'normal' || s === 'lighter') return false
  if (/^\d+$/.test(s)) return parseInt(s, 10) >= 600
  return undefined
}

function parseItalic(v?: string): boolean | undefined {
  if (!v) return undefined
  const s = v.trim().toLowerCase()
  if (s === 'italic' || s === 'oblique' || s.startsWith('oblique ')) return true
  if (s === 'normal') return false
  return undefined
}

function splitFamilies(v: string): string[] {
  return splitOutside(v, ',')
    .map((s) => s.trim().replace(/^["']|["']$/g, '').trim().toLowerCase())
    .filter(Boolean)
}

const MONO_RE =
  /(courier|consolas|menlo|monaco|monospace|source code|roboto mono|lucida console|fira code|fira mono|dejavu sans mono|cascadia|sf mono|jetbrains mono|liberation mono|ubuntu mono|andale mono|inconsolata|droid sans mono)/i

function isMono(family: string): boolean {
  const parts = splitFamilies(family)
  if (!parts.length) return false
  return MONO_RE.test(parts[0]) || parts[parts.length - 1] === 'monospace'
}

const NEUTRAL_FAMILIES = new Set([
  'inherit',
  'initial',
  'unset',
  'revert',
  'default',
  'serif',
  'sans-serif',
  'system-ui',
  'ui-sans-serif',
  'ui-serif'
])

function isNeutralFamily(family: string): boolean {
  const parts = splitFamilies(family)
  return parts.every((p) => NEUTRAL_FAMILIES.has(p))
}

type Rgba = [number, number, number, number]

function parseRgb(v: string): Rgba | null {
  const s = v.trim().toLowerCase()
  let m = /^#([0-9a-f]{3,8})$/.exec(s)
  if (m) {
    let h = m[1]
    if (h.length === 3 || h.length === 4) h = h.replace(/./g, (c) => c + c)
    if (h.length !== 6 && h.length !== 8) return null
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), a]
  }
  m = /^rgba?\(([^)]*)\)$/.exec(s)
  if (m) {
    const nums = m[1].split(/[\s,/]+/).filter(Boolean)
    if (nums.length < 3) return null
    const ch = (t: string): number => (t.endsWith('%') ? parseFloat(t) * 2.55 : parseFloat(t))
    const a = nums[3] === undefined ? 1 : nums[3].endsWith('%') ? parseFloat(nums[3]) / 100 : parseFloat(nums[3])
    const rgb: Rgba = [ch(nums[0]), ch(nums[1]), ch(nums[2]), a]
    return rgb.some((n) => Number.isNaN(n)) ? null : rgb
  }
  return null
}

const TEXT_COLOR_DEFAULTS = new Set([
  'inherit',
  'initial',
  'unset',
  'revert',
  'currentcolor',
  'windowtext',
  'auto',
  'black',
  'text',
  'transparent',
  'canvastext',
  'none',
  'default'
])

/** True for colours that are just "normal text" (black, near-black, inherit...). */
function isDefaultTextColor(v: string): boolean {
  const c = v.trim().toLowerCase()
  if (!c || TEXT_COLOR_DEFAULTS.has(c)) return true
  if (c.startsWith('#') || c.startsWith('rgb')) {
    const rgb = parseRgb(c)
    if (!rgb) return true
    return rgb[3] === 0 || Math.max(rgb[0], rgb[1], rgb[2]) <= 0x33
  }
  if (c.startsWith('hsl')) return false
  if (/^[a-z-]+\(/.test(c)) return true // var(), color-mix(), calc()...
  return false // named colour
}

const BG_IGNORE = new Set([
  'transparent',
  'none',
  'inherit',
  'initial',
  'unset',
  'revert',
  'white',
  'auto',
  'window',
  'currentcolor',
  'windowtext',
  'default'
])

const COMMON_COLOR_NAMES = new Set([
  'white',
  'black',
  'red',
  'green',
  'blue',
  'yellow',
  'orange',
  'pink',
  'purple',
  'cyan',
  'magenta',
  'lime',
  'aqua',
  'teal',
  'silver',
  'gray',
  'grey',
  'brown',
  'gold',
  'navy',
  'maroon',
  'olive',
  'lightgray',
  'lightgrey',
  'lightyellow',
  'lightblue',
  'lightgreen',
  'darkgray',
  'darkgrey',
  'darkblue',
  'darkred',
  'darkgreen',
  'whitesmoke'
])

function extractBgColor(v: string): string | null {
  const m = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/i.exec(v)
  if (m) return m[0]
  for (const t of v.toLowerCase().split(/\s+/)) if (COMMON_COLOR_NAMES.has(t)) return t
  return null
}

function isMeaningfulBackground(prop: string, v: string): boolean {
  let c = v.trim().toLowerCase()
  if (prop === 'background') {
    const x = extractBgColor(c)
    if (!x) return false
    c = x
  }
  if (!c || c.startsWith('var(') || BG_IGNORE.has(c)) return false
  if (c.startsWith('#') || c.startsWith('rgb')) {
    const rgb = parseRgb(c)
    if (!rgb) return false
    return rgb[3] !== 0 && Math.min(rgb[0], rgb[1], rgb[2]) < 240
  }
  return true
}

function isPositiveLength(v?: string): boolean {
  if (!v) return false
  const m = /^(-?\d*\.?\d+)/.exec(v.trim())
  return !!m && parseFloat(m[1]) > 0
}

/** Left component of a margin/padding shorthand. */
function shorthandLeft(v?: string): string | undefined {
  if (!v) return undefined
  const t = v.trim().split(/\s+/)
  if (t.length === 1) return t[0]
  if (t.length === 2 || t.length === 3) return t[1]
  return t[3]
}

// ---------------------------------------------------------------------------
// Raw string preprocessing
// ---------------------------------------------------------------------------

const VML_RE = /<!--\[if gte vml 1\]>([\s\S]*?)<!\[endif\]-->(\s*<!\[if !vml\]>)?/gi

function preprocess(html: string): string {
  let s = html
  const frag = /<!--\s*StartFragment\s*-->([\s\S]*?)<!--\s*EndFragment\s*-->/i.exec(s)
  if (frag) s = frag[1]

  // Word: VML image blocks. If a fallback <img> follows, drop the VML; otherwise
  // convert v:imagedata into an <img>.
  s = s.replace(VML_RE, (_all, inner: string, fallback?: string) => {
    if (fallback) return fallback
    const src = /<v:imagedata[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(inner)
    if (!src) return ''
    const url = src[1] ?? src[2] ?? src[3] ?? ''
    const title = /\so:title\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(inner)
    const alt = title ? (title[1] ?? title[2] ?? title[3] ?? '') : ''
    return `<img src="${url.replace(/"/g, '&quot;')}" alt="${alt.replace(/"/g, '&quot;')}">`
  })

  // Word: downlevel-revealed conditional comments, which HTML parsers see as junk.
  s = s.replace(/<!\[if[^>]*>/gi, '').replace(/<!\[endif\]>/gi, '')
  return s
}

// ---------------------------------------------------------------------------
// Cleaning state
// ---------------------------------------------------------------------------

interface Ctx {
  lost: Set<LostFormatting>
  sizesBody: Set<string>
  sizesHeading: Set<string>
}

// ---------------------------------------------------------------------------
// Phase: junk removal
// ---------------------------------------------------------------------------

function removeJunk(root: Element): void {
  const doc = root.ownerDocument
  // comments (0x80 === NodeFilter.SHOW_COMMENT)
  const walker = doc.createTreeWalker(root, 0x80)
  const comments: Node[] = []
  while (walker.nextNode()) comments.push(walker.currentNode)
  for (const c of comments) c.parentNode?.removeChild(c)

  for (const el of allElements(root)) {
    if (!el.isConnected) continue
    if (DROP_TAGS.has(tagOf(el))) el.remove()
  }
}

function handleNamespaced(root: Element): void {
  for (const el of allElements(root)) {
    if (!el.isConnected) continue
    const name = tagOf(el)
    if (!name.includes(':')) continue
    if (name === 'v:imagedata') {
      const src = el.getAttribute('src')
      const block = el.closest('p, div, li, td, th') ?? root
      if (src && !block.querySelector('img')) {
        const img = el.ownerDocument.createElement('img')
        img.setAttribute('src', src)
        const title = el.getAttribute('o:title')
        if (title) img.setAttribute('alt', title)
        el.replaceWith(img)
        continue
      }
      el.remove()
      continue
    }
    unwrap(el)
  }
}

// ---------------------------------------------------------------------------
// Phase: Word lists
// ---------------------------------------------------------------------------

const MSO_LIST_RE = /mso-list\s*:\s*l(\d+)\s+level(\d+)\s+lfo(\d+)/i
const MSO_IGNORE_RE = /mso-list\s*:\s*ignore/i

interface WordListInfo {
  lfo: string
  level: number
}

function wordListInfo(p: Element): WordListInfo | null {
  if (tagOf(p) !== 'p') return null
  const m = MSO_LIST_RE.exec(p.getAttribute('style') ?? '')
  if (!m) return null
  return { lfo: m[3], level: Math.max(1, parseInt(m[2], 10)) }
}

function extractMarker(p: Element): string {
  const marker = Array.from(p.querySelectorAll('span, font')).find((e) =>
    MSO_IGNORE_RE.test(e.getAttribute('style') ?? '')
  )
  if (!marker) return ''
  const text = (marker.textContent ?? '').replace(/[\s ]+/g, ' ').trim()
  marker.remove()
  return text
}

function isOrderedMarker(marker: string): boolean {
  return /^\(?(\d+(?:\.\d+)*[.)]?|[a-zA-Z]{1,4}[.)])$/.test(marker)
}

function markerStart(marker: string): number {
  const m = /^\(?(\d+(?:\.\d+)*)/.exec(marker)
  if (!m) return 1
  const parts = m[1].split('.')
  const n = parseInt(parts[parts.length - 1], 10)
  return Number.isFinite(n) ? n : 1
}

function nextSignificant(el: Element): Element | null {
  let n: Node | null = el.nextSibling
  while (n) {
    if (n.nodeType === 1) return n as Element
    if (n.nodeType === 3 && NON_WS.test((n as Text).data)) return null
    n = n.nextSibling
  }
  return null
}

interface Frame {
  lfo: string
  level: number
  list: Element
  lastLi: Element | null
}

function convertWordLists(root: Element): void {
  const doc = root.ownerDocument
  const cands = new Set(allElements(root).filter((p) => wordListInfo(p)))
  const done = new Set<Element>()
  for (const first of cands) {
    if (done.has(first) || !first.parentNode) continue
    const run: Element[] = []
    let cur: Element | null = first
    while (cur && cands.has(cur) && !done.has(cur)) {
      run.push(cur)
      cur = nextSignificant(cur)
    }
    const parent = first.parentNode
    const stack: Frame[] = []
    for (const p of run) {
      const info = wordListInfo(p)!
      const marker = extractMarker(p)
      const ordered = isOrderedMarker(marker)

      while (stack.length && stack[stack.length - 1].level > info.level) stack.pop()
      let top: Frame | undefined = stack[stack.length - 1]
      if (top && top.level === info.level && top.lfo !== info.lfo) {
        stack.pop()
        top = stack[stack.length - 1]
      }
      let frame: Frame
      if (top && top.level === info.level) {
        frame = top
      } else {
        const list = doc.createElement(ordered ? 'ol' : 'ul')
        if (ordered) {
          const start = markerStart(marker)
          if (start > 1) list.setAttribute('start', String(start))
        }
        if (top && top.lastLi) top.lastLi.appendChild(list)
        else parent.insertBefore(list, first)
        frame = { lfo: info.lfo, level: info.level, list, lastLi: null }
        stack.push(frame)
      }
      const li = doc.createElement('li')
      while (p.firstChild) li.appendChild(p.firstChild)
      frame.list.appendChild(li)
      frame.lastLi = li
      done.add(p)
    }
    for (const p of run) p.remove()
  }
}

// ---------------------------------------------------------------------------
// Phase: Word style classes (title, subtitle, quotes)
// ---------------------------------------------------------------------------

function convertWordClasses(root: Element): void {
  const doc = root.ownerDocument
  for (const p of Array.from(root.querySelectorAll('p'))) {
    const cls = p.getAttribute('class') ?? ''
    if (!cls) continue
    if (/(^|\s)MsoTitle(\s|$)/i.test(cls)) {
      rename(p, 'h1')
    } else if (/(^|\s)MsoSubtitle(\s|$)/i.test(cls)) {
      rename(p, 'h2')
    } else if (/(^|\s)Mso(Intense)?Quote(\s|$)/i.test(cls)) {
      const prev = p.previousElementSibling
      if (prev && tagOf(prev) === 'blockquote' && prev.hasAttribute('data-mdw-q') && nextSignificant(prev) === p) {
        prev.appendChild(p)
      } else {
        const bq = doc.createElement('blockquote')
        bq.setAttribute('data-mdw-q', '1')
        p.replaceWith(bq)
        bq.appendChild(p)
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Phase: divs, code blocks
// ---------------------------------------------------------------------------

/**
 * Non-final: inline-only div/center become <p>.
 * Final: every block-ish container is turned into <p> (inline-only) or unwrapped,
 * with loose inline runs wrapped into paragraphs.
 */
function normalizeDivs(root: Element, final: boolean): void {
  const tags = final ? DIV_TAGS : new Set(['div', 'center'])
  const els = allElements(root)
    .filter((e) => tags.has(tagOf(e)))
    .reverse()
  for (const el of els) {
    if (!el.isConnected) continue
    const tag = tagOf(el)
    if (!containsBlock(el)) {
      const p = rename(el, 'p')
      if (tag === 'center') p.setAttribute('align', 'center')
      if (tag === 'dt' && hasText(p)) wrapChildren(p, 'strong')
    } else if (final) {
      wrapInlineRuns(el)
      unwrap(el)
    }
  }
}

function wrapInlineRuns(el: Element): void {
  const doc = el.ownerDocument
  const flush = (run: Node[]): void => {
    if (!run.length) return
    const meaningful = run.some((n) => {
      if (n.nodeType === 3) return NON_WS.test((n as Text).data)
      if (isElement(n)) return hasText(n) || tagOf(n) === 'img' || n.querySelector('img, input') !== null
      return false
    })
    if (meaningful) {
      const p = doc.createElement('p')
      el.insertBefore(p, run[0])
      for (const n of run) p.appendChild(n)
    } else {
      for (const n of run) n.parentNode?.removeChild(n)
    }
  }
  let run: Node[] = []
  for (const child of Array.from(el.childNodes)) {
    if (isElement(child) && BLOCK_TAGS.has(tagOf(child))) {
      flush(run)
      run = []
    } else {
      run.push(child)
    }
  }
  flush(run)
}

function familyOf(el: Element): string | null {
  const style = expandStyle(parseStyle(el.getAttribute('style')))
  if (style['font-family']) return style['font-family']
  if (tagOf(el) === 'font' && el.getAttribute('face')) return el.getAttribute('face')
  return null
}

type CodeState = 'code' | 'blank' | 'other'

function codeState(p: Element): CodeState {
  if (!hasText(p)) return 'blank'
  const walker = p.ownerDocument.createTreeWalker(p, 0x4) // SHOW_TEXT
  let any = false
  while (walker.nextNode()) {
    const t = walker.currentNode as Text
    if (!NON_WS.test(t.data)) continue
    any = true
    let el: Element | null = t.parentElement
    let family: string | null = null
    while (el) {
      family = familyOf(el)
      if (family || el === p) break
      el = el.parentElement
    }
    if (!family || !isMono(family)) return 'other'
  }
  return any ? 'code' : 'blank'
}

function codeLine(p: Element): string {
  let out = ''
  const visit = (n: Node): void => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === 3) {
        out += (c as Text).data
          .replace(/\s*[\r\n]+\s*/g, ' ')
          .replace(/[   ]/g, ' ')
          .replace(/[​﻿]/g, '')
      } else if (isElement(c)) {
        if (tagOf(c) === 'br') out += '\n'
        else visit(c)
      }
    }
  }
  visit(p)
  return out
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
}

/** Consecutive paragraphs that are entirely monospace become one <pre><code>. */
function convertCodeParagraphs(root: Element): void {
  const doc = root.ownerDocument
  const seen = new Set<Element>()
  for (const first of Array.from(root.querySelectorAll('p'))) {
    if (!first.isConnected || seen.has(first)) continue
    const parent = first.parentElement
    if (!parent || tagOf(parent) === 'pre' || first.closest('td, th, pre')) continue
    if (codeState(first) !== 'code') continue

    // Collect the run of sibling paragraphs.
    const run: Element[] = [first]
    let cur = first.nextElementSibling
    while (cur && tagOf(cur) === 'p') {
      const st = codeState(cur)
      if (st === 'other') break
      run.push(cur)
      cur = cur.nextElementSibling
    }
    // Trim trailing blanks.
    while (run.length && codeState(run[run.length - 1]) === 'blank') run.pop()
    for (const p of run) seen.add(p)

    const pre = doc.createElement('pre')
    const code = doc.createElement('code')
    code.textContent = run.map(codeLine).join('\n')
    pre.appendChild(code)
    parent.insertBefore(pre, first)
    for (const p of run) p.remove()
  }
}

// ---------------------------------------------------------------------------
// Phase: style analysis + conversion to semantic markup
// ---------------------------------------------------------------------------

const NO_WRAP_TAGS = new Set([
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'ul',
  'ol',
  'pre',
  'hr',
  'br',
  'img',
  'input',
  'colgroup',
  'col'
])

const BG_SKIP_TAGS = new Set([
  'a',
  'code',
  'pre',
  'kbd',
  'samp',
  'blockquote',
  'div',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'aside',
  'nav',
  'figure',
  'center',
  'form',
  'body',
  'html'
])

const ALIGN_VALUES = new Set(['center', 'right', 'justify'])
const INDENT_TAGS = new Set(['p', 'div', ...HEADING_TAGS])

function processElement(el: Element, ctx: Ctx): void {
  const tag = tagOf(el)
  const style = expandStyle(parseStyle(el.getAttribute('style')))
  const inLink = el.closest('a') !== null
  const inCode = el.closest('pre, code, kbd, samp, tt') !== null
  const inPre = el.closest('pre') !== null
  const inHeading = el.closest(HEADING_TAGS.join(',')) !== null
  const text = hasText(el)
  const lost = ctx.lost

  // ---- lost-formatting detection -------------------------------------
  if (text && !inCode) {
    const family = style['font-family'] ?? (tag === 'font' ? el.getAttribute('face') : null)
    if (family && !isMono(family) && !isNeutralFamily(family)) lost.add('fonts')

    const color = style['color'] ?? (tag === 'font' ? el.getAttribute('color') : null)
    if (color && !inLink && !isDefaultTextColor(color)) lost.add('colors')

    if (tag === 'font' && el.hasAttribute('size')) lost.add('font sizes')
    if (tag === 'small' || tag === 'big') lost.add('font sizes')

    let bgMeaningful = false
    for (const prop of ['background-color', 'background', 'mso-highlight']) {
      if (style[prop] && isMeaningfulBackground(prop, style[prop])) bgMeaningful = true
    }
    const bgAttr = el.getAttribute('bgcolor')
    if (bgAttr && isMeaningfulBackground('background-color', bgAttr)) bgMeaningful = true
    if (tag === 'mark') lost.add('highlighting')
    else if (bgMeaningful) {
      if (CELL_TAGS.has(tag)) lost.add('other')
      else if (!BG_SKIP_TAGS.has(tag) && !inLink) lost.add('highlighting')
    }

    const fv = style['font-variant']
    const tt = style['text-transform']
    if ((fv && /small-caps/i.test(fv)) || (tt && /^(uppercase|lowercase|capitalize)$/i.test(tt))) lost.add('other')
  }

  const fs = style['font-size']
  if (fs && !inCode && hasOwnText(el)) {
    const norm = fs.toLowerCase().replace(/\s+/g, '')
    if (!['inherit', 'initial', 'unset', 'revert'].includes(norm)) {
      ;(inHeading ? ctx.sizesHeading : ctx.sizesBody).add(norm)
    }
  }

  const deco = `${style['text-decoration-line'] ?? ''} ${style['text-decoration'] ?? ''}`.toLowerCase()
  const underline = /\bunderline\b/.test(deco)
  const strike = /line-through/.test(deco)
  if (text && !inLink && (underline || tag === 'u' || tag === 'ins')) lost.add('underline')

  if (text && !['table', 'img', 'hr', 'col', 'colgroup'].includes(tag)) {
    const ta = style['text-align'] ? stripPrefix(style['text-align'].toLowerCase()) : ''
    const al = (el.getAttribute('align') ?? '').toLowerCase()
    if (ALIGN_VALUES.has(ta) || ALIGN_VALUES.has(al) || tag === 'center') lost.add('alignment')
  }

  if (text && INDENT_TAGS.has(tag) && !el.closest('li')) {
    const listLike = style['mso-list'] && !/^none$/i.test(style['mso-list'])
    if (!listLike) {
      if (
        isPositiveLength(style['margin-left']) ||
        isPositiveLength(style['padding-left']) ||
        isPositiveLength(style['text-indent']) ||
        isPositiveLength(shorthandLeft(style['margin'])) ||
        isPositiveLength(shorthandLeft(style['padding']))
      ) {
        lost.add('indentation')
      }
    }
  }

  const va = style['vertical-align']?.toLowerCase()
  // Word marks super/subscript with vertical-align; keep it as <sup>/<sub> (GitHub renders them).
  const vertical = text && !inPre && !BLOCK_TAGS.has(tag) ? (va === 'super' ? 'sup' : va === 'sub' ? 'sub' : null) : null

  // ---- conversion to semantic wrappers --------------------------------
  let bold = parseWeight(style['font-weight'])
  let italic = parseItalic(style['font-style'])
  let forceUnwrap = false

  if (tag === 'b' || tag === 'strong') {
    if (bold === false || /^docs-internal-guid/i.test(el.id)) forceUnwrap = true
    bold = undefined
  }
  if (tag === 'i' || tag === 'em' || tag === 'cite' || tag === 'dfn' || tag === 'var') {
    if (italic === false) forceUnwrap = true
    italic = undefined
  }

  const family = style['font-family'] ?? (tag === 'font' ? el.getAttribute('face') : null)
  const mono = !!family && isMono(family)

  const canWrap = text && !containsBlock(el) && !NO_WRAP_TAGS.has(tag)
  const wraps: string[] = []
  if (canWrap && !inPre) {
    if (bold === true && !inHeading && !el.closest('th') && !el.closest('strong, b')) wraps.push('strong')
    if (italic === true && !el.closest('em, i, cite, dfn, var')) wraps.push('em')
    if (strike && !el.closest('s, del, strike')) wraps.push('s')
    if (mono && !BLOCK_TAGS.has(tag) && !inCode) wraps.push('code')
    if (vertical && tag !== vertical && !el.closest(vertical)) wraps.push(vertical)
  }
  if (wraps.length) {
    let outer: Element | null = null
    let inner: Element | null = null
    for (const w of wraps) {
      const n = el.ownerDocument.createElement(w)
      if (inner) inner.appendChild(n)
      else outer = n
      inner = n
    }
    while (el.firstChild) inner!.appendChild(el.firstChild)
    el.appendChild(outer!)
  }

  if (forceUnwrap || UNWRAP_TAGS.has(tag)) unwrap(el)
}

function analyzeStyles(root: Element, ctx: Ctx): void {
  for (const el of allElements(root)) {
    if (!root.contains(el)) continue
    processElement(el, ctx)
  }
  if (ctx.sizesBody.size >= 2 || ctx.sizesHeading.size >= 2) ctx.lost.add('font sizes')
}

// ---------------------------------------------------------------------------
// Phase: structural cleanup
// ---------------------------------------------------------------------------

function renameAndUnwrapUnknown(root: Element): void {
  for (const el of allElements(root)) {
    if (!el.isConnected) continue
    const tag = tagOf(el)
    const target = RENAME_TAGS[tag]
    if (target) {
      rename(el, target)
      continue
    }
    if (ALLOWED_TAGS.has(tag) || DIV_TAGS.has(tag)) continue
    unwrap(el)
  }
}

function removeMarkerSpans(root: Element): void {
  for (const el of allElements(root)) {
    if (el.isConnected && MSO_IGNORE_RE.test(el.getAttribute('style') ?? '')) el.remove()
  }
}

function cleanHref(href: string | null): string | null {
  if (!href) return null
  const h = href.trim()
  if (!h || /^\s*(javascript|vbscript):/i.test(h)) return null
  if (h === '#' || /^#_(Toc|Ref|GoBack|Hlk)/i.test(h)) return null
  try {
    const u = new URL(h)
    if (/(^|\.)google\.com$/i.test(u.hostname) && u.pathname === '/url') {
      const q = u.searchParams.get('q') ?? u.searchParams.get('url')
      if (q && !/^\s*(javascript|vbscript):/i.test(q)) return q
    }
  } catch {
    /* relative URL: keep as is */
  }
  return h
}

function fixLinksAndImages(root: Element): void {
  for (const el of allElements(root)) {
    if (!el.isConnected) continue
    const tag = tagOf(el)
    if (tag === 'a') {
      const href = cleanHref(el.getAttribute('href'))
      if (!href) unwrap(el)
      else el.setAttribute('href', href)
    } else if (tag === 'img') {
      if (!(el.getAttribute('src') ?? '').trim()) el.remove()
    } else if (tag === 'input') {
      if ((el.getAttribute('type') ?? '').toLowerCase() !== 'checkbox') el.remove()
    }
  }
}

function convertTaskLists(root: Element): void {
  const parents = new Set<Element>()
  for (const li of Array.from(root.querySelectorAll('li'))) {
    let checkbox: Element | null = null
    for (const inp of Array.from(li.querySelectorAll('input'))) {
      if ((inp.getAttribute('type') ?? '').toLowerCase() === 'checkbox' && inp.closest('li') === li) {
        checkbox = inp
        break
      }
    }
    const aria = li.getAttribute('aria-checked')
    if (!checkbox && aria === null) continue
    const parent = li.parentElement
    if (!parent || !['ul', 'ol'].includes(tagOf(parent))) continue
    const checked = checkbox ? checkbox.hasAttribute('checked') : aria === 'true'
    li.setAttribute('data-type', 'taskItem')
    li.setAttribute('data-checked', checked ? 'true' : 'false')
    checkbox?.remove()
    parents.add(parent)
  }
  for (const parent of parents) {
    for (const li of Array.from(parent.children)) {
      if (tagOf(li) === 'li' && li.getAttribute('data-type') !== 'taskItem') {
        li.setAttribute('data-type', 'taskItem')
        li.setAttribute('data-checked', 'false')
      }
    }
    const list = tagOf(parent) === 'ol' ? rename(parent, 'ul') : parent
    list.setAttribute('data-type', 'taskList')
  }
}

function cellIsAllBold(cell: Element): boolean {
  if (!hasText(cell)) return false
  const walker = cell.ownerDocument.createTreeWalker(cell, 0x4)
  while (walker.nextNode()) {
    const t = walker.currentNode as Text
    if (!NON_WS.test(t.data)) continue
    const b = t.parentElement?.closest('strong, b')
    if (!b || !cell.contains(b)) return false
  }
  return true
}

function fixTables(root: Element): void {
  for (const el of Array.from(root.querySelectorAll('colgroup, col'))) el.remove()

  for (const cap of Array.from(root.querySelectorAll('caption'))) {
    const table = cap.closest('table')
    const p = rename(cap, 'p')
    if (table && table.parentNode) table.parentNode.insertBefore(p, table)
  }

  for (const table of Array.from(root.querySelectorAll('table'))) {
    const row = table.querySelector('tr')
    if (!row) continue
    const cells = Array.from(row.children).filter((c) => ['td', 'th'].includes(tagOf(c)))
    if (!cells.some((c) => tagOf(c) === 'td')) continue
    const inThead = row.parentElement !== null && tagOf(row.parentElement) === 'thead'
    const allBold = cells.length > 0 && cells.every((c) => cellIsAllBold(c))
    if (!inThead && !allBold) continue
    for (const c of cells) {
      const th = tagOf(c) === 'td' ? rename(c, 'th') : c
      if (allBold) {
        for (const b of Array.from(th.querySelectorAll('strong, b'))) unwrap(b)
      }
    }
  }
}

/** Unwrap inline elements that carry no text (keeps their whitespace). */
function unwrapEmptyInline(root: Element): void {
  const els = Array.from(root.querySelectorAll('strong, em, s, code, a')).reverse()
  for (const el of els) {
    if (!el.isConnected) continue
    if (tagOf(el) === 'code' && el.parentElement && tagOf(el.parentElement) === 'pre') continue
    if (!hasText(el) && !el.querySelector('img, input')) unwrap(el)
  }
}

const SPACES_RE = /[           ]/g
const ZERO_WIDTH_RE = /[​﻿]/g

function collapseWhitespace(root: Element): void {
  let lastText: Text | null = null
  let lastSpace = true

  const flush = (): void => {
    const t = lastText
    if (t && t.data.endsWith(' ')) {
      t.data = t.data.slice(0, -1)
      if (!t.data) t.remove()
    }
    lastText = null
    lastSpace = true
  }

  const visit = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        const t = child as Text
        let s = t.data.replace(SPACES_RE, ' ').replace(ZERO_WIDTH_RE, '').replace(/\s+/g, ' ')
        if (lastSpace && s.startsWith(' ')) s = s.slice(1)
        if (!s) {
          t.remove()
          continue
        }
        t.data = s
        lastText = t
        lastSpace = s.endsWith(' ')
      } else if (isElement(child)) {
        const tag = tagOf(child)
        if (tag === 'pre') {
          flush()
        } else if (tag === 'br' || BLOCK_TAGS.has(tag)) {
          flush()
          visit(child)
          flush()
        } else if (tag === 'img' || tag === 'input') {
          lastText = null
          lastSpace = false
        } else {
          visit(child)
        }
      } else {
        child.parentNode?.removeChild(child)
      }
    }
  }
  visit(root)
  flush()
}

function trimBreaks(root: Element): void {
  const sel = ['p', ...HEADING_TAGS, 'li', 'td', 'th', 'blockquote'].join(',')
  for (const el of Array.from(root.querySelectorAll(sel))) {
    while (el.firstChild && isElement(el.firstChild) && tagOf(el.firstChild) === 'br') el.removeChild(el.firstChild)
    while (el.lastChild && isElement(el.lastChild) && tagOf(el.lastChild) === 'br') el.removeChild(el.lastChild)
  }
}

function removeEmptyBlocks(root: Element): void {
  for (const p of Array.from(root.querySelectorAll('p, h1, h2, h3, h4, h5, h6')).reverse()) {
    if (!hasText(p) && !p.querySelector('img, input, hr')) p.remove()
  }
  for (const el of Array.from(root.querySelectorAll('blockquote, ul, ol')).reverse()) {
    const tag = tagOf(el)
    const empty =
      tag === 'blockquote'
        ? !hasText(el) && !el.querySelector('img, hr, pre, table')
        : !el.querySelector('li')
    if (empty) el.remove()
  }
}

function mergeAdjacent(root: Element): void {
  for (const tag of ['strong', 'em', 's', 'code']) {
    for (const el of Array.from(root.querySelectorAll(tag))) {
      if (!el.isConnected) continue
      if (tag === 'code' && el.parentElement && tagOf(el.parentElement) === 'pre') continue
      let next = el.nextSibling
      while (isElement(next) && tagOf(next) === tag) {
        while (next.firstChild) el.appendChild(next.firstChild)
        next.remove()
        next = el.nextSibling
      }
    }
  }
}

function cleanAttributes(root: Element): void {
  for (const el of allElements(root)) {
    const tag = tagOf(el)
    const keep: Array<[string, string]> = []
    const get = (n: string): string | null => el.getAttribute(n)
    switch (tag) {
      case 'a': {
        const href = get('href')
        if (href) keep.push(['href', href])
        const title = get('title')
        if (title) keep.push(['title', title])
        break
      }
      case 'img': {
        for (const n of ['src', 'alt', 'title']) {
          const v = get(n)
          if (v !== null && (n !== 'title' || v)) keep.push([n, v])
        }
        break
      }
      case 'td':
      case 'th': {
        for (const n of ['colspan', 'rowspan']) {
          const v = parseInt(get(n) ?? '', 10)
          if (v > 1) keep.push([n, String(v)])
        }
        break
      }
      case 'ol': {
        const v = parseInt(get('start') ?? '', 10)
        if (Number.isFinite(v) && v !== 1) keep.push(['start', String(v)])
        break
      }
      case 'ul': {
        if (get('data-type') === 'taskList') keep.push(['data-type', 'taskList'])
        break
      }
      case 'li': {
        if (get('data-type') === 'taskItem') {
          keep.push(['data-type', 'taskItem'])
          keep.push(['data-checked', get('data-checked') === 'true' ? 'true' : 'false'])
        }
        break
      }
      case 'input': {
        keep.push(['type', 'checkbox'])
        if (el.hasAttribute('checked')) keep.push(['checked', ''])
        break
      }
      case 'code': {
        const cls = get('class') ?? ''
        const lang = /(?:^|\s)(language-[\w+#.-]+)/.exec(cls)
        if (lang && el.parentElement && tagOf(el.parentElement) === 'pre') keep.push(['class', lang[1]])
        break
      }
      default:
        break
    }
    for (const a of Array.from(el.attributes)) el.removeAttribute(a.name)
    for (const [n, v] of keep) el.setAttribute(n, v)
  }
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

interface Cleaned {
  body: HTMLElement
  lost: LostFormatting[]
}

function clean(html: string): Cleaned {
  const doc = new DOMParser().parseFromString(preprocess(html), 'text/html')
  const body = doc.body
  const ctx: Ctx = { lost: new Set(), sizesBody: new Set(), sizesHeading: new Set() }

  removeJunk(body)
  handleNamespaced(body)
  convertWordLists(body)
  removeMarkerSpans(body)
  convertWordClasses(body)
  normalizeDivs(body, false)
  convertCodeParagraphs(body)
  analyzeStyles(body, ctx)
  renameAndUnwrapUnknown(body)
  normalizeDivs(body, true)
  fixLinksAndImages(body)
  convertTaskLists(body)
  fixTables(body)
  unwrapEmptyInline(body)
  body.normalize()
  collapseWhitespace(body)
  unwrapEmptyInline(body)
  trimBreaks(body)
  removeEmptyBlocks(body)
  mergeAdjacent(body)
  cleanAttributes(body)
  body.normalize()

  return { body, lost: LOST_ORDER.filter((k) => ctx.lost.has(k)) }
}

export function cleanPastedHtml(html: string): CleanResult {
  if (!html || !html.trim()) return { html: '', lost: [] }
  const { body, lost } = clean(html)
  return { html: body.innerHTML.trim(), lost }
}

/**
 * True if the pasted HTML carries anything beyond plain text in simple
 * paragraphs: real structure/marks (headings, lists, bold, links, images, tables...)
 * or formatting that will be dropped.
 */
export function isRichPaste(html: string): boolean {
  if (!html || !html.trim()) return false
  const { body, lost } = clean(html)
  if (lost.length) return true
  return Array.from(body.querySelectorAll('*')).some((el) => {
    const tag = tagOf(el)
    return tag !== 'p' && tag !== 'br'
  })
}

// Code editors (Visual Studio, VS Code, JetBrains IDEs...) put syntax-coloured HTML on the
// clipboard next to the plain text: coloured spans inside a <pre>, or inside a div styled
// with a monospace font and `white-space: pre`.
const MONOSPACE_FONT =
  /font-family\s*:[^;]*(monospace|consolas|cascadia|courier|menlo|monaco|lucida console|fira code|jetbrains mono|source code|sf mono|ubuntu mono|dejavu sans mono)/i
const PRE_WHITESPACE = /white-space\s*:\s*pre/i
const STRUCTURE = 'h1, h2, h3, h4, h5, h6, ul, ol, li, table, blockquote, hr, img, a[href]'

function isCodeBox(el: Element): boolean {
  const tag = tagOf(el)
  if (tag === 'pre' || tag === 'code' || tag === 'xmp') return true
  const style = el.getAttribute('style') ?? ''
  if (MONOSPACE_FONT.test(style) || PRE_WHITESPACE.test(style)) return true
  return tag === 'font' && MONOSPACE_FONT.test(`font-family: ${el.getAttribute('face') ?? ''}`)
}

/**
 * True if the pasted HTML is only syntax-coloured source text from a code editor: it has no
 * structure (headings, lists, tables, links, pictures) and all of its text is inside a
 * <pre>/<code> or a monospace / `white-space: pre` element. The plain text that comes with it
 * is then the real content (e.g. Markdown copied from a .md file open in Visual Studio).
 */
export function isCodeEditorHtml(html: string): boolean {
  if (!html || !html.trim()) return false
  const body = new DOMParser().parseFromString(html, 'text/html').body
  if (body.querySelector(STRUCTURE)) return false
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  let found = false
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue
    found = true
    let el = node.parentElement
    while (el && el !== body && !isCodeBox(el)) el = el.parentElement
    if (!el || el === body) return false
  }
  return found
}
