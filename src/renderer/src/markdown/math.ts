// GitHub math: https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/writing-mathematical-expressions
//
// Three syntaxes, all producing LaTeX:
//   inline   $a^2$   and   $`a^2`$          -> token `math_inline` (markup '$' or '$`')
//   block    $$ ... $$ (own lines or one)   -> token `math_block`  (markup '$$')
//   fenced   ```math ... ```                -> an ordinary `fence` token; only rendered as math
//
// This markdown-it plugin adds the parsing rules and the HTML renderers (KaTeX, MathML output,
// used by HTML/PDF export). The editor reads the `math_inline` / `math_block` tokens itself.

import katex from 'katex'
import type { MarkdownIt, StateBlock, StateInline } from 'markdown-it'

const DOLLAR = 0x24
const BACKSLASH = 0x5c
const BACKTICK = 0x60

const isWhitespace = (code: number) => code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0b || code === 0x0c
const isDigit = (code: number) => code >= 0x30 && code <= 0x39

function mathInline(state: StateInline, silent: boolean): boolean {
  const src = state.src
  const start = state.pos
  if (src.charCodeAt(start) !== DOLLAR) return false

  // `$$` is never inline math on its own (and "$$x$$" is left as text rather than split up).
  const prev = start > 0 ? src.charCodeAt(start - 1) : 0
  if (prev === DOLLAR) {
    let slashes = 0
    while (start - 2 - slashes >= 0 && src.charCodeAt(start - 2 - slashes) === BACKSLASH) slashes++
    if (slashes % 2 === 0) return false
  }

  const next = src.charCodeAt(start + 1)
  let content = ''
  let markup = '$'
  let end = -1 // index just past the closing delimiter

  // $`...`$ : raw content up to the next `$
  if (next === BACKTICK) {
    const close = src.indexOf('`$', start + 2)
    if (close > start + 2) {
      content = src.slice(start + 2, close)
      markup = '$`'
      end = close + 2
    }
  }

  // $...$
  if (end < 0) {
    if (Number.isNaN(next) || isWhitespace(next) || next === DOLLAR) return false
    for (let i = start + 1; i < src.length; i++) {
      const c = src.charCodeAt(i)
      if (c === BACKSLASH) {
        i++ // an escaped character (including \$) never closes
        continue
      }
      if (c !== DOLLAR) continue
      if (isWhitespace(src.charCodeAt(i - 1)) || isDigit(src.charCodeAt(i + 1))) continue
      content = src.slice(start + 1, i)
      end = i + 1
      break
    }
    if (end < 0) return false
  }

  if (!silent) {
    const token = state.push('math_inline', 'math', 0)
    token.content = content
    token.markup = markup
  }
  state.pos = end
  return true
}

function mathBlock(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  let pos = state.bMarks[startLine] + state.tShift[startLine]
  const max = state.eMarks[startLine]
  if (state.sCount[startLine] - state.blkIndent >= 4) return false
  if (pos + 2 > max) return false
  if (state.src.charCodeAt(pos) !== DOLLAR || state.src.charCodeAt(pos + 1) !== DOLLAR) return false
  pos += 2

  const first = state.src.slice(pos, max)
  let content: string
  let nextLine = startLine

  const firstTrimmed = first.trimEnd()
  if (firstTrimmed.endsWith('$$')) {
    // One-line block: $$x^2$$. "$$$$" (nothing between) is not math.
    content = firstTrimmed.slice(0, -2)
    if (!content.trim()) return false
  } else {
    const parts = [first]
    let closed = false
    for (;;) {
      nextLine++
      if (nextLine >= endLine) break
      const lineStart = state.bMarks[nextLine] + state.tShift[nextLine]
      const lineMax = state.eMarks[nextLine]
      // Less indented than the container (and not blank): the container ended.
      if (lineStart < lineMax && state.sCount[nextLine] < state.blkIndent) break
      const text = state.src.slice(lineStart, lineMax)
      const trimmed = text.trimEnd()
      if (trimmed.endsWith('$$')) {
        parts.push(trimmed.slice(0, -2))
        closed = true
        break
      }
      parts.push(text)
    }
    if (!closed) return false
    content = parts.join('\n')
  }

  if (silent) return true

  state.line = nextLine + 1
  const token = state.push('math_block', 'math', 0)
  token.block = true
  token.content = content.trim()
  token.markup = '$$'
  token.map = [startLine, state.line]
  return true
}

function renderMath(latex: string, displayMode: boolean): string {
  return katex.renderToString(latex, { displayMode, throwOnError: false, output: 'mathml' })
}

export function mathPlugin(md: MarkdownIt): void {
  md.inline.ruler.before('escape', 'math_inline', mathInline)
  md.block.ruler.before('fence', 'math_block', mathBlock, {
    alt: ['paragraph', 'reference', 'blockquote', 'list']
  })

  const render = md.renderer.rules
  render.math_inline = (tokens, idx) =>
    `<span class="math math-inline">${renderMath(tokens[idx].content, false)}</span>`
  render.math_block = (tokens, idx) =>
    `<div class="math math-display">${renderMath(tokens[idx].content, true)}</div>\n`

  // ```math is GitHub's third syntax: a fenced block rendered as display math.
  const fenceDefault = render.fence
  render.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    if (token.info.trim() === 'math') {
      return `<div class="math math-display">${renderMath(token.content.trim(), true)}</div>\n`
    }
    return fenceDefault ? fenceDefault(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
  }
}
