// Compare: the file as another program left it on disk vs. the unsaved version in MDwrite, as
// a line-by-line diff (unchanged stretches folded), with the choices for resolving it.

import { diffLines } from 'diff'
import { h } from './dom'
import { modal } from './picture-dialogs'

export type CompareChoice = 'keep' | 'reload' | 'copy'

const CONTEXT = 3

/** Rows of the diff: lines from disk only ('-'), from MDwrite only ('+'), shared (' '), or folded. */
export function diffRows(disk: string, mine: string): { kind: '-' | '+' | ' ' | '…'; text: string }[] {
  const rows: { kind: '-' | '+' | ' ' | '…'; text: string }[] = []
  const parts = diffLines(disk, mine)
  parts.forEach((part, i) => {
    const lines = part.value.replace(/\n$/, '').split('\n')
    if (part.added || part.removed) {
      for (const text of lines) rows.push({ kind: part.added ? '+' : '-', text })
      return
    }
    // Unchanged: keep a few lines next to changes, fold the rest.
    const first = i === 0
    const last = i === parts.length - 1
    const head = first ? 0 : CONTEXT
    const tail = last ? 0 : CONTEXT
    if (lines.length <= head + tail + 1) {
      for (const text of lines) rows.push({ kind: ' ', text })
      return
    }
    for (const text of lines.slice(0, head)) rows.push({ kind: ' ', text })
    rows.push({ kind: '…', text: `${lines.length - head - tail} unchanged lines` })
    for (const text of lines.slice(lines.length - tail)) rows.push({ kind: ' ', text })
  })
  return rows
}

export function compareDialog(title: string, disk: string, mine: string): Promise<CompareChoice | null> {
  return new Promise((resolve) => {
    const rows = diffRows(disk, mine)
    const changed = rows.some((r) => r.kind === '+' || r.kind === '-')
    const table = h(
      'div.compare-diff',
      { role: 'table', 'aria-label': 'Differences' },
      ...rows.map((r) =>
        h(
          `div.compare-row.compare-${r.kind === '+' ? 'mine' : r.kind === '-' ? 'disk' : r.kind === '…' ? 'fold' : 'same'}`,
          { role: 'row' },
          h('span.compare-sign', {}, r.kind === '…' ? '' : r.kind === ' ' ? '' : r.kind === '+' ? '+' : '−'),
          h('span.compare-text', {}, r.text || ' ')
        )
      )
    )
    const done = (v: CompareChoice | null) => {
      d.backdrop.remove()
      resolve(v)
    }
    const button = (label: string, choice: CompareChoice) => h('button', { type: 'button', onclick: () => done(choice) }, label)
    const d = modal(
      `Compare: ${title}`,
      [
        h(
          'p.compare-legend',
          {},
          h('span.compare-key.compare-disk', {}, '− On disk'),
          ' changed by another program  ',
          h('span.compare-key.compare-mine', {}, '+ Yours'),
          ' unsaved in MDwrite'
        ),
        changed ? table : h('p.crop-help', {}, 'The two versions are the same.'),
        h(
          'p.crop-help',
          {},
          'Save mine as a copy writes your version to a new file and opens it in its own tab, then loads the version on disk here, so you can copy what you need between the two.'
        )
      ],
      'Keep mine',
      () => done('keep'),
      () => done(null),
      h('span.compare-actions', {}, button('Save mine as a copy…', 'copy'), button('Reload theirs', 'reload'))
    )
    d.form.classList.add('modal-wide')
    d.ok.focus()
  })
}
