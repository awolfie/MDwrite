import { getSchema } from '@tiptap/core'
import { schemaExtensions } from '../src/renderer/src/editor/schema'
import { parseMarkdown, serializeMarkdown, createMarkdownIt } from '../src/renderer/src/markdown'

export const schema = getSchema(schemaExtensions())
const md = createMarkdownIt()

/** Markdown -> editor document -> Markdown, ignoring the original source text. */
export function fresh(markdown: string): string {
  const { doc } = parseMarkdown(schema, markdown)
  doc.check()
  return serializeMarkdown(doc)
}

/** Markdown -> editor document -> Markdown, writing untouched blocks verbatim. */
export function preserved(markdown: string): string {
  const { doc, source } = parseMarkdown(schema, markdown)
  return serializeMarkdown(doc, { source })
}

/** Rendered HTML, normalised so that insignificant whitespace differences vanish. */
export function html(markdown: string): string {
  const BLOCK = /\s*(<\/?(?:p|li|ul|ol|h[1-6]|blockquote|pre|table|thead|tbody|tr|th|td|hr|div)\b[^>]*>)\s*/g
  // Keep <pre> contents exact; normalise whitespace everywhere else.
  return md
    .render(markdown)
    .split(/(<pre>[\s\S]*?<\/pre>)/)
    .map((part: string) => (part.startsWith('<pre>') ? part : part.replace(/\s+/g, ' ').replace(BLOCK, '$1').replace(/<br \/?>\s*/g, '<br>')))
    .join('')
    .trim()
}
