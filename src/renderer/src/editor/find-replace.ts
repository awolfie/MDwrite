import { Extension } from '@tiptap/core'
import type { Mark, Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { EditorView } from '@tiptap/pm/view'

export interface FindReplaceResult {
  from: number
  to: number
}

export interface FindReplaceOptions {
  caseSensitive?: boolean
  wholeWord?: boolean
}

export interface FindReplaceStorage {
  searchTerm: string
  caseSensitive: boolean
  wholeWord: boolean
  results: FindReplaceResult[]
  /** Index into `results` of the current match, or -1 when there are no results. */
  currentIndex: number
  /** True when the search stopped at MAX_RESULTS. */
  truncated: boolean
  /** Number of matches replaced by the most recent `replaceAll`. */
  lastReplaceCount: number
}

declare module '@tiptap/core' {
  interface Storage {
    findReplace: FindReplaceStorage
  }
  interface Commands<ReturnType> {
    findReplace: {
      /** Set the search term and recompute matches. */
      setSearchTerm: (term: string) => ReturnType
      /** Change case-sensitivity / whole-word options and recompute matches. */
      setSearchOptions: (options: FindReplaceOptions) => ReturnType
      /** Select the next match (wraps). False when there are no matches. */
      findNext: () => ReturnType
      /** Select the previous match (wraps). False when there are no matches. */
      findPrevious: () => ReturnType
      /** Replace the current match and advance to the next one. */
      replaceCurrent: (replacement: string) => ReturnType
      /** Replace every match in a single transaction. */
      replaceAll: (replacement: string) => ReturnType
      /** Clear the search term and results. */
      clearSearch: () => ReturnType
    }
  }
}

export const MAX_RESULTS = 10_000

const WORD_CHAR = '[\\p{L}\\p{N}_]'
/** Stands in for inline non-text nodes (hard breaks, images, ...) so offsets map 1:1 to positions. */
const PLACEHOLDER = '￼'

export const findReplaceKey = new PluginKey<FindReplacePluginState>('findReplace')

interface FindReplacePluginState {
  term: string
  caseSensitive: boolean
  wholeWord: boolean
  results: FindReplaceResult[]
  currentIndex: number
  truncated: boolean
  decorations: DecorationSet
  /** Bumped whenever the current match should be scrolled to the centre of the viewport. */
  scrollSeq: number
}

interface FindReplaceMeta {
  /** Centre the current match in the viewport after this transaction. */
  scroll?: boolean
  term?: string
  caseSensitive?: boolean
  wholeWord?: boolean
  /** Choose the current match as the first one at or after this position. */
  advanceTo?: number
  /** Explicit current index (findNext / findPrevious). */
  currentIndex?: number
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildRegExp(term: string, caseSensitive: boolean, wholeWord: boolean): RegExp | null {
  if (!term) return null
  let source = escapeRegExp(term)
  if (wholeWord) source = `(?<!${WORD_CHAR})${source}(?!${WORD_CHAR})`
  try {
    return new RegExp(source, caseSensitive ? 'gu' : 'giu')
  } catch {
    return null
  }
}

/** The searchable text of a textblock; its length equals `node.content.size`. */
function textblockText(node: PMNode): string {
  let text = ''
  node.forEach((child) => {
    text += child.isText ? child.text! : PLACEHOLDER.repeat(child.nodeSize)
  })
  return text
}

/**
 * Find all matches of `term` in `doc`. Matches never cross textblock boundaries.
 * Stops after MAX_RESULTS matches and reports `truncated`.
 */
export function findMatches(
  doc: PMNode,
  term: string,
  caseSensitive = false,
  wholeWord = false
): { results: FindReplaceResult[]; truncated: boolean } {
  const results: FindReplaceResult[] = []
  const re = buildRegExp(term, caseSensitive, wholeWord)
  if (!re) return { results, truncated: false }
  let truncated = false

  doc.descendants((node, pos) => {
    if (truncated) return false
    if (!node.isTextblock) return true
    if (node.content.size >= term.length) {
      const text = textblockText(node)
      const start = pos + 1
      re.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) {
          re.lastIndex++
          continue
        }
        if (results.length >= MAX_RESULTS) {
          truncated = true
          break
        }
        results.push({ from: start + m.index, to: start + m.index + m[0].length })
      }
    }
    return false
  })

  return { results, truncated }
}

function firstAtOrAfter(results: FindReplaceResult[], pos: number): number {
  if (results.length === 0) return -1
  // Binary search: results are sorted by `from`.
  let lo = 0
  let hi = results.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (results[mid].from < pos) lo = mid + 1
    else hi = mid
  }
  return lo < results.length ? lo : 0
}

function buildDecorations(doc: PMNode, results: FindReplaceResult[], current: number): DecorationSet {
  if (results.length === 0) return DecorationSet.empty
  const decos = results.map((r, i) =>
    Decoration.inline(r.from, r.to, {
      class: i === current ? 'search-match search-match-current' : 'search-match'
    })
  )
  return DecorationSet.create(doc, decos)
}

function marksAt(doc: PMNode, pos: number): readonly Mark[] {
  const node = doc.nodeAt(pos)
  if (node && node.isText) return node.marks
  return doc.resolve(pos).marks()
}

function currentMatch(storage: FindReplaceStorage): FindReplaceResult | null {
  return storage.results[storage.currentIndex] ?? null
}

function getPluginState(state: EditorState): FindReplacePluginState | undefined {
  return findReplaceKey.getState(state)
}

function scrollContainer(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p)
    if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

/**
 * Scroll so the match sits in the vertical centre of the editor's scroll container.
 * ProseMirror's own `scrollIntoView` is skipped while focus is outside the editor
 * (e.g. in the find box), and it only scrolls minimally anyway. The browser clamps
 * scrollTop, so matches near the top or bottom of the document go as far as they can.
 */
function centerMatch(view: EditorView, match: FindReplaceResult): void {
  let top: number
  let bottom: number
  try {
    const a = view.coordsAtPos(match.from, 1)
    const b = view.coordsAtPos(match.to, -1)
    top = Math.min(a.top, b.top)
    bottom = Math.max(a.bottom, b.bottom)
  } catch {
    return
  }
  const container = scrollContainer(view.dom)
  const isRoot = container === document.scrollingElement || container === document.documentElement
  const box = isRoot ? { top: 0, height: window.innerHeight } : container.getBoundingClientRect()
  const delta = (top + bottom) / 2 - (box.top + box.height / 2)
  if (Math.abs(delta) > 1) container.scrollTop += delta
}

export const FindReplace = Extension.create<Record<string, never>, FindReplaceStorage>({
  name: 'findReplace',

  addStorage() {
    return {
      searchTerm: '',
      caseSensitive: false,
      wholeWord: false,
      results: [],
      currentIndex: -1,
      truncated: false,
      lastReplaceCount: 0
    }
  },

  addCommands() {
    const storage = this.storage

    const selectMatch = (tr: Transaction, index: number) => {
      const match = storage.results[index]
      tr.setSelection(TextSelection.create(tr.doc, match.from, match.to))
      tr.setMeta(findReplaceKey, { currentIndex: index, scroll: true } satisfies FindReplaceMeta)
      tr.scrollIntoView()
    }

    return {
      setSearchTerm:
        (term) =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(findReplaceKey, { term, scroll: true } satisfies FindReplaceMeta)
          return true
        },

      setSearchOptions:
        (options) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            const meta: FindReplaceMeta = { scroll: true }
            if (options.caseSensitive !== undefined) meta.caseSensitive = options.caseSensitive
            if (options.wholeWord !== undefined) meta.wholeWord = options.wholeWord
            tr.setMeta(findReplaceKey, meta)
          }
          return true
        },

      findNext:
        () =>
        ({ tr, dispatch }) => {
          const n = storage.results.length
          if (n === 0) return false
          if (dispatch) selectMatch(tr, (storage.currentIndex + 1 + n) % n)
          return true
        },

      findPrevious:
        () =>
        ({ tr, dispatch }) => {
          const n = storage.results.length
          if (n === 0) return false
          const cur = storage.currentIndex < 0 ? 0 : storage.currentIndex
          if (dispatch) selectMatch(tr, (cur - 1 + n) % n)
          return true
        },

      replaceCurrent:
        (replacement) =>
        ({ tr, state, dispatch }) => {
          const match = currentMatch(storage)
          if (!match) return false
          if (match.to > tr.doc.content.size) return false
          if (!dispatch) return true

          const { schema } = state
          const marks = marksAt(tr.doc, match.from)
          if (replacement) tr.replaceWith(match.from, match.to, schema.text(replacement, marks))
          else tr.delete(match.from, match.to)

          const after = match.from + replacement.length
          // Select the next match (if any) in the new document.
          const { results } = findMatches(tr.doc, storage.searchTerm, storage.caseSensitive, storage.wholeWord)
          const next = firstAtOrAfter(results, after)
          if (next >= 0) {
            tr.setSelection(TextSelection.create(tr.doc, results[next].from, results[next].to))
            tr.scrollIntoView()
          }
          tr.setMeta(findReplaceKey, { advanceTo: after, scroll: true } satisfies FindReplaceMeta)
          return true
        },

      replaceAll:
        (replacement) =>
        ({ tr, state, dispatch }) => {
          const { results } = findMatches(tr.doc, storage.searchTerm, storage.caseSensitive, storage.wholeWord)
          if (results.length === 0) return false
          if (!dispatch) return true

          const { schema } = state
          // Iterate from the end so earlier positions stay valid.
          for (let i = results.length - 1; i >= 0; i--) {
            const { from, to } = results[i]
            if (replacement) tr.replaceWith(from, to, schema.text(replacement, marksAt(tr.doc, from)))
            else tr.delete(from, to)
          }
          storage.lastReplaceCount = results.length
          return true
        },

      clearSearch:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(findReplaceKey, { term: '' } satisfies FindReplaceMeta)
          return true
        }
    }
  },

  addProseMirrorPlugins() {
    const storage = this.storage

    const sync = (ps: FindReplacePluginState) => {
      storage.searchTerm = ps.term
      storage.caseSensitive = ps.caseSensitive
      storage.wholeWord = ps.wholeWord
      storage.results = ps.results
      storage.currentIndex = ps.currentIndex
      storage.truncated = ps.truncated
    }

    return [
      new Plugin<FindReplacePluginState>({
        key: findReplaceKey,

        state: {
          init: () => ({
            term: '',
            caseSensitive: false,
            wholeWord: false,
            results: [],
            currentIndex: -1,
            truncated: false,
            decorations: DecorationSet.empty,
            scrollSeq: 0
          }),

          apply(tr, prev) {
            const meta = tr.getMeta(findReplaceKey) as FindReplaceMeta | undefined
            const paramsChanged =
              !!meta && (meta.term !== undefined || meta.caseSensitive !== undefined || meta.wholeWord !== undefined)

            if (!tr.docChanged && !paramsChanged && !meta) return prev

            const term = meta?.term ?? prev.term
            const caseSensitive = meta?.caseSensitive ?? prev.caseSensitive
            const wholeWord = meta?.wholeWord ?? prev.wholeWord

            let { results, truncated } = prev
            let currentIndex = prev.currentIndex

            if (tr.docChanged || paramsChanged) {
              const found = findMatches(tr.doc, term, caseSensitive, wholeWord)
              results = found.results
              truncated = found.truncated

              if (meta?.advanceTo !== undefined) {
                currentIndex = firstAtOrAfter(results, meta.advanceTo)
              } else if (paramsChanged) {
                currentIndex = firstAtOrAfter(results, tr.selection.from)
              } else {
                // Plain edit: keep the current match if it still exists, else the next one.
                const old = prev.results[prev.currentIndex]
                const anchor = old ? tr.mapping.map(old.from) : tr.selection.from
                currentIndex = firstAtOrAfter(results, anchor)
              }
            }

            if (meta?.currentIndex !== undefined && meta.currentIndex < results.length) {
              currentIndex = meta.currentIndex
            }

            if (results.length === 0) currentIndex = -1

            return {
              term,
              caseSensitive,
              wholeWord,
              results,
              currentIndex,
              truncated,
              decorations: buildDecorations(tr.doc, results, currentIndex),
              scrollSeq: meta?.scroll ? prev.scrollSeq + 1 : prev.scrollSeq
            }
          }
        },

        view(view) {
          const initial = getPluginState(view.state)
          if (initial) sync(initial)
          return {
            update(v, prevState) {
              const ps = getPluginState(v.state)
              if (!ps) return
              sync(ps)
              const prev = getPluginState(prevState)
              const match = ps.results[ps.currentIndex]
              if (match && ps.scrollSeq !== prev?.scrollSeq) centerMatch(v, match)
            }
          }
        },

        props: {
          decorations(state) {
            return getPluginState(state)?.decorations
          }
        }
      })
    ]
  }
})
