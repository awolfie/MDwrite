// Markdown -> complete standalone HTML page.
//
// HTML export, PDF export and printing all go through renderDocumentHtml(); the main
// process either writes the result to a .html file or loads it in a hidden window and
// calls printToPDF / print. This runs in the renderer: no Node APIs.

import type { StateCore } from 'markdown-it'
import type { RepoInfo } from '../../../shared/ipc'
import { createMarkdownIt } from '../markdown/markdown-it'
import { fromRepoRoot } from '../util/path'

export interface DocumentHtmlOptions {
  title: string
  /** 'export' = standalone .html file; 'print' = for PDF/printing (adds @page rules, no screen max-width). */
  mode: 'export' | 'print'
  /** Absolute directory of the .md file; emitted as <base href> in print mode only. Null if unsaved. */
  baseDir?: string | null
  /** The git repository the .md file is in; `/paths` to pictures start from its top folder. */
  repo?: RepoInfo | null
  /** Only influences @page size in print mode; default 'auto' (omit size). */
  pageSize?: 'letter' | 'a4' | 'legal' | 'auto'
  /** Print mode only: landscape pages. */
  landscape?: boolean
  /**
   * Pre-rendered SVG for ```mermaid blocks, keyed by the block's source (without the final
   * newline). The export window runs no scripts, so diagrams must arrive as SVG. Missing
   * ones are exported as code.
   */
  diagrams?: Map<string, string>
}

const FRONT_MATTER = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/
const TASK_MARKER = /^\[([ xX])\](?:[ \t]+|$)/

/** Same dialect as the editor, plus the export-only rules. Built once. */
const md = createMarkdownIt()
md.core.ruler.push('mdwrite_task_lists', taskListRule)
md.core.ruler.push('mdwrite_heading_ids', headingIdRule)
const fence = md.renderer.rules.fence!
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const t = tokens[idx]
  const svg = t.info.trim() === 'mermaid' ? (env?.diagrams as Map<string, string> | undefined)?.get(t.content.replace(/\n$/, '')) : undefined
  return svg ? `<div class="mermaid-diagram">${svg}</div>\n` : fence(tokens, idx, options, env, self)
}

// ---------------------------------------------------------------------------
// markdown-it rules

/** GitHub-style task lists: `- [ ] a` / `- [x] b` become disabled checkboxes. */
function taskListRule(state: StateCore): void {
  const tokens = state.tokens
  const lists: number[] = [] // indices of the enclosing list-open tokens
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type === 'bullet_list_open' || t.type === 'ordered_list_open') lists.push(i)
    else if (t.type === 'bullet_list_close' || t.type === 'ordered_list_close') lists.pop()
    else if (t.type === 'list_item_open') {
      const para = tokens[i + 1]
      const inline = tokens[i + 2]
      if (!para || para.type !== 'paragraph_open' || !inline || inline.type !== 'inline') continue
      const lead = inline.children?.[0]
      if (!lead || lead.type !== 'text') continue
      const m = TASK_MARKER.exec(lead.content)
      if (!m) continue

      lead.content = lead.content.slice(m[0].length)
      inline.content = inline.content.slice(m[0].length)
      const box = new state.Token('html_inline', '', 0)
      box.content = `<input type="checkbox" disabled${m[1] === ' ' ? '' : ' checked'}> `
      inline.children!.unshift(box)

      t.attrJoin('class', 'task-list-item')
      const parent = lists.length ? tokens[lists[lists.length - 1]] : null
      if (parent && !String(parent.attrGet('class') ?? '').split(' ').includes('contains-task-list')) {
        parent.attrJoin('class', 'contains-task-list')
      }
    }
  }
}

/** GitHub-style slug for in-document `#anchors`. */
/** GitHub-style heading anchor (`## My Heading` -> `my-heading`); duplicates get `-1`, `-2`… */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, '')
    .replace(/ /g, '-')
}

function headingIdRule(state: StateCore): void {
  const env = state.env as { slugs?: Set<string> }
  const used = (env.slugs ??= new Set<string>())
  const tokens = state.tokens
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type !== 'heading_open') continue
    const text = (tokens[i + 1]?.children ?? [])
      .filter((c) => c.type === 'text' || c.type === 'code_inline')
      .map((c) => c.content)
      .join('')
    const base = slugify(text)
    if (!base) continue
    let slug = base
    for (let n = 1; used.has(slug); n++) slug = `${base}-${n}`
    used.add(slug)
    t.attrSet('id', slug)
  }
}

// ---------------------------------------------------------------------------
// Body

function splitFrontMatter(markdown: string): { yaml: string | null; body: string } {
  const text = markdown.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const fm = FRONT_MATTER.exec(text)
  if (!fm) return { yaml: null, body: text }
  return { yaml: fm[1], body: text.slice(fm[0].length) }
}

function frontMatterTitle(yaml: string | null): string {
  if (!yaml) return ''
  const m = /^title[ \t]*:[ \t]*(.*?)[ \t]*$/m.exec(yaml)
  if (!m) return ''
  return m[1].replace(/^(["'])([\s\S]*)\1$/, '$2').trim()
}

/** Just the body HTML (front matter removed). */
export function renderMarkdownBody(markdown: string): string {
  return md.render(splitFrontMatter(markdown).body, {})
}

// ---------------------------------------------------------------------------
// Document

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Absolute directory path (Windows, UNC or POSIX) -> `file:///.../` with a trailing slash. */
export function directoryToFileUrl(dir: string): string {
  const segments = (path: string) => path.split(/[\\/]+/).filter(Boolean).map(encodeURIComponent)
  const tail = (parts: string[]) => (parts.length ? parts.join('/') + '/' : '')
  const drive = /^([A-Za-z]):(?:[\\/]|$)/.exec(dir)
  if (drive) return `file:///${drive[1]}:/${tail(segments(dir.slice(2)))}`
  const unc = /^[\\/]{2}([^\\/]+)(?:[\\/](.*))?$/.exec(dir)
  if (unc) return `file://${encodeURIComponent(unc[1])}/${tail(segments(unc[2] ?? ''))}`
  return `file:///${tail(segments(dir))}`
}

const BASE_CSS = `
.mermaid-diagram { margin: 0 0 16px; text-align: center; break-inside: avoid; }
.mermaid-diagram svg { max-width: 100%; height: auto; }
.math-display { margin: 0 0 16px; overflow-x: auto; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  font-family: Aptos, Calibri, "Segoe UI", "Helvetica Neue", Arial, sans-serif;
  font-size: 11pt;
  line-height: 1.5;
  color: #1f1f1f;
  background: #fff;
}
.markdown-body { overflow-wrap: break-word; }
h1, h2, h3, h4, h5, h6 { color: #0f4761; font-weight: 400; margin: 14pt 0 4pt; line-height: 1.25; }
h1 { font-size: 20pt; }
h2 { font-size: 16pt; }
h3 { font-size: 14pt; }
h4 { font-size: 12pt; font-style: italic; }
h5 { font-size: 11pt; }
h6 { font-size: 11pt; font-style: italic; color: #595959; }
p { margin: 0 0 8pt; }
ul, ol { margin: 0 0 8pt; padding-left: 24pt; }
li > p { margin-bottom: 4pt; }
li > ul, li > ol { margin-bottom: 0; }
li.task-list-item { list-style: none; }
li.task-list-item > input[type="checkbox"] { margin: 0 6pt 0 -18pt; vertical-align: middle; }
blockquote {
  margin: 0 0 8pt;
  border-left: 3px solid #c8c8c8;
  padding-left: 12pt;
  color: #595959;
  font-style: italic;
}
code, kbd, samp {
  font-family: "Cascadia Mono", Consolas, "SF Mono", Menlo, monospace;
  font-size: 0.9em;
  background: #f2f2f2;
  border-radius: 3px;
  padding: 0.1em 0.3em;
}
pre {
  margin: 0 0 8pt;
  background: #f5f5f5;
  border: 1px solid #e0e0e0;
  padding: 8pt 10pt;
  border-radius: 4px;
  overflow: auto;
}
pre code { background: none; padding: 0; border-radius: 0; }
table { border-collapse: collapse; margin: 0 0 8pt; }
th, td { border: 1px solid #bfbfbf; padding: 4pt 6pt; vertical-align: top; }
th { background: #f2f2f2; font-weight: 600; }
input.cell-checkbox { margin: 0 4pt 0 0; vertical-align: middle; }
hr { border: 0; border-top: 1px solid #bfbfbf; margin: 12pt 0; }
a { color: #0563c1; }
img { max-width: 100%; }
.markdown-alert {
  --alert-color: #0969da;
  --alert-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='12' cy='12' r='10'/%3E%3Cpath d='M12 16v-4'/%3E%3Cpath d='M12 8h.01'/%3E%3C/svg%3E");
  margin: 0 0 8pt;
  padding: 0.5em 1em;
  border-left: 0.25em solid var(--alert-color);
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.markdown-alert > :first-child { margin-top: 0; }
.markdown-alert > :last-child { margin-bottom: 0; }
.markdown-alert .markdown-alert-title {
  display: flex;
  align-items: center;
  gap: 0.5em;
  margin: 0 0 0.5em;
  color: var(--alert-color);
  font-weight: 500;
  line-height: 1.25;
}
.markdown-alert .markdown-alert-title::before {
  content: "";
  flex: none;
  width: 1em;
  height: 1em;
  background-color: var(--alert-color);
  -webkit-mask: var(--alert-icon) center / contain no-repeat;
  mask: var(--alert-icon) center / contain no-repeat;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.markdown-alert-note { --alert-color: #0969da; }
.markdown-alert-tip {
  --alert-color: #1a7f37;
  --alert-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5'/%3E%3Cpath d='M9 18h6'/%3E%3Cpath d='M10 22h4'/%3E%3C/svg%3E");
}
.markdown-alert-important {
  --alert-color: #8250df;
  --alert-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'/%3E%3Cpath d='M12 7v2'/%3E%3Cpath d='M12 13h.01'/%3E%3C/svg%3E");
}
.markdown-alert-warning {
  --alert-color: #9a6700;
  --alert-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3'/%3E%3Cpath d='M12 9v4'/%3E%3Cpath d='M12 17h.01'/%3E%3C/svg%3E");
}
.markdown-alert-caution {
  --alert-color: #d1242f;
  --alert-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 16h.01'/%3E%3Cpath d='M12 8v4'/%3E%3Cpath d='M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z'/%3E%3C/svg%3E");
}
`

const EXPORT_CSS = `
.markdown-body { max-width: 816px; margin: 40px auto; padding: 0 48px; }
@media (max-width: 640px) { .markdown-body { margin: 16px auto; padding: 0 16px; } }
@media (prefers-color-scheme: dark) {
  body { background: #1e1e1e; color: #e6e6e6; }
  h1, h2, h3, h4, h5 { color: #7cc0e0; }
  h6 { color: #a6a6a6; }
  blockquote { border-left-color: #555; color: #b0b0b0; }
  code, kbd, samp { background: #2d2d2d; }
  pre { background: #252525; border-color: #3c3c3c; }
  pre code { background: none; }
  th, td { border-color: #555; }
  th { background: #2d2d2d; }
  hr { border-top-color: #555; }
  a { color: #6cb6ff; }
  .markdown-alert-note { --alert-color: #4493f8; }
  .markdown-alert-tip { --alert-color: #3fb950; }
  .markdown-alert-important { --alert-color: #ab7df8; }
  .markdown-alert-warning { --alert-color: #d29922; }
  .markdown-alert-caution { --alert-color: #f85149; }
}
`

function printCss(pageSize: 'letter' | 'a4' | 'legal' | 'auto', landscape = false): string {
  const name = pageSize === 'auto' ? '' : pageSize === 'a4' ? 'A4' : pageSize
  const size = name || landscape ? ` size: ${[name, landscape ? 'landscape' : ''].filter(Boolean).join(' ')};` : ''
  return `
@page { margin: 1in;${size} }
body { margin: 0; }
h1, h2, h3, h4 { break-after: avoid; }
pre, blockquote, table, img, tr, .markdown-alert { break-inside: avoid; }
pre { white-space: pre-wrap; overflow: visible; }
.math-display, .mermaid-diagram { overflow: visible; }
a[href]::after { content: none; }
`
}

/**
 * Pictures given from the top of the repository, made relative to the document like any other.
 * Works on the final HTML to cover both `![]()` and `<img>` (a literal `<img` in text is escaped).
 */
function repoPictures(html: string, repo: RepoInfo | null | undefined): string {
  if (!repo) return html
  return html.replace(
    /(<img\s(?:[^>]*?\s)?src\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi,
    (_m, before: string, dq?: string, sq?: string, bare?: string) => {
      const quote = sq !== undefined ? "'" : '"'
      return before + quote + fromRepoRoot(dq ?? sq ?? bare ?? '', repo) + quote
    }
  )
}

export function renderDocumentHtml(markdown: string, options: DocumentHtmlOptions): string {
  const { yaml, body } = splitFrontMatter(markdown)
  const print = options.mode === 'print'
  const title = (options.title.trim() || frontMatterTitle(yaml) || 'Untitled').replace(/\s+/g, ' ')
  const base =
    print && options.baseDir ? `<base href="${escapeHtml(directoryToFileUrl(options.baseDir))}">` : ''
  const css = BASE_CSS + (print ? printCss(options.pageSize ?? 'auto', options.landscape) : EXPORT_CSS)

  return (
    '<!doctype html>' +
    '<html lang="en"><head>' +
    '<meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="generator" content="MDwrite">' +
    `<title>${escapeHtml(title)}</title>` +
    base +
    `<style>${css}</style>` +
    '</head><body>' +
    `<article class="markdown-body">${repoPictures(md.render(body, { diagrams: options.diagrams }), options.repo)}</article>` +
    '</body></html>\n'
  )
}
