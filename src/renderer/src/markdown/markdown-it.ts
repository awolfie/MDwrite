import MarkdownIt from 'markdown-it'
import footnote from 'markdown-it-footnote'
import type { MarkdownIt as Md, StateBlock } from 'markdown-it'
import { alertsPlugin } from './alerts'
import { mathPlugin } from './math'
import { cellCheckboxPlugin } from './cell-checkbox'

/**
 * The single Markdown dialect used everywhere: CommonMark plus the GFM extensions
 * MDwrite supports (tables, strikethrough, autolinks, footnotes, math), GitHub alerts and
 * checkboxes at the start of table cells (see cell-checkbox.ts). Raw HTML
 * is allowed so that existing files containing it survive a round trip untouched.
 */
export function createMarkdownIt() {
  const md = new MarkdownIt('commonmark', { html: true, linkify: true, typographer: false })
  md.enable(['table', 'strikethrough', 'linkify'])
  md.use(alertsPlugin)
  md.use(footnotesPlugin)
  md.use(mathPlugin)
  md.use(cellCheckboxPlugin)
  return md
}

/**
 * GitHub's footnotes: `[^label]` references and `[^label]: text` definitions (continuation
 * lines indented). GitHub has no inline footnotes (`^[text]`), so that rule is off. The
 * definition tokens get a source line map, which the plugin leaves out and the editor needs.
 */
function footnotesPlugin(md: Md) {
  md.use(footnote)
  md.inline.ruler.disable('footnote_inline')
  type BlockRule = (state: StateBlock, startLine: number, endLine: number, silent: boolean) => boolean
  const rules = (md.block.ruler as unknown as { __rules__: { name: string; fn: BlockRule }[] }).__rules__
  const def = rules.find((r) => r.name === 'footnote_def')!.fn
  md.block.ruler.at('footnote_def', (state, startLine, endLine, silent) => {
    const first = state.tokens.length
    if (!def(state, startLine, endLine, silent)) return false
    if (!silent) state.tokens[first].map = [startLine, state.line]
    return true
  }, { alt: ['paragraph', 'reference'] })
}
