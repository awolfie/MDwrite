// Equation editor: LaTeX source with a live KaTeX preview.

import katex from 'katex'
import { h } from './dom'
import { modal } from './picture-dialogs'

/** Resolves to the edited LaTeX (empty string = remove the equation), or null if cancelled. */
export function mathDialog(latex: string): Promise<string | null> {
  return new Promise((resolve) => {
    const source = h('textarea.math-source', { rows: 4, spellcheck: 'false', placeholder: 'e.g. x^2 + y^2 = z^2' })
    source.value = latex
    const preview = h('div.math-preview')
    const update = () => katex.render(source.value || '\\square', preview, { displayMode: true, throwOnError: false })
    source.addEventListener('input', update)
    update()
    const done = (v: string | null) => {
      d.backdrop.remove()
      resolve(v)
    }
    const d = modal(
      'Equation',
      [
        h('label.field.field-stack', {}, h('span', {}, 'LaTeX'), source),
        preview,
        h('p.crop-help', {}, 'Saved in the file as $…$, which GitHub shows as an equation. Ctrl+Enter to finish.')
      ],
      'OK',
      () => done(source.value.trim()),
      () => done(null)
    )
    source.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        d.form.requestSubmit()
      }
    })
    source.focus()
    source.select()
  })
}
