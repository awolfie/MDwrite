// Word's Navigation Pane: the document's headings as an outline on the left. Click one to go to
// it; the heading the caret is under is highlighted.

import type { Editor } from '@tiptap/core'
import { X } from 'lucide'
import { h, icon } from './dom'

interface Heading {
  pos: number
  level: number
  text: string
}

export interface NavigationActions {
  close(): void
}

export class NavigationPane {
  readonly el: HTMLElement
  private list = h('div.nav-list', { role: 'list' })
  private empty = h(
    'p.nav-empty',
    {},
    'This document has no headings. Use Heading 1, Heading 2… on the Home tab and they appear here.'
  )
  private headings: Heading[] = []
  private items: HTMLButtonElement[] = []
  private signature = ''
  private editor: Editor | null = null
  private current = -1

  constructor(actions: NavigationActions) {
    this.el = h(
      'aside.nav-pane',
      { 'aria-label': 'Navigation', hidden: true },
      h(
        'div.nav-header',
        {},
        h('span', {}, 'Navigation'),
        h('button.nav-close', { type: 'button', title: 'Close', 'aria-label': 'Close navigation pane', onclick: () => actions.close() }, icon(X, 14))
      ),
      h('div.nav-subtitle', {}, 'Headings'),
      this.list,
      this.empty
    )
  }

  get visible(): boolean {
    return !this.el.hidden
  }

  setVisible(on: boolean): void {
    this.el.hidden = !on
    if (on) this.update(this.editor)
  }

  /** Re-read the headings of `editor`'s document (cheap when they haven't changed). */
  update(editor: Editor | null): void {
    this.editor = editor
    if (this.el.hidden) return
    const headings: Heading[] = []
    editor?.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading') {
        headings.push({ pos, level: node.attrs.level, text: node.textContent.trim() })
        return false
      }
      return !node.isTextblock
    })
    this.headings = headings
    const signature = headings.map((x) => `${x.level}\u0000${x.text}`).join('\u0001')
    if (signature !== this.signature) {
      this.signature = signature
      this.items = headings.map((x, i) =>
        h(
          'button.nav-item',
          {
            type: 'button',
            role: 'listitem',
            title: x.text,
            style: `padding-left: ${8 + (x.level - 1) * 14}px`,
            'data-level': x.level,
            // Keep keyboard focus in the document, so typing after a click goes there.
            onmousedown: (e: Event) => e.preventDefault(),
            onclick: () => this.go(i)
          },
          x.text || '(empty heading)'
        )
      )
      this.list.replaceChildren(...this.items)
      this.empty.hidden = headings.length > 0
      this.current = -1
    }
    this.highlight()
  }

  /** Highlight the heading the caret is under (the last one before it). */
  highlight(): void {
    if (this.el.hidden || !this.editor) return
    const at = this.editor.state.selection.from
    let index = -1
    for (let i = 0; i < this.headings.length && this.headings[i].pos <= at; i++) index = i
    if (index === this.current) return
    this.items[this.current]?.classList.remove('current')
    this.current = index
    const item = this.items[index]
    if (item) {
      item.classList.add('current')
      // Scroll only the list (scrollIntoView would also scroll the window and its ancestors).
      const list = this.list.getBoundingClientRect()
      const r = item.getBoundingClientRect()
      if (r.top < list.top) this.list.scrollTop -= list.top - r.top
      else if (r.bottom > list.bottom) this.list.scrollTop += r.bottom - list.bottom
    }
  }

  private go(index: number): void {
    const editor = this.editor
    const heading = this.headings[index]
    if (!editor || !heading) return
    // Caret at the start of the heading, and the heading at the top of the window, like Word.
    // Focus synchronously: TipTap's focus() waits for an animation frame and could re-apply this
    // jump after the user has already clicked elsewhere.
    editor.view.focus()
    editor.commands.setTextSelection(heading.pos + 1)
    const dom = editor.view.nodeDOM(heading.pos)
    const host = dom instanceof HTMLElement ? dom.closest<HTMLElement>('.editor-host') : null
    if (dom instanceof HTMLElement && host) {
      host.scrollTop += dom.getBoundingClientRect().top - host.getBoundingClientRect().top - 16
    }
  }
}
