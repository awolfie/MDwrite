import { shell } from 'electron'

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

/** Opens a URL in the system handler, but only for http, https and mailto. */
export function openExternalSafe(url: unknown): void {
  if (typeof url !== 'string') return
  try {
    if (ALLOWED_PROTOCOLS.has(new URL(url).protocol)) void shell.openExternal(url)
  } catch {
    // not a valid URL: ignore
  }
}
