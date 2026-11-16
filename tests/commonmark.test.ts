// Runs every example of the CommonMark spec through the editor model and back.
// "Renders identically" means markdown-it produces the same HTML for the original
// and for MDwrite's output, i.e. no content or structure was lost.
import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { fresh, preserved, html } from './helpers'

const require = createRequire(import.meta.url)
const { tests } = require('commonmark-spec') as {
  tests: { markdown: string; section: string; number: number }[]
}

/**
 * Spec examples MDwrite knowingly normalises when it rewrites a block. Their visible text is
 * still asserted to be identical. See docs/DECISIONS.md ("Round-trip guarantees").
 */
const KNOWN_FRESH_DIFFERENCES = new Set<number>([
  // A mark nested in itself (`*a *b* c*`, `****x****`) collapses to one level: ProseMirror
  // cannot nest a mark inside the same mark. Looks the same.
  369, 373, 389, 407, 408, 409, 413, 417, 418, 419, 425, 426, 427, 432, 461, 463, 464, 465, 466, 468,
  // Links with no text are invisible and cannot exist in the editor model.
  484, 487,
  // Inline </pre> after a soft line break: only whitespace inside a raw HTML <pre> differs.
  148
])

const textOf = (h: string) => h.replace(/<[^>]*>/g, "").replace(/s+/g, " ").trim()

function check(serialize: (md: string) => string) {
  const failures: number[] = []
  for (const t of tests) {
    let ok = false
    try {
      ok = html(serialize(t.markdown)) === html(t.markdown)
    } catch {
      ok = false
    }
    if (!ok) failures.push(t.number)
  }
  return failures
}

describe('CommonMark spec', () => {
  it('every example survives an unedited round trip', () => {
    expect(check(preserved)).toEqual([])
  })

  it('every example survives a full re-serialization (except known normalisations)', () => {
    const failures = check(fresh).filter((n) => !KNOWN_FRESH_DIFFERENCES.has(n))
    if (failures.length) console.log('fresh failures:', failures.join(','))
    expect(failures).toEqual([])
  })

  it("known normalisations keep the visible text", () => {
    for (const t of tests.filter((x) => KNOWN_FRESH_DIFFERENCES.has(x.number))) {
      if (t.number === 484 || t.number === 487) continue
      expect(textOf(html(fresh(t.markdown))), `example ${t.number}`).toBe(textOf(html(t.markdown)))
    }
  })
})
