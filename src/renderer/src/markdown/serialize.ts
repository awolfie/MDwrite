// ProseMirror document -> Markdown.
//
// Two layers:
// 1. A "fresh" serializer built on prosemirror-markdown's MarkdownSerializerState,
//    with node/mark writers for MDwrite's schema (GFM tables, task lists, raw HTML...).
// 2. Source preservation: top-level nodes that the user has not touched are written
//    back as their original Markdown text. ProseMirror never mutates nodes and shares
//    unchanged ones between document versions, so object identity tells us a block is
//    untouched. This keeps diffs minimal when a file is opened, edited and saved.

import type { Mark, Node as PMNode } from '@tiptap/pm/model'
import { MarkdownSerializerState, type MarkdownSerializer } from 'prosemirror-markdown'
import { parseMarkdown, type SourceInfo, type SourceSpan } from './parse'

type State = MarkdownSerializerState & {
  inAutolink?: boolean
  closed: PMNode | null
  out: string
}

interface Options {
  tightLists: boolean
  hardBreakNodeName: string
  strict: boolean
  /** Rendering the content of a GFM table cell (single line, `|` escaped). */
  inTableCell?: boolean
  /** Marker actually written for each list in this run (may differ from attrs). */
  markers: Map<PMNode, string>
  /** Marker of the list immediately before the current top-level block, if any. */
  prevTopMarker: string | null
  /** Escaping for the paragraph being written; chosen per paragraph by `withEscaping`. */
  escaping?: 'minimal' | 'full'
  /** Link and footnote definitions written in the file, needed to read a paragraph back. */
  refDefs?: string
}

type NodeWriter = (state: State, node: PMNode, parent: PMNode, index: number) => void

const LIST_TYPES = new Set(['bulletList', 'taskList', 'orderedList'])

function listMarker(node: PMNode): string {
  return node.type.name === 'orderedList' ? node.attrs.delimiter || '.' : node.attrs.bullet || '-'
}

const ALTERNATE: Record<string, string> = { '-': '*', '*': '-', '+': '-', '.': ')', ')': '.' }

/**
 * Two lists of the same kind and marker next to each other would merge into one
 * list when the file is read back, so the second one switches marker.
 */
function chooseMarker(state: State, node: PMNode, parent: PMNode, index: number): string {
  const opts = state.options as unknown as Options
  let wanted = listMarker(node)
  let prev: string | null = null
  if (parent.type.name === 'doc' && opts.prevTopMarker !== undefined) {
    prev = opts.prevTopMarker
  } else if (index > 0) {
    const before = parent.child(index - 1)
    if (LIST_TYPES.has(before.type.name)) prev = opts.markers.get(before) ?? listMarker(before)
  }
  if (prev === wanted) wanted = ALTERNATE[wanted]
  opts.markers.set(node, wanted)
  return wanted
}

function fenceFor(text: string, info: string): string {
  const useTilde = info.includes('`')
  const ch = useTilde ? '~' : '`'
  let len = 3
  const re = useTilde ? /^ {0,3}(~{3,})/gm : /^ {0,3}(`{3,})/gm
  for (const m of text.matchAll(re)) len = Math.max(len, m[1].length + 1)
  return ch.repeat(len)
}

function destination(url: string): string {
  if (url === '' || /[\s<>()]/.test(url) || /\\$/.test(url)) {
    return '<' + url.replace(/[<>\\]/g, '\\$&') + '>'
  }
  return url
}

function title(t: string | null | undefined): string {
  return t ? ' "' + t.replace(/["\\]/g, '\\$&') + '"' : ''
}

function isPlainUrl(link: Mark, parent: PMNode, index: number): boolean {
  if (link.attrs.title || !/^[a-z][a-z0-9+.-]*:[^\s<>]*$/i.test(link.attrs.href)) return false
  const content = parent.child(index)
  if (!content.isText || content.text !== link.attrs.href) return false
  if (content.marks[content.marks.length - 1] !== link) return false
  return index === parent.childCount - 1 || !link.isInSet(parent.child(index + 1).marks)
}

const nodes: Record<string, NodeWriter> = {
  paragraph(state, node) {
    withEscaping(state, node, () => state.renderInline(node))
    state.closeBlock(node)
  },
  heading(state, node) {
    state.write('#'.repeat(node.attrs.level) + ' ')
    withEscaping(state, node, () => state.renderInline(node, false))
    // A heading ending in `#`s would lose them as an optional closing sequence.
    state.out = state.out.replace(/(\s)(#+)$/, '$1\\$2')
    state.closeBlock(node)
  },
  blockquote(state, node) {
    state.wrapBlock('> ', null, node, () => state.renderContent(node))
  },
  alert(state, node) {
    // `> [!NOTE]` on its own line, then the content as a quote. A normal quote can't
    // accidentally start with a marker: `[!` at the start of a line is always escaped.
    state.wrapBlock('> ', null, node, () => {
      state.write(`[!${String(node.attrs.type).toUpperCase()}]`)
      state.ensureNewLine()
      state.renderContent(node)
    })
  },
  footnoteDefinition(state, node) {
    // `[^1]: text`, further lines and blocks indented by 4 spaces.
    state.wrapBlock('    ', `[^${node.attrs.label}]: `, node, () => state.renderContent(node))
  },
  mathInline(state, node) {
    // GitHub's `$`…`$` form when the LaTeX itself contains `$` or starts/ends with a space.
    const latex: string = node.attrs.latex
    state.write(/\$|^\s|\s$/.test(latex) || !latex ? '$`' + latex + '`$' : '$' + latex + '$')
  },
  footnoteReference(state, node) {
    state.write(`[^${node.attrs.label}]`)
  },
  cellCheckbox(state, node) {
    // Only recognised at the start of a table cell (see markdown/cell-checkbox.ts).
    state.write(node.attrs.checked ? '[x]' : '[ ]')
  },
  codeBlock(state, node) {
    const text = node.textContent
    if (node.attrs.mathDelimiter === '$$' && node.attrs.language === 'math' && !/\$\$/.test(text)) {
      state.write('$$\n')
      if (text) state.text(text, false)
      state.ensureNewLine()
      state.write('$$')
      state.closeBlock(node)
      return
    }
    const info: string = node.attrs.language || ''
    const fence = fenceFor(node.textContent, info)
    state.write(fence + info + '\n')
    if (node.textContent) state.text(node.textContent, false)
    state.ensureNewLine()
    state.write(fence)
    state.closeBlock(node)
  },
  horizontalRule(state, node) {
    // In a tight list item `---` right under a paragraph would turn it into a heading.
    state.write((state as unknown as { inTightList: boolean }).inTightList ? '***' : '---')
    state.closeBlock(node)
  },
  bulletList(state, node, parent, index) {
    const marker = chooseMarker(state, node, parent, index)
    state.renderList(node, '  ', () => marker + ' ')
  },
  taskList(state, node, parent, index) {
    const marker = chooseMarker(state, node, parent, index)
    state.renderList(node, '  ', (i) => `${marker} [${node.child(i).attrs.checked ? 'x' : ' '}] `)
  },
  orderedList(state, node, parent, index) {
    const delim = chooseMarker(state, node, parent, index)
    const start: number = node.attrs.start ?? 1
    const maxW = String(start + node.childCount - 1).length
    const space = ' '.repeat(maxW + 2)
    state.renderList(node, space, (i) => {
      const num = String(start + i)
      return ' '.repeat(maxW - num.length) + num + delim + ' '
    })
  },
  listItem: renderItem,
  taskItem: renderItem,
  hardBreak(state, node, parent, index) {
    for (let i = index + 1; i < parent.childCount; i++) {
      if (parent.child(i).type !== node.type) {
        const opts = state.options as unknown as Options
        if (opts.inTableCell) state.write('<br>')
        else if (parent.type.name === 'heading') state.write(' ')
        else state.write('\\\n')
        return
      }
    }
  },
  image(state, node) {
    const { src, alt, title: tip, width, height } = node.attrs
    if (width || height) {
      // Markdown has no size syntax; GitHub honours <img width>.
      const attr = (name: string, value: unknown) =>
        value == null ? '' : ` ${name}="${String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`
      state.write(`<img${attr('src', src ?? '')}${attr('alt', alt)}${attr('title', tip)}${attr('width', width)}${attr('height', height)}>`)
      return
    }
    state.write(
      '![' + state.esc(node.attrs.alt || '') + '](' + destination(node.attrs.src || '') + title(node.attrs.title) + ')'
    )
  },
  text(state, node) {
    // A literal line break inside text (from `&#10;`) must not become a paragraph break.
    state.text((node.text ?? '').replace(/[\n\r]/g, (c) => (c === '\n' ? NL : CR)), !state.inAutolink)
  },
  htmlInline(state, node) {
    state.write(node.attrs.html)
  },
  htmlBlock(state, node) {
    state.text(node.attrs.html, false)
    state.closeBlock(node)
  },
  frontMatter(state, node) {
    state.text(`---\n${node.attrs.yaml}\n---`, false)
    state.closeBlock(node)
  },
  table(state, node) {
    const opts = state.options as unknown as Options
    const rows: string[][] = []
    const aligns: (string | null)[] = []
    node.forEach((row, _o, r) => {
      const cells: string[] = []
      row.forEach((cell) => {
        if (r === 0) aligns.push(cell.attrs.align ?? null)
        cells.push(cellMarkdown(cell, opts))
        for (let s = 1; s < (cell.attrs.colspan ?? 1); s++) {
          if (r === 0) aligns.push(null)
          cells.push('')
        }
      })
      rows.push(cells)
    })
    const width = Math.max(1, ...rows.map((r) => r.length))
    const line = (cells: string[]) => {
      const padded = Array.from({ length: width }, (_, i) => cells[i] ?? '')
      return '| ' + padded.map((c) => c || ' ').join(' | ') + ' |'
    }
    const sep = Array.from({ length: width }, (_, i) => {
      const a = aligns[i]
      return a === 'center' ? ':---:' : a === 'right' ? '---:' : a === 'left' ? ':---' : '---'
    })
    const lines = [line(rows[0] ?? []), '| ' + sep.join(' | ') + ' |', ...rows.slice(1).map(line)]
    lines.forEach((l, i) => {
      if (i) state.ensureNewLine()
      state.write(l)
    })
    state.closeBlock(node)
  }
}

function renderItem(state: State, node: PMNode) {
  const tight = (state as unknown as { inTightList: boolean }).inTightList
  const first = node.firstChild
  let start = 0
  if (first && first.type.name === 'paragraph' && first.childCount === 0 && node.childCount > 1) {
    // Item starting with a heading, code block or list: put it on the line after the marker.
    // A blank line here would end the item, so it must be a single newline.
    state.write('\n')
    start = 1
  }
  node.forEach((child, _o, i) => {
    if (i < start) return
    // Blocks inside a tight item must not be separated by blank lines, or the list turns loose.
    if (i > start && tight) (state as unknown as { flushClose(n: number): void }).flushClose(1)
    state.render(child, node, i)
  })
}

/** Markdown for one GFM table cell: one line, blocks joined with `<br>`, pipes escaped. */
function cellMarkdown(cell: PMNode, opts: Options): string {
  const text = serializeWith(cell, { ...opts, inTableCell: true, prevTopMarker: null })
  return text
    .trim()
    .split(/\n+/)
    .map((l) => l.trim())
    .join('<br>')
    .replace(/\|/g, '\\|')
}

const marks: Record<string, unknown> = {
  italic: { open: '*', close: '*', mixable: true, expelEnclosingWhitespace: true },
  bold: { open: '**', close: '**', mixable: true, expelEnclosingWhitespace: true },
  strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
  subscript: { open: '<sub>', close: '</sub>', mixable: true },
  superscript: { open: '<sup>', close: '</sup>', mixable: true },
  kbd: { open: '<kbd>', close: '</kbd>', mixable: true },
  link: {
    open(state: State, mark: Mark, parent: PMNode, index: number) {
      state.inAutolink = isPlainUrl(mark, parent, index)
      return state.inAutolink ? '<' : '['
    },
    close(state: State, mark: Mark) {
      const auto = state.inAutolink
      state.inAutolink = undefined
      return auto ? '>' : '](' + destination(mark.attrs.href) + title(mark.attrs.title) + ')'
    },
    mixable: true
  },
  code: {
    open(_s: State, _m: Mark, parent: PMNode, index: number) {
      return backticks(parent.child(index), -1)
    },
    close(_s: State, _m: Mark, parent: PMNode, index: number) {
      return backticks(parent.child(index - 1), 1)
    },
    escape: false
  }
}

function backticks(node: PMNode, side: number): string {
  let len = 0
  if (node.isText) for (const m of node.text!.matchAll(/`+/g)) len = Math.max(len, m[0].length)
  const ticks = '`'.repeat(len + 1)
  const text = node.text ?? ''
  // Pad with a space when the content starts/ends with a backtick or would be stripped.
  const pad = len > 0 || /^ .* $/.test(text) ? ' ' : ''
  return side < 0 ? ticks + pad : pad + ticks
}

// Placeholders (Unicode private use) for line breaks inside text nodes; see `text` above.
const NL = ''
const CR = ''

/**
 * Escaping. "Full" escapes every character that *could* be Markdown syntax (`*`, `_`, `[`,
 * `` ` ``, `~`, `\`, `$`…), which is always safe but litters edited paragraphs with backslashes
 * ("2 \* 3", "\[[Page]]", "\$5") and breaks other tools' syntax such as Obsidian wiki links.
 * "Minimal" escapes only what is syntax at the start of a line and entity/HTML lookalikes.
 * `withEscaping` uses minimal escaping for a paragraph only when the result reads back as the
 * very same paragraph, and falls back to full escaping otherwise.
 */
function patchEscape(state: State) {
  const base = state.esc.bind(state)
  const opts = state.options as unknown as Options
  state.esc = (str: string, startOfLine = false) => {
    if (startOfLine) str = str.replace(/^[ \t]+/, '')
    let out: string
    if (opts.escaping === 'minimal') {
      out = startOfLine
        ? str
            .replace(/^(\+[ ]|[-*>])/, '\\$&')
            .replace(/^(#{1,6})(\s|$)/, '\\$1$2')
            .replace(/^(\d+)\.(\s|$)/, '$1\\.$2')
            // Only meaningful in context (a quote, a list item, after a paragraph), which a
            // paragraph read back on its own can't reveal: alert and task markers, fences.
            .replace(/^\[(?=!|[ xX]\])/, '\\[')
            .replace(/^(`{3,}|~{3,}|\$\$)/, '\\$1')
        : str
    } else {
      // A literal `$` could start inline math.
      out = base(str, startOfLine).replace(/\$/g, '\\$')
    }
    out = out.replace(/&(?=#?[a-zA-Z0-9]+;)/g, '\\&').replace(/<(?=[a-zA-Z/!?])/g, '\\<')
    if (startOfLine) {
      out = out.replace(/^(\d+)\)(?=\s|$)/, '$1\\)').replace(/^(=+)(?=\s*$)/, '\\$1').replace(/^\+(?=$)/, '\\+')
    }
    return out.replace(/\u00a0/g, '&nbsp;').replaceAll(NL, '&#10;').replaceAll(CR, '&#13;')
  }
}

// Characters full escaping handles and minimal escaping leaves alone.
const RISKY = /[*_`[\]~\\$]/

/** Render a paragraph's (or heading's) inline content with the lightest escaping that is safe. */
function withEscaping(state: State, node: PMNode, render: () => void) {
  const opts = state.options as unknown as Options
  if (opts.escaping) return render()
  opts.escaping = minimalIsSafe(node, opts) ? 'minimal' : 'full'
  try {
    render()
  } finally {
    opts.escaping = undefined
  }
}

function minimalIsSafe(node: PMNode, opts: Options): boolean {
  let risky = false
  node.descendants((n) => {
    if (risky) return false
    if ((n.isText && RISKY.test(n.text!)) || (n.type.name === 'image' && RISKY.test(n.attrs.alt ?? ''))) risky = true
    return !risky
  })
  if (!risky) return true
  // Write it with minimal escaping, read it back (with the file's definitions, so `[x]`
  // can't silently become a reference link), and compare.
  const schema = node.type.schema
  const para = schema.nodes.paragraph.create(null, node.content)
  const md = serializeWith(schema.nodes.doc.create(null, para), {
    ...opts,
    escaping: 'minimal',
    inTableCell: false,
    markers: new Map(),
    prevTopMarker: null
  }).replace(/\s+$/, '')
  const back = parseMarkdown(schema, opts.refDefs ? `${md}\n\n${opts.refDefs}\n` : md).doc.firstChild
  return !!back && back.type === para.type && back.content.eq(para.content)
}

function serializeWith(content: PMNode, options: Options): string {
  const State = MarkdownSerializerState as unknown as new (
    n: typeof nodes,
    m: typeof marks,
    o: Options
  ) => State
  const state = new State(nodes, marks, options)
  patchEscape(state)
  state.renderContent(content)
  return state.out
}

export interface SerializeOptions {
  /** Source info from parseMarkdown; enables writing untouched blocks verbatim. */
  source?: SourceInfo
}

export function serializeMarkdown(doc: PMNode, opts: SerializeOptions = {}): string {
  const src = opts.source
  const markers = new Map<PMNode, string>()
  const emitted = new Set<number>()
  let out = ''
  let prevMarker: string | null = null
  let prevType: string | null = null
  let prevSpan: SourceSpan | undefined
  let edited = false

  // Definitions the saved file will contain: an edited paragraph is read back against them.
  const defs = src ? [...src.definitionLines.map((i) => src.lines[i]), ...src.nestedDefinitions] : []
  doc.descendants((n) => {
    if (n.type.name === 'footnoteDefinition') defs.push(`[^${n.attrs.label}]: x`)
    return n.isBlock
  })
  const refDefs = defs.join('\n')

  // Original text between two blocks that were adjacent in the file (blank lines, definitions).
  const gap = (from: number, to: number) => {
    for (let i = from; i < to; i++) emitted.add(i)
    return '\n' + src!.lines.slice(from, to).map((l) => l + '\n').join('')
  }

  doc.forEach((child) => {
    let text = src?.blocks.get(child)
    let span = src?.spans.get(child)
    const isList = LIST_TYPES.has(child.type.name)
    if (text !== undefined) {
      // A verbatim block is unsafe if it would merge with the list written before it.
      const mergesWithList =
        (isList && prevMarker === listMarker(child)) ||
        (child.type.name === 'codeBlock' && /^[ \t]/.test(text) && prevType !== null && LIST_TYPES.has(prevType))
      if (mergesWithList) text = span = undefined
      else if (isList) markers.set(child, listMarker(child))
    }
    if (text === undefined) {
      edited = true
      text = serializeWith(doc.type.create(null, child), {
        tightLists: true,
        hardBreakNodeName: 'hardBreak',
        strict: false,
        markers,
        prevTopMarker: prevMarker,
        refDefs
      }).replace(/\s+$/, '')
    }
    if (text === '') return
    if (out) out += prevSpan && span && span.index === prevSpan.index + 1 ? gap(prevSpan.end, span.start) : '\n\n'
    else if (span && span.index > 0) edited = true
    out += text
    prevMarker = isList ? (markers.get(child) ?? listMarker(child)) : null
    prevType = child.type.name
    prevSpan = span
  })

  if (src) {
    if (prevSpan && prevSpan.index === src.blockCount - 1) {
      // Keep whatever followed the last block (definitions, trailing newlines) as it was.
      const tail = gap(prevSpan.end, src.lines.length).replace(/\n+$/, '')
      out += tail
    } else if (src.blockCount && doc.childCount) edited = true
    const rest = src.definitionLines.filter((i) => !emitted.has(i)).map((i) => src.lines[i])
    if (edited) rest.push(...src.nestedDefinitions)
    if (rest.length) out += (out ? '\n\n' : '') + rest.join('\n')
  }
  return out ? out.replace(/\n*$/, '\n') : ''
}

export type { MarkdownSerializer }
