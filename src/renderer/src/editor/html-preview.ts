/**
 * Renders raw HTML found in Markdown the way GitHub shows it: parsed with
 * DOMParser (inert, no scripts run) and rebuilt from an allowlist of elements
 * and attributes. Nothing from the parsed document is carried over except what
 * is explicitly allowed.
 */

export interface PreviewOptions {
  /** Maps an image src from the Markdown file to a URL the editor can display. */
  resolveSrc?: (src: string) => string
}

const ALLOWED_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'span', 'br', 'hr',
  'b', 'i', 'strong', 'em', 's', 'strike', 'del', 'ins', 'sub', 'sup',
  'kbd', 'code', 'pre', 'tt', 'samp', 'var', 'q', 'blockquote',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
  'img', 'a', 'details', 'summary', 'picture', 'source', 'figure', 'figcaption',
  'abbr', 'cite', 'dfn', 'mark', 'small', 'time', 'ruby', 'rt', 'rp', 'wbr', 'bdo',
  'center'
])

/** Dropped together with their content. */
const DROPPED_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button',
  'textarea', 'select', 'noscript', 'template', 'svg', 'math', 'link', 'meta',
  'base', 'frame', 'frameset', 'head', 'title'
])

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']
const SIZED = ['img', 'td', 'th', 'table']
const ALIGNED = ['p', 'div', ...HEADINGS, 'img', 'td', 'th', 'table']

const SAFE_LINK_SCHEMES = new Set(['http', 'https', 'mailto'])
const SAFE_SIZE = /^\d+(\.\d+)?(px|%)?$/i
const SAFE_WORD = /^[a-z-]+$/i
const SAFE_LANG = /^[a-z0-9-]+$/i

/** Strips whitespace/control characters browsers ignore inside URL schemes. */
function compactUrl(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000- \u007f-\u009f]/g, '')
}

function schemeOf(compact: string): string | null {
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(compact)
  return m ? m[1].toLowerCase() : null
}

function safeHref(value: string): string | null {
  const v = value.trim()
  const compact = compactUrl(v)
  if (!compact) return null
  const scheme = schemeOf(compact)
  if (scheme === null) return v
  return SAFE_LINK_SCHEMES.has(scheme) ? v : null
}

function safeImgSrc(value: string, options: PreviewOptions | undefined): string | null {
  const v = value.trim()
  const compact = compactUrl(v)
  if (!compact) return null
  const scheme = schemeOf(compact)
  if (scheme === 'http' || scheme === 'https') return v
  if (scheme === 'data') return /^data:image\//i.test(compact) ? v : null
  if (scheme === 'javascript' || scheme === 'vbscript') return null
  // Relative or absolute local path (including Windows drive letters / file:).
  if (!options?.resolveSrc) return null
  let resolved: string
  try {
    resolved = options.resolveSrc(v)
  } catch {
    return null
  }
  if (!resolved) return null
  const rc = compactUrl(resolved)
  const rs = schemeOf(rc)
  if (rs === 'javascript' || rs === 'vbscript') return null
  if (rs === 'data' && !/^data:image\//i.test(rc)) return null
  return resolved
}

function copyAttributes(src: Element, out: HTMLElement, tag: string, options: PreviewOptions | undefined): boolean {
  const get = (name: string): string | null => src.getAttribute(name)

  const title = get('title')
  if (title !== null) out.setAttribute('title', title)
  const dir = get('dir')
  if (dir !== null && /^(ltr|rtl|auto)$/i.test(dir.trim())) out.setAttribute('dir', dir.trim().toLowerCase())
  const lang = get('lang')
  if (lang !== null && SAFE_LANG.test(lang.trim())) out.setAttribute('lang', lang.trim())

  if (tag === 'a') {
    const href = get('href')
    if (href !== null) {
      const safe = safeHref(href)
      if (safe !== null) out.setAttribute('href', safe)
    }
    out.setAttribute('rel', 'noopener noreferrer')
  }

  if (tag === 'img') {
    const srcAttr = get('src')
    const safe = srcAttr === null ? null : safeImgSrc(srcAttr, options)
    if (safe === null) return false
    out.setAttribute('src', safe)
    const alt = get('alt')
    if (alt !== null) out.setAttribute('alt', alt)
  }

  if (SIZED.includes(tag)) {
    for (const name of ['width', 'height']) {
      const v = get(name)
      if (v !== null && SAFE_SIZE.test(v.trim())) out.setAttribute(name, v.trim())
    }
  }

  if (ALIGNED.includes(tag)) {
    const v = get('align')
    if (v !== null && SAFE_WORD.test(v.trim())) out.setAttribute('align', v.trim().toLowerCase())
  }

  if (tag === 'td' || tag === 'th' || tag === 'tr') {
    const v = get('valign')
    if (v !== null && SAFE_WORD.test(v.trim())) out.setAttribute('valign', v.trim().toLowerCase())
  }

  if (tag === 'td' || tag === 'th') {
    for (const name of ['colspan', 'rowspan']) {
      const v = get(name)
      if (v !== null && /^\d{1,4}$/.test(v.trim())) out.setAttribute(name, v.trim())
    }
  }

  if (tag === 'details') out.setAttribute('open', '')

  return true
}

function convertChildren(from: Node, to: Node, doc: Document, options: PreviewOptions | undefined): void {
  for (let child = from.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 3) {
      to.appendChild(doc.createTextNode(child.nodeValue ?? ''))
      continue
    }
    if (child.nodeType !== 1) continue // comments, processing instructions, ...
    const el = child as Element
    const name = el.localName.toLowerCase()
    if (DROPPED_TAGS.has(name)) continue
    if (!ALLOWED_TAGS.has(name)) {
      convertChildren(el, to, doc, options) // unwrap
      continue
    }
    // <center> renders like a centred div.
    const outTag = name === 'center' ? 'div' : name
    const out = doc.createElement(outTag)
    if (!copyAttributes(el, out, outTag, options)) continue
    if (name === 'center') out.setAttribute('align', 'center')
    convertChildren(el, out, doc, options)
    to.appendChild(out)
  }
}

/** Sanitized, rendered DOM for a raw HTML snippet, like GitHub shows it. Uses DOMParser (no scripts run). */
export function renderHtmlPreview(html: string, doc: Document, options?: PreviewOptions): DocumentFragment {
  // Explicit <body> so head-only tags in a snippet land in the body and can be
  // dropped by the allowlist; stray closing tags are ignored by the parser.
  const parsed = new DOMParser().parseFromString(`<!doctype html><html><body>${html}`, 'text/html')
  const fragment = doc.createDocumentFragment()
  convertChildren(parsed.body, fragment, doc, options)
  return fragment
}

/** True if the fragment shows anything: non-whitespace text, an img, br, hr, or a table/details element. */
export function previewHasContent(fragment: DocumentFragment): boolean {
  if ((fragment.textContent ?? '').trim() !== '') return true
  return fragment.querySelector('img, br, hr, table, details') !== null
}
