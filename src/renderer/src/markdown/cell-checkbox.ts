// Checkboxes in table cells: `| [x] Done |`.
//
// GFM only has checkboxes in list items, and a table cell can't hold a list, so on GitHub a
// cell's `[ ]` / `[x]` stays text. That is still the usual way to write a test matrix in
// Markdown, so MDwrite shows `[ ]` / `[x]` at the very start of a cell as a checkbox and writes
// it back exactly that way. `- [x]` is accepted too (earlier MDwrite versions wrote that) and
// is written back as `[x]`. An escaped `\[x]`, or `[x]` later in the cell, stays text.

import type { MarkdownIt, StateCore, Token } from 'markdown-it'

/** In the cell's source: optional `- ` bullet, then `[ ]` or `[x]`, then a space or the end. */
const CELL_MARKER = /^(?:[-*+][ \t]+)?\[([ xX])\](?=[ \t]|$)/

export function cellCheckboxPlugin(md: MarkdownIt): void {
  // After `text_join`, so the cell's leading text is one token.
  md.core.ruler.push('cell_checkbox', cellCheckboxRule)
  md.renderer.rules.cell_checkbox = (tokens, idx) =>
    `<input type="checkbox" class="cell-checkbox" disabled${tokens[idx].meta?.checked ? ' checked' : ''}>`
}

function cellCheckboxRule(state: StateCore): void {
  const tokens = state.tokens
  for (let i = 1; i < tokens.length; i++) {
    const inline = tokens[i]
    const open = tokens[i - 1]
    if (inline.type !== 'inline' || (open.type !== 'td_open' && open.type !== 'th_open')) continue
    // Decide on the source, where an escaped `\[` is still visible.
    const source = CELL_MARKER.exec(inline.content)
    const lead = inline.children?.[0]
    if (!source || !lead || lead.type !== 'text') continue
    const m = CELL_MARKER.exec(lead.content)
    if (!m) continue
    lead.content = lead.content.slice(m[0].length)
    const box: Token = new state.Token('cell_checkbox', 'input', 0)
    box.meta = { checked: m[1] !== ' ' }
    inline.children!.unshift(box)
    if (!lead.content) inline.children!.splice(1, 1)
  }
}
