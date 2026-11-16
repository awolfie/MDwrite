// GitHub alerts: a top-level blockquote whose first line is exactly [!NOTE], [!TIP],
// [!IMPORTANT], [!WARNING] or [!CAUTION]. https://github.com/orgs/community/discussions/16925
//
// This markdown-it plugin marks such blockquotes with `meta.alert` (used by the parser to
// create an alert node) and renders them with GitHub's markup (used by HTML/PDF export).

import type { MarkdownIt, Token } from 'markdown-it'

export const ALERT_TYPES = ['note', 'tip', 'important', 'warning', 'caution'] as const
export type AlertType = (typeof ALERT_TYPES)[number]

export const ALERT_LABELS: Record<AlertType, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution'
}

const MARKER = /^\[!(note|tip|important|warning|caution)\]$/i

export function isAlertType(v: unknown): v is AlertType {
  return typeof v === 'string' && (ALERT_TYPES as readonly string[]).includes(v)
}

function closingIndex(tokens: Token[], open: number): number {
  let depth = 0
  for (let j = open; j < tokens.length; j++) {
    if (tokens[j].type === 'blockquote_open') depth++
    else if (tokens[j].type === 'blockquote_close' && --depth === 0) return j
  }
  return -1
}

export function alertsPlugin(md: MarkdownIt): void {
  md.core.ruler.push('github_alerts', (state) => {
    const tokens = state.tokens
    for (let i = 0; i < tokens.length; i++) {
      const open = tokens[i]
      // GitHub only renders alerts at the top level, not inside lists or other quotes.
      if (open.type !== 'blockquote_open' || open.level !== 0) continue
      const para = tokens[i + 1]
      const inline = tokens[i + 2]
      if (para?.type !== 'paragraph_open' || inline?.type !== 'inline') continue
      const kids = inline.children ?? []
      const first = kids[0]
      const m = first?.type === 'text' ? MARKER.exec(first.content.trim()) : null
      // The marker must be alone on its line (a line break must follow it, or nothing).
      const after = kids[1]
      if (!m || (after && after.type !== 'softbreak' && after.type !== 'hardbreak')) continue
      const close = closingIndex(tokens, i)
      if (close < 0) continue

      const type = m[1].toLowerCase() as AlertType
      open.meta = { ...open.meta, alert: type }
      tokens[close].meta = { ...tokens[close].meta, alert: type }
      inline.children = kids.slice(after ? 2 : 1)
      inline.content = inline.content.replace(/^[^\n]*\n?/, '')
      // "[!NOTE]" followed by a blank quote line leaves an empty first paragraph: drop it.
      if (!inline.children.length) tokens.splice(i + 1, 3)
    }
  })

  const render = md.renderer.rules
  const openDefault = render.blockquote_open
  const closeDefault = render.blockquote_close
  render.blockquote_open = (tokens, idx, options, env, self) => {
    const type = tokens[idx].meta?.alert
    if (isAlertType(type)) {
      return `<div class="markdown-alert markdown-alert-${type}">\n<p class="markdown-alert-title">${ALERT_LABELS[type]}</p>\n`
    }
    return openDefault ? openDefault(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
  }
  render.blockquote_close = (tokens, idx, options, env, self) => {
    if (isAlertType(tokens[idx].meta?.alert)) return '</div>\n'
    return closeDefault ? closeDefault(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
  }
}
