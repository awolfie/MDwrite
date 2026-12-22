// Minimal path helpers for the renderer (no Node APIs here). Handles / and \ separators.

import type { RepoInfo } from '../../../shared/ipc'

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

/**
 * A link or picture path starting with `/` means "from the top of the repository" on GitHub.
 * Returns it relative to the document's folder instead (`/docs/a.png` -> `../docs/a.png`).
 * Anything else comes back unchanged, including `/home/me/a.png`: only paths whose first
 * part exists at the top of the repository count, since MDwrite itself writes absolute paths
 * for pictures in unsaved documents.
 */
export function fromRepoRoot(target: string, repo: RepoInfo | null | undefined): string {
  const first = /^\/([^\\/?#]+)/.exec(target)?.[1]
  if (!repo || !first) return target
  let name = first
  try {
    name = decodeURIComponent(first)
  } catch {
    // Keep as written.
  }
  return repo.entries.includes(name) ? repo.up + target.slice(1) : target
}
