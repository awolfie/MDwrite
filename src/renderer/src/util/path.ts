// Minimal path helpers for the renderer (no Node APIs here). Handles / and \ separators.

export function basename(p: string): string {
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p
}

export function dirname(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return i <= 0 ? p.slice(0, i + 1) : p.slice(0, i)
}

export function stripExtension(name: string): string {
  return name.replace(/\.[^.\\/]+$/, '')
}

export function isAbsolute(p: string): boolean {
  return /^([a-zA-Z]:[\\/]|[\\/])/.test(p)
}

/** Join a directory and a relative path written with forward slashes (as in Markdown). */
export function join(dir: string, rel: string): string {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
  const parts = dir.replace(/[\\/]+$/, '').split(/[\\/]/)
  for (const seg of rel.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  return parts.join(sep)
}

/** `p` relative to the folder `base`, with forward slashes, or null if `p` is not inside it. */
export function relativeInside(base: string, p: string): string | null {
  const norm = (s: string) => s.replace(/[\\/]+/g, '/').replace(/\/$/, '')
  // Windows drive paths compare case-insensitively.
  const key = (s: string) => (/^[a-zA-Z]:/.test(s) ? s.toLowerCase() : s)
  const b = norm(base)
  const q = norm(p)
  return key(q).startsWith(key(b) + '/') ? q.slice(b.length + 1) : null
}
