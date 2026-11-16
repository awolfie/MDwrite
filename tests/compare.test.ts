// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { diffRows } from '../src/renderer/src/ui/compare-dialog'
import { normalizeText } from '../src/renderer/src/document-tab'

const lines = (n: number, prefix = 'line') => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join('\n') + '\n'

describe('Compare rows', () => {
  it('marks lines only on disk and only in MDwrite', () => {
    const rows = diffRows('a\nold\nc\n', 'a\nnew\nc\n')
    expect(rows).toEqual([
      { kind: ' ', text: 'a' },
      { kind: '-', text: 'old' },
      { kind: '+', text: 'new' },
      { kind: ' ', text: 'c' }
    ])
  })

  it('folds long unchanged stretches, keeping 3 lines of context', () => {
    const disk = lines(20) + 'old\n' + lines(20, 'after')
    const mine = lines(20) + 'new\n' + lines(20, 'after')
    const rows = diffRows(disk, mine)
    expect(rows[0]).toEqual({ kind: '…', text: '17 unchanged lines' })
    expect(rows.slice(1, 4).map((r) => r.text)).toEqual(['line 18', 'line 19', 'line 20'])
    expect(rows.at(-1)).toEqual({ kind: '…', text: '17 unchanged lines' })
    expect(rows.filter((r) => r.kind === '-' || r.kind === '+')).toHaveLength(2)
  })

  it('has no changed rows for identical text', () => {
    expect(diffRows('same\n', 'same\n').every((r) => r.kind === ' ')).toBe(true)
  })
})

describe('normalizeText', () => {
  it('ignores line endings and a BOM when comparing disk text', () => {
    expect(normalizeText('﻿a\r\nb\rc\n')).toBe('a\nb\nc\n')
  })
})
