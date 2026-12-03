// Markdown -> ProseMirror document.
//
// markdown-it produces a flat token stream; we fold it into ProseMirror nodes with
// a small stack machine. Besides the document we return `SourceInfo`, which lets the
// serializer write untouched top-level blocks back exactly as they appeared in the
// file (see serialize.ts), so opening and saving a file does not reformat it.

import type { Mark, Node as PMNode, Schema } from '@tiptap/pm/model'
import type { Token } from 'markdown-it'
import { createMarkdownIt } from './markdown-it'
import { isAlertType } from './alerts'

export interface SourceSpan {
  /** Position among the original top-level blocks. */
  index: number
  /** Line range [start, end) in `SourceInfo.lines`. */
  start: number
  end: number
}

export interface SourceInfo {
  /** Original Markdown text for each top-level node created by the parser. */
  blocks: WeakMap<PMNode, string>
  spans: WeakMap<PMNode, SourceSpan>
  /** The original file, split into lines (LF). */
  lines: string[]
  /** Number of top-level blocks in the original file. */
  blockCount: number
  /** Lines outside every top-level block that are not blank: link reference definitions. */
  definitionLines: number[]
  /**
   * Definitions that live inside nested blocks (e.g. in a blockquote), rebuilt as text.
   * Written out only after an edit, in case the block that held them was rewritten.
   */
  nestedDefinitions: string[]
}

export interface ParseResult {
  doc: PMNode
  source: SourceInfo
}

const md = createMarkdownIt()
// Keep footnote definitions where they are in the file (export moves them to the end).
md.core.ruler.disable('footnote_tail')
const FRONT_MATTER = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/
const TASK_MARKER = /^\[([ xX])\](?:[ \t]+|$)/

interface Frame {
  token: Token | null
  children: PMNode[]
  /** The paragraph's source starts with `[ ]` or `[x]` (an escaped `\[ ]` doesn't count). */
  taskMarker?: boolean
}

export function parseMarkdown(schema: Schema, input: string): ParseResult {
  const all = input.replace(/\r\n?/g, '\n')
  const lines = all.split('\n')
  const source: SourceInfo = {
    blocks: new WeakMap(),
    spans: new WeakMap(),
    lines,
    blockCount: 0,
    definitionLines: [],
    nestedDefinitions: []
  }
  const top: PMNode[] = []
  const covered = new Uint8Array(lines.length)

  const record = (node: PMNode, start: number, end: number) => {
    // Trailing blank lines belong to the gap after the block, not to the block.
    while (end > start && lines[end - 1].trim() === '') end--
    source.blocks.set(node, lines.slice(start, end).join('\n'))
    source.spans.set(node, { index: source.blockCount++, start, end })
    covered.fill(1, start, end)
  }

  let text = all
  let offset = 0
  const fm = FRONT_MATTER.exec(text)
  if (fm) {
    const node = schema.nodes.frontMatter.create({ yaml: fm[1] })
    offset = fm[0].replace(/\n$/, '').split('\n').length
    record(node, 0, offset)
    top.push(node)
    text = lines.slice(offset).join('\n')
  }

  const env: { references?: Record<string, { href: string; title: string }> } = {}
  const tokens = md.parse(text, env)
  const n = schema.nodes

  const stack: Frame[] = [{ token: null, children: top }]
  const current = () => stack[stack.length - 1]

  const add = (node: PMNode | null, token: Token) => {
    if (!node) return
    if (stack.length === 1 && token.map) record(node, token.map[0] + offset, token.map[1] + offset)
    current().children.push(node)
  }

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    switch (t.type) {
      case 'thead_open':
      case 'thead_close':
      case 'tbody_open':
      case 'tbody_close':
        break
      case 'inline':
        if (TASK_MARKER.test(t.content)) current().taskMarker = true
        current().children.push(...parseInline(schema, t.children ?? []))
        break
      case 'fence':
      case 'code_block': {
        const body = t.content.replace(/\n$/, '')
        const lang = t.type === 'fence' ? t.info.trim() || null : null
        add(n.codeBlock.create({ language: lang }, body ? schema.text(body) : null), t)
        break
      }
      case 'math_block':
        // `$$ … $$` is a code block in the editor (language "math"), like a ```math fence.
        add(n.codeBlock.create({ language: 'math', mathDelimiter: '$$' }, t.content ? schema.text(t.content) : null), t)
        break
      case 'hr':
        add(n.horizontalRule.create(), t)
        break
      case 'html_block': {
        // A picture on its own line written as <img src width> (a resized picture).
        const img = imageFromHtml(t.content)
        if (img) add(n.paragraph.create(null, n.image.create(img)), t)
        else add(n.htmlBlock.create({ html: t.content.replace(/\n+$/, '') }), t)
        break
      }
      default:
        if (t.nesting === 1) {
          stack.push({ token: t, children: [] })
        } else if (t.nesting === -1) {
          const frame = stack.pop()!
          add(buildBlock(schema, frame, tokens, frame.token!), frame.token!)
        }
    }
  }

  // Lines no top-level block claims are blank or link reference definitions.
  const topLabels = new Set<string>()
  lines.forEach((line, i) => {
    if (covered[i] || line.trim() === '') return
    source.definitionLines.push(i)
    const m = /^ {0,3}\[((?:[^\]\\]|\\.)+)\]:/.exec(line)
    if (m) topLabels.add(md.utils.normalizeReference(m[1]))
  })
  for (const [label, ref] of Object.entries(env.references ?? {})) {
    if (topLabels.has(label)) continue
    const dest = /[\s<>()]/.test(ref.href) ? `<${ref.href}>` : ref.href
    const title = ref.title ? ` "${ref.title.replace(/["\\]/g, '\\$&')}"` : ''
    source.nestedDefinitions.push(`[${label.replace(/[[\]\\]/g, '\\$&')}]: ${dest}${title}`)
  }

  if (top.length === 0) top.push(n.paragraph.create())
  return { doc: n.doc.create(null, top), source }
}

function buildBlock(schema: Schema, frame: Frame, tokens: Token[], open: Token): PMNode | null {
  const n = schema.nodes
  const kids = frame.children
  const ensureBlock = () => (kids.length ? kids : [n.paragraph.create()])

  switch (open.type) {
    case 'paragraph_open':
      return withTaskMarker(n.paragraph.create(null, kids), frame.taskMarker)
    case 'heading_open':
      return n.heading.create({ level: Number(open.tag.slice(1)) }, kids)
    case 'blockquote_open':
      if (isAlertType(open.meta?.alert)) return n.alert.create({ type: open.meta.alert }, ensureBlock())
      return n.blockquote.create(null, ensureBlock())
    case 'list_item_open': {
      const content = kids[0]?.type === n.paragraph ? kids : [n.paragraph.create(), ...kids]
      return n.listItem.create(null, content)
    }
    case 'bullet_list_open': {
      const tight = isTight(tokens, open)
      const bullet = open.markup || '-'
      const tasks = kids.map(taskInfo)
      if (kids.length && tasks.every((t) => t !== null)) {
        const items = kids.map((item, idx) => {
          const { checked, cut } = tasks[idx]!
          const first = item.firstChild!
          const rest: PMNode[] = []
          item.forEach((child, _o, j) => j > 0 && rest.push(child))
          return n.taskItem.create({ checked }, [first.copy(first.content.cut(cut)), ...rest])
        })
        return n.taskList.create({ tight, bullet }, items)
      }
      return n.bulletList.create({ tight, bullet }, kids)
    }
    case 'ordered_list_open': {
      const start = Number(open.attrGet('start') ?? 1)
      const delimiter = open.markup === ')' ? ')' : '.'
      return n.orderedList.create({ start, tight: isTight(tokens, open), delimiter }, kids)
    }
    case 'footnote_reference_open':
      return n.footnoteDefinition.create({ label: open.meta?.label }, ensureBlock())
    case 'table_open':
      return n.table.create(null, kids)
    case 'tr_open':
      return n.tableRow.create(null, kids)
    case 'th_open':
    case 'td_open': {
      const m = /text-align:\s*(left|center|right)/.exec(String(open.attrGet('style') ?? ''))
      const type = open.type === 'th_open' ? n.tableHeader : n.tableCell
      return type.create({ align: m ? m[1] : null }, n.paragraph.create(null, kids))
    }
    default:
      // Unknown container (e.g. from a future plugin): keep its content.
      return kids.length === 1 ? kids[0] : null
  }
}

// Paragraphs whose source starts with a task marker. Decided on the source text, because the
// parsed text no longer shows whether `[` was escaped.
const taskParagraphs = new WeakSet<PMNode>()

function withTaskMarker(node: PMNode, marker: boolean | undefined): PMNode {
  if (marker) taskParagraphs.add(node)
  return node
}

/** A list is tight when markdown-it hid all of its direct paragraphs. */
function isTight(tokens: Token[], open: Token): boolean {
  let i = tokens.indexOf(open) + 1
  for (; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.level === open.level && t.nesting === -1) break
    if (t.type === 'paragraph_open' && t.level === open.level + 2 && !t.hidden) return false
  }
  return true
}

/** GFM task item: the item's first paragraph starts with `[ ]` or `[x]`. */
function taskInfo(item: PMNode): { checked: boolean; cut: number } | null {
  const first = item.firstChild
  const lead = first?.firstChild
  if (!first || !taskParagraphs.has(first) || !lead?.isText || lead.marks.length) return null
  const m = TASK_MARKER.exec(lead.text!)
  if (!m) return null
  return { checked: m[1] !== ' ', cut: m[0].length }
}

const IMG_TAG = /^<img((?:\s+[a-zA-Z][\w-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>\s*$/i
const IMG_ATTR = /([a-zA-Z][\w-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
const IMG_ATTRS = new Set(['src', 'alt', 'title', 'width', 'height'])

/**
 * `<img src="…" alt="…" width="600">` (how MDwrite writes a resized picture, and how GitHub
 * READMEs size screenshots) as picture attributes. Anything else (other attributes, sizes in %)
 * stays raw HTML, so nothing is lost.
 */
function imageFromHtml(html: string): Record<string, string | number | null> | null {
  const m = IMG_TAG.exec(html)
  if (!m) return null
  const attrs: Record<string, string> = {}
  for (const a of m[1].matchAll(IMG_ATTR)) {
    const name = a[1].toLowerCase()
    if (!IMG_ATTRS.has(name) || name in attrs) return null
    attrs[name] = md.utils.unescapeAll(a[2] ?? a[3] ?? a[4] ?? '')
  }
  const size = (v: string | undefined) => (v === undefined ? null : /^\d+$/.test(v) && Number(v) > 0 ? Number(v) : undefined)
  const width = size(attrs.width)
  const height = size(attrs.height)
  if (!attrs.src || width === undefined || height === undefined) return null
  // Without a size it's just HTML someone wrote; keep it as written.
  if (width === null && height === null) return null
  return { src: attrs.src, alt: attrs.alt ?? null, title: attrs.title ?? null, width, height }
}

// Inline HTML tags (without attributes) that GitHub renders and that have a mark written back
// as the same tag. (`<b>`, `<em>`… are left alone: they'd be rewritten as `**`, `*`.)
const HTML_MARKS: Record<string, string> = {
  sub: 'subscript',
  sup: 'superscript',
  kbd: 'kbd'
}

/**
 * Opening and closing HTML tags in one paragraph that pair up (`<sub>2</sub>`), so they
 * become formatting. An unpaired tag stays a raw HTML chip.
 */
function matchHtmlPairs(tokens: Token[]): Map<Token, { mark: string; open: boolean }> {
  const pairs = new Map<Token, { mark: string; open: boolean }>()
  const openTags = new Map<string, Token[]>()
  for (const t of tokens) {
    if (t.type !== 'html_inline') continue
    const tag = /^<(\/?)([a-z]+)\s*>$/i.exec(t.content)
    const mark = tag && HTML_MARKS[tag[2].toLowerCase()]
    if (!mark) continue
    const name = tag[2].toLowerCase()
    const stack = openTags.get(name) ?? []
    openTags.set(name, stack)
    if (!tag[1]) stack.push(t)
    else if (stack.length) {
      pairs.set(stack.pop()!, { mark, open: true })
      pairs.set(t, { mark, open: false })
    }
  }
  return pairs
}

function parseInline(schema: Schema, tokens: Token[]): PMNode[] {
  const n = schema.nodes
  const m = schema.marks
  const out: PMNode[] = []
  let marks: readonly Mark[] = []

  // Markdown can nest a mark inside itself (`*a *b* c*`); ProseMirror can't, so count depth
  // and only drop the mark when the outermost one closes.
  const depth = new Map<string, number>()
  const open = (mark: Mark) => {
    depth.set(mark.type.name, (depth.get(mark.type.name) ?? 0) + 1)
    if (!mark.type.isInSet(marks)) marks = mark.addToSet(marks)
  }
  const close = (name: string) => {
    const d = (depth.get(name) ?? 1) - 1
    depth.set(name, d)
    if (d <= 0) marks = marks.filter((x) => x.type.name !== name)
  }
  const text = (value: string, extra: readonly Mark[] = marks) => {
    if (value) out.push(schema.text(value, extra))
  }
  const htmlPairs = matchHtmlPairs(tokens)

  for (const t of tokens) {
    switch (t.type) {
      case 'text':
      case 'text_special':
        text(t.content)
        break
      case 'softbreak':
        text(' ')
        break
      case 'hardbreak':
        out.push(n.hardBreak.create(null, null, marks))
        break
      case 'strong_open':
        open(m.bold.create())
        break
      case 'strong_close':
        close('bold')
        break
      case 'em_open':
        open(m.italic.create())
        break
      case 'em_close':
        close('italic')
        break
      case 's_open':
        open(m.strike.create())
        break
      case 's_close':
        close('strike')
        break
      case 'link_open':
        open(m.link.create({ href: t.attrGet('href') ?? '', title: t.attrGet('title') || null }))
        break
      case 'link_close':
        close('link')
        break
      case 'code_inline':
        text(t.content, m.code.create().addToSet(marks))
        break
      case 'image': {
        const alt = (t.children ?? []).map((c) => c.content).join('')
        out.push(
          n.image.create(
            { src: t.attrGet('src') ?? '', alt: alt || null, title: t.attrGet('title') || null },
            null,
            marks
          )
        )
        break
      }
      case 'math_inline':
        out.push(n.mathInline.create({ latex: t.content }, null, marks))
        break
      case 'cell_checkbox':
        out.push(n.cellCheckbox.create({ checked: !!t.meta?.checked }))
        break
      case 'footnote_ref':
        out.push(n.footnoteReference.create({ label: t.meta?.label }, null, marks))
        break
      case 'html_inline': {
        const pair = htmlPairs.get(t)
        const img = imageFromHtml(t.content)
        if (img) out.push(n.image.create(img, null, marks))
        else if (pair) {
          if (pair.open) open(m[pair.mark].create())
          else close(pair.mark)
        } else if (/^<br\s*\/?>$/i.test(t.content)) out.push(n.hardBreak.create(null, null, marks))
        else out.push(n.htmlInline.create({ html: t.content }, null, marks))
        break
      }
      default:
        if (t.content) text(t.content)
    }
  }
  return out
}
