// The Word-style ribbon: tabs (File, Home, Insert, Table, View, Review) with grouped buttons.
// Buttons are declared as data; `refresh()` updates pressed/disabled state from the editor.

import type { Editor } from '@tiptap/core'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import { NodeSelection } from '@tiptap/pm/state'
import type { AlertType } from '../markdown/alerts'
import { inCheckboxCell } from '../editor/cell-checkbox'
import {
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  BookOpen,
  Bold,
  ClipboardPaste,
  Code,
  Columns3,
  Copy,
  FileText,
  Globe,
  Image,
  Italic,
  Link,
  List,
  ListIndentDecrease,
  ListIndentIncrease,
  ListOrdered,
  ListTodo,
  Minus,
  Moon,
  Redo2,
  RemoveFormatting,
  Replace,
  Rows3,
  Scissors,
  Search,
  SpellCheck,
  SquareCode,
  Strikethrough,
  Asterisk,
  Sigma,
  Workflow,
  PanelLeft,
  Subscript,
  Superscript,
  Table,
  TableRowsSplit,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  TextQuote,
  Trash,
  Undo2,
  ZoomIn,
  ZoomOut,
  Info,
  Lightbulb,
  MessageSquareWarning,
  MessageSquareOff,
  TriangleAlert,
  OctagonAlert,
  Crop,
  Scaling,
  RotateCcwSquare,
  RotateCwSquare,
  ImageOff,
  TextCursorInput,
  type IconNode
} from 'lucide'
import { h, icon } from './dom'

export interface RibbonActions {
  editor(): Editor | null
  openBackstage(): void
  insertLink(): void
  insertImage(): void
  find(): void
  replace(): void
  zoomBy(delta: number): void
  zoomReset(): void
  setPageView(on: boolean): void
  isPageView(): boolean
  toggleTheme(): void
  isDark(): boolean
  toggleSpellcheck(): void
  isSpellcheck(): boolean
  wordCount(): void
  editPicture(op: PictureOp): void
  insertEquation(): void
  toggleNavPane(): void
  isNavPane(): boolean
  setAutosave(on: boolean): void
  isAutosave(): boolean
}

export type PictureOp = 'crop' | 'size' | 'rotateLeft' | 'rotateRight' | 'reset' | 'altText'

/** A picture is selected (clicked), which is what Picture Format acts on. */
export function isPicture(e: Editor): boolean {
  const sel = e.state.selection
  return sel instanceof NodeSelection && sel.node.type.name === 'image'
}

interface ButtonSpec {
  icon: IconNode
  label: string
  /** Tooltip; defaults to label. Include the shortcut like Word does. */
  title?: string
  size?: 'small' | 'wide' | 'large'
  run(e: Editor | null): void
  active?(e: Editor): boolean
  enabled?(e: Editor): boolean
  /** Toggle state that doesn't depend on the editor (view settings). */
  pressed?(): boolean
}

const mod = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl+'

const STYLES = [
  { id: 'paragraph', label: 'Normal', preview: 'font-size:12px' },
  ...[1, 2, 3, 4, 5, 6].map((level) => ({
    id: `h${level}`,
    label: `Heading ${level}`,
    preview: `color:var(--doc-heading,#0f4761);font-size:${[15, 14, 13, 12, 12, 12][level - 1]}px;${level >= 4 && level % 2 === 0 ? 'font-style:italic;' : ''}`
  })),
  { id: 'quote', label: 'Quote', preview: 'font-style:italic;color:#595959' },
  { id: 'code', label: 'Code', preview: 'font-family:var(--mono-font);font-size:11px' }
]

function styleActive(e: Editor, id: string): boolean {
  if (id === 'quote') return e.isActive('blockquote')
  if (id === 'code') return e.isActive('codeBlock')
  if (id === 'paragraph') return e.isActive('paragraph') && !e.isActive('blockquote')
  return e.isActive('heading', { level: Number(id.slice(1)) })
}

function applyStyle(e: Editor, id: string): void {
  const c = e.chain().focus()
  if (id === 'quote') c.toggleBlockquote().run()
  else if (id === 'code') c.toggleCodeBlock().run()
  else if (id === 'paragraph') c.setParagraph().run()
  else c.toggleHeading({ level: Number(id.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6 }).run()
}

/** Set GFM column alignment on every cell in the columns touched by the selection. */
function alignColumn(e: Editor, align: 'left' | 'center' | 'right' | null): void {
  const { state } = e
  const $pos = state.selection.$from
  let depth = $pos.depth
  while (depth > 0 && $pos.node(depth).type.name !== 'table') depth--
  if (depth === 0) return
  const table = $pos.node(depth)
  const tableStart = $pos.start(depth)
  const map = TableMap.get(table)
  const cols = new Set<number>()
  const sel = state.selection
  if (sel instanceof CellSelection) {
    sel.forEachCell((_n, pos) => cols.add(map.colCount(pos - tableStart)))
  } else {
    for (let d = $pos.depth; d > depth; d--) {
      const t = $pos.node(d).type.name
      if (t === 'tableCell' || t === 'tableHeader') {
        cols.add(map.colCount($pos.before(d) - tableStart))
        break
      }
    }
  }
  const tr = state.tr
  for (const col of cols) {
    for (let row = 0; row < map.height; row++) {
      const cellPos = map.map[row * map.width + col]
      const cell = table.nodeAt(cellPos)
      if (cell) tr.setNodeMarkup(tableStart + cellPos, undefined, { ...cell.attrs, align })
    }
  }
  e.view.dispatch(tr)
  e.commands.focus()
}

export class Ribbon {
  readonly el: HTMLElement
  private tabs = new Map<string, { tab: HTMLButtonElement; panel: HTMLDivElement }>()
  private buttons: { el: HTMLButtonElement; spec: ButtonSpec }[] = []
  private styleItems: { el: HTMLButtonElement; id: string }[] = []
  private current = 'home'
  private tableTab!: HTMLButtonElement
  private pictureTab!: HTMLButtonElement
  private autosave!: HTMLInputElement

  constructor(private actions: RibbonActions) {
    const tabRow = h('div.ribbon-tabs', { role: 'tablist' })
    const panels = h('div.ribbon-panels')
    this.el = h('nav.ribbon', {}, tabRow, panels)

    const fileTab = h('button.ribbon-tab.file-tab', { onclick: () => actions.openBackstage() }, 'File')
    tabRow.append(fileTab)

    const run = (fn: (e: Editor) => void) => (e: Editor | null) => e && fn(e)
    // In a table cell, Checklist adds or removes a cell checkbox (saved as [ ] / [x]).
    const checklist = run((e) => void (e.can().toggleCellCheckbox() ? e.chain().focus().toggleCellCheckbox().run() : e.chain().focus().toggleTaskList().run()))
    const checklistActive = (e: Editor) => e.isActive('taskList') || inCheckboxCell(e.state)
    const chain = (fn: (c: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) =>
      run((e) => fn(e.chain().focus()).run())
    // Real cut/copy/paste through the main process (execCommand('paste') is blocked), so
    // pasting from the ribbon goes through the same clean-up as Ctrl+V.
    const clipboard = (command: 'cut' | 'copy' | 'paste') =>
      run((e) => {
        // Synchronous focus (TipTap's focus command is deferred), so the paste lands in the
        // document even when a ribbon tab button still has focus.
        e.view.focus()
        window.mdwrite.clipboardCommand(command)
      })

    this.addTab('home', 'Home', [
      {
        label: 'Clipboard',
        rows: [
          [{ icon: ClipboardPaste, label: 'Paste', title: `Paste (${mod}V)`, size: 'large', run: clipboard('paste') }],
          [
            { icon: Scissors, label: 'Cut', title: `Cut (${mod}X)`, size: 'wide', run: clipboard('cut') },
            { icon: Copy, label: 'Copy', title: `Copy (${mod}C)`, size: 'wide', run: clipboard('copy') }
          ]
        ]
      },
      {
        label: 'Undo',
        rows: [
          [
            { icon: Undo2, label: 'Undo', title: `Undo (${mod}Z)`, run: chain((c) => c.undo()), enabled: (e) => e.can().undo() },
            { icon: Redo2, label: 'Redo', title: `Redo (${mod}Y)`, run: chain((c) => c.redo()), enabled: (e) => e.can().redo() }
          ]
        ]
      },
      {
        label: 'Font',
        rows: [
          [
            { icon: Bold, label: 'Bold', title: `Bold (${mod}B)`, run: chain((c) => c.toggleBold()), active: (e) => e.isActive('bold') },
            { icon: Italic, label: 'Italic', title: `Italic (${mod}I)`, run: chain((c) => c.toggleItalic()), active: (e) => e.isActive('italic') },
            { icon: Strikethrough, label: 'Strikethrough', title: `Strikethrough (${mod}Shift+X)`, run: chain((c) => c.toggleStrike()), active: (e) => e.isActive('strike') },
            { icon: Code, label: 'Code', title: `Inline code (${mod}E)`, run: chain((c) => c.toggleCode()), active: (e) => e.isActive('code') }
          ],
          [
            { icon: Subscript, label: 'Subscript', title: `Subscript (${mod},) — saved as <sub>`, run: chain((c) => c.toggleMark('subscript')), active: (e) => e.isActive('subscript') },
            { icon: Superscript, label: 'Superscript', title: `Superscript (${mod}.) — saved as <sup>`, run: chain((c) => c.toggleMark('superscript')), active: (e) => e.isActive('superscript') },
            { icon: Link, label: 'Link', title: `Link (${mod}K)`, run: () => actions.insertLink(), active: (e) => e.isActive('link') },
            { icon: RemoveFormatting, label: 'Clear Formatting', title: 'Clear All Formatting', run: chain((c) => c.unsetAllMarks().clearNodes()) }
          ]
        ]
      },
      {
        label: 'Paragraph',
        rows: [
          [
            { icon: List, label: 'Bullets', title: `Bullets (${mod}Shift+L)`, run: chain((c) => c.toggleBulletList()), active: (e) => e.isActive('bulletList') },
            { icon: ListOrdered, label: 'Numbering', title: `Numbering (${mod}Shift+7)`, run: chain((c) => c.toggleOrderedList()), active: (e) => e.isActive('orderedList') },
            { icon: ListTodo, label: 'Checklist', title: `Checklist (${mod}Shift+9)`, run: checklist, active: checklistActive }
          ],
          [
            {
              icon: ListIndentDecrease,
              label: 'Decrease Indent',
              title: 'Decrease Indent (Shift+Tab)',
              run: run((e) => (e.can().liftListItem('taskItem') ? e.chain().focus().liftListItem('taskItem').run() : e.chain().focus().liftListItem('listItem').run())),
              enabled: (e) => e.can().liftListItem('listItem') || e.can().liftListItem('taskItem')
            },
            {
              icon: ListIndentIncrease,
              label: 'Increase Indent',
              title: 'Increase Indent (Tab)',
              run: run((e) => (e.can().sinkListItem('taskItem') ? e.chain().focus().sinkListItem('taskItem').run() : e.chain().focus().sinkListItem('listItem').run())),
              enabled: (e) => e.can().sinkListItem('listItem') || e.can().sinkListItem('taskItem')
            },
            { icon: TextQuote, label: 'Quote', title: 'Quote (Ctrl+Shift+B)', run: chain((c) => c.toggleBlockquote()), active: (e) => e.isActive('blockquote') }
          ]
        ]
      },
      { label: 'Styles', custom: () => this.buildStyleGallery() },
      {
        label: 'Editing',
        rows: [
          [{ icon: Search, label: 'Find', title: `Find (${mod}F)`, size: 'wide', run: () => actions.find() }],
          [{ icon: Replace, label: 'Replace', title: `Replace (${mod}H)`, size: 'wide', run: () => actions.replace() }]
        ]
      }
    ])

    this.addTab('insert', 'Insert', [
      { label: 'Tables', custom: () => this.buildTablePicker() },
      {
        label: 'Illustrations',
        rows: [
          [
            { icon: Image, label: 'Pictures', title: 'Insert a picture from a file', size: 'large', run: () => actions.insertImage() },
            {
              icon: Workflow,
              label: 'Diagram',
              title: 'Insert a Mermaid diagram (```mermaid, shown as a diagram on GitHub)',
              size: 'large',
              run: chain((c) =>
                c.insertContent({
                  type: 'codeBlock',
                  attrs: { language: 'mermaid' },
                  content: [{ type: 'text', text: 'flowchart LR\n  A[Start] --> B{Decision}\n  B -->|Yes| C[Done]\n  B -->|No| A' }]
                })
              )
            }
          ]
        ]
      },
      {
        label: 'Links',
        rows: [[{ icon: Link, label: 'Link', title: `Insert Link (${mod}K)`, size: 'large', run: () => actions.insertLink() }]]
      },
      {
        label: 'Blocks',
        rows: [
          [
            { icon: SquareCode, label: 'Code Block', title: 'Code block (type ``` then space)', size: 'large', run: chain((c) => c.toggleCodeBlock()), active: (e) => e.isActive('codeBlock') },
            { icon: TextQuote, label: 'Quote', size: 'large', run: chain((c) => c.toggleBlockquote()), active: (e) => e.isActive('blockquote') },
            { icon: Minus, label: 'Horizontal Line', title: 'Horizontal line (type --- )', size: 'large', run: chain((c) => c.setHorizontalRule()) },
            { icon: ListTodo, label: 'Checklist', size: 'large', run: checklist, active: checklistActive }
          ]
        ]
      },
      { label: 'Callouts', custom: () => this.buildAlertMenu() },
      {
        label: 'References',
        rows: [[{ icon: Asterisk, label: 'Footnote', title: mod === '⌘' ? 'Insert Footnote' : 'Insert Footnote (Ctrl+Alt+F)', size: 'large', run: chain((c) => c.insertFootnote()) }]]
      },
      {
        label: 'Symbols',
        rows: [[{ icon: Sigma, label: 'Equation', title: 'Insert Equation (LaTeX, GitHub $…$ syntax). On an empty line: a display equation', size: 'large', run: () => actions.insertEquation() }]]
      }
    ])

    const inTable = (e: Editor) => e.isActive('table')
    this.addTab('table', 'Table', [
      {
        label: 'Rows & Columns',
        rows: [
          [
            { icon: BetweenHorizontalStart, label: 'Insert Above', size: 'large', run: chain((c) => c.addRowBefore()), enabled: inTable },
            { icon: BetweenHorizontalEnd, label: 'Insert Below', size: 'large', run: chain((c) => c.addRowAfter()), enabled: inTable },
            { icon: BetweenVerticalStart, label: 'Insert Left', size: 'large', run: chain((c) => c.addColumnBefore()), enabled: inTable },
            { icon: BetweenVerticalEnd, label: 'Insert Right', size: 'large', run: chain((c) => c.addColumnAfter()), enabled: inTable }
          ]
        ]
      },
      {
        label: 'Delete',
        rows: [
          [{ icon: Rows3, label: 'Delete Row', size: 'wide', run: chain((c) => c.deleteRow()), enabled: inTable }],
          [{ icon: Columns3, label: 'Delete Column', size: 'wide', run: chain((c) => c.deleteColumn()), enabled: inTable }],
          [{ icon: Trash, label: 'Delete Table', size: 'wide', run: chain((c) => c.deleteTable()), enabled: inTable }]
        ]
      },
      {
        label: 'Options',
        rows: [[{ icon: TableRowsSplit, label: 'Header Row', title: 'Toggle header row', size: 'large', run: chain((c) => c.toggleHeaderRow()), enabled: inTable }]]
      },
      {
        label: 'Column Alignment',
        rows: [
          [
            { icon: TextAlignStart, label: 'Align Left', run: run((e) => alignColumn(e, 'left')), enabled: inTable },
            { icon: TextAlignCenter, label: 'Center', run: run((e) => alignColumn(e, 'center')), enabled: inTable },
            { icon: TextAlignEnd, label: 'Align Right', run: run((e) => alignColumn(e, 'right')), enabled: inTable }
          ]
        ]
      }
    ])
    this.tableTab = this.tabs.get('table')!.tab
    this.tableTab.classList.add('contextual')
    this.tableTab.hidden = true

    const pic = (op: PictureOp) => () => actions.editPicture(op)
    this.addTab('picture', 'Picture Format', [
      {
        label: 'Size',
        rows: [
          [
            { icon: Crop, label: 'Crop', title: 'Crop the picture', size: 'large', run: pic('crop'), enabled: isPicture },
            { icon: Scaling, label: 'Size', title: 'Change the picture size (or drag a corner handle)', size: 'large', run: pic('size'), enabled: isPicture }
          ]
        ]
      },
      {
        label: 'Arrange',
        rows: [
          [
            { icon: RotateCcwSquare, label: 'Rotate Left', title: 'Rotate left 90°', size: 'large', run: pic('rotateLeft'), enabled: isPicture },
            { icon: RotateCwSquare, label: 'Rotate Right', title: 'Rotate right 90°', size: 'large', run: pic('rotateRight'), enabled: isPicture }
          ]
        ]
      },
      {
        label: 'Adjust',
        rows: [
          [
            { icon: ImageOff, label: 'Reset Picture', title: 'Discard all edits and use the original picture', size: 'large', run: pic('reset'), enabled: isPicture },
            { icon: TextCursorInput, label: 'Alt Text', title: 'Describe the picture for screen readers', size: 'large', run: pic('altText'), enabled: isPicture }
          ]
        ]
      }
    ])
    this.pictureTab = this.tabs.get('picture')!.tab
    this.pictureTab.classList.add('contextual')
    this.pictureTab.hidden = true

    this.addTab('view', 'View', [
      {
        label: 'Views',
        rows: [
          [
            { icon: FileText, label: 'Print Layout', size: 'large', run: () => actions.setPageView(true), pressed: () => actions.isPageView() },
            { icon: Globe, label: 'Web Layout', size: 'large', run: () => actions.setPageView(false), pressed: () => !actions.isPageView() }
          ]
        ]
      },
      {
        label: 'Show',
        rows: [
          [{ icon: PanelLeft, label: 'Navigation Pane', title: 'Show the headings outline; click one to go to it', size: 'large', run: () => actions.toggleNavPane(), pressed: () => actions.isNavPane() }]
        ]
      },
      {
        label: 'Zoom',
        rows: [
          [
            { icon: ZoomIn, label: 'Zoom In', title: `Zoom In (${mod}=)`, size: 'large', run: () => actions.zoomBy(0.1) },
            { icon: ZoomOut, label: 'Zoom Out', title: `Zoom Out (${mod}-)`, size: 'large', run: () => actions.zoomBy(-0.1) },
            { icon: BookOpen, label: '100%', title: `Reset zoom (${mod}0)`, size: 'large', run: () => actions.zoomReset() }
          ]
        ]
      },
      {
        label: 'Theme',
        rows: [[{ icon: Moon, label: 'Dark Mode', size: 'large', run: () => actions.toggleTheme(), pressed: () => actions.isDark() }]]
      }
    ])

    this.addTab('review', 'Review', [
      {
        label: 'Proofing',
        rows: [
          [
            { icon: SpellCheck, label: 'Spelling', title: 'Check spelling as you type', size: 'large', run: () => actions.toggleSpellcheck(), pressed: () => actions.isSpellcheck() },
            { icon: FileText, label: 'Word Count', size: 'large', run: () => actions.wordCount() }
          ]
        ]
      }
    ])

    // Order tabs like Word: File, Home, Insert, (Table), View, Review.
    for (const id of ['home', 'insert', 'table', 'picture', 'view', 'review']) {
      const t = this.tabs.get(id)!
      tabRow.append(t.tab)
      panels.append(t.panel)
    }

    this.autosave = h('input', { type: 'checkbox' })
    this.autosave.checked = actions.isAutosave()
    this.autosave.addEventListener('change', () => actions.setAutosave(this.autosave.checked))
    tabRow.append(
      h('div.ribbon-spacer'),
      h('label.autosave-toggle', { title: 'Save changes to the file automatically' }, this.autosave, h('span', {}, 'AutoSave'))
    )

    this.select('home')
  }

  private addTab(
    id: string,
    label: string,
    groups: ({ label: string; rows: ButtonSpec[][] } | { label: string; custom: () => HTMLElement })[]
  ) {
    const tab = h('button.ribbon-tab', { role: 'tab', onclick: () => this.select(id) }, label)
    // Like Word, switching ribbon tabs leaves the caret in the document.
    tab.addEventListener('mousedown', (ev) => ev.preventDefault())
    const panel = h('div.ribbon-panel', { role: 'tabpanel' })
    for (const g of groups) {
      const body = h('div.ribbon-group-body')
      if ('custom' in g) {
        body.append(g.custom())
      } else {
        const allLarge = g.rows.every((r) => r.every((b) => b.size === 'large'))
        if (allLarge) {
          for (const row of g.rows) for (const spec of row) body.append(this.button(spec))
        } else {
          // Large buttons stand alone; the remaining rows stack into a column like Word.
          const col = h('div.rb-col')
          for (const row of g.rows) {
            const large = row.filter((b) => b.size === 'large')
            for (const spec of large) body.append(this.button(spec))
            const small = row.filter((b) => b.size !== 'large')
            if (small.length) col.append(h('div.rb-row', {}, ...small.map((s) => this.button(s))))
          }
          if (col.childElementCount) body.append(col)
        }
      }
      panel.append(h('div.ribbon-group', {}, body, h('div.ribbon-group-label', {}, g.label)))
    }
    this.tabs.set(id, { tab, panel })
  }

  private button(spec: ButtonSpec): HTMLButtonElement {
    const size = spec.size ?? 'small'
    const cls = size === 'large' ? 'button.rb.rb-large' : size === 'wide' ? 'button.rb.rb-wide' : 'button.rb'
    const el = h(cls as 'button', {
      title: spec.title ?? spec.label,
      'aria-label': spec.label,
      type: 'button'
    })
    el.append(icon(spec.icon, size === 'large' ? 28 : 16))
    if (size !== 'small') el.append(h('span', {}, spec.label))
    // Keep the editor's selection: act on mousedown without stealing focus.
    el.addEventListener('mousedown', (ev) => ev.preventDefault())
    el.addEventListener('click', () => {
      spec.run(this.actions.editor())
      this.refresh()
    })
    this.buttons.push({ el, spec })
    return el
  }

  private buildStyleGallery(): HTMLElement {
    const gallery = h('div.style-gallery', { role: 'listbox', 'aria-label': 'Styles' })
    for (const s of STYLES) {
      const el = h('button.style-item', { type: 'button', title: s.label }, h('span.style-preview', { style: s.preview }, s.label))
      el.addEventListener('mousedown', (ev) => ev.preventDefault())
      el.addEventListener('click', () => {
        const e = this.actions.editor()
        if (e) applyStyle(e, s.id)
        this.refresh()
      })
      gallery.append(el)
      this.styleItems.push({ el, id: s.id })
    }
    return gallery
  }

  /** Insert > Alert: a dropdown of the five GitHub alert types, plus Remove Alert. */
  private buildAlertMenu(): HTMLElement {
    const items: [AlertType | null, IconNode, string][] = [
      ['note', Info, 'Note'],
      ['tip', Lightbulb, 'Tip'],
      ['important', MessageSquareWarning, 'Important'],
      ['warning', TriangleAlert, 'Warning'],
      ['caution', OctagonAlert, 'Caution'],
      [null, MessageSquareOff, 'Remove Alert']
    ]
    const menu = h('div.menu', { role: 'menu' })
    const pop = h('div.popover', { hidden: true }, menu)
    const trigger = h(
      'button.rb.rb-large',
      { type: 'button', title: 'Insert a GitHub alert (Note, Tip, Important, Warning, Caution)', 'aria-haspopup': 'true' },
      icon(MessageSquareWarning, 28),
      h('span', {}, 'Alert')
    )
    const close = () => {
      pop.hidden = true
      document.removeEventListener('mousedown', outside, true)
    }
    const outside = (ev: MouseEvent) => {
      if (!pop.contains(ev.target as Node) && !trigger.contains(ev.target as Node)) close()
    }
    for (const [type, ic, label] of items) {
      if (!type) menu.append(h('hr.menu-sep'))
      const item = h(
        'button.menu-item',
        { type: 'button', role: 'menuitem', 'data-alert': type ?? 'none' },
        icon(ic, 16),
        h('span', {}, label)
      )
      item.addEventListener('mousedown', (ev) => ev.preventDefault())
      item.addEventListener('click', () => {
        close()
        const e = this.actions.editor()
        if (!e) return
        if (type) e.chain().focus().setAlert(type).run()
        else e.chain().focus().unsetAlert().run()
        this.refresh()
      })
      menu.append(item)
    }
    trigger.addEventListener('mousedown', (ev) => ev.preventDefault())
    trigger.addEventListener('click', () => {
      if (!pop.hidden) return close()
      const e = this.actions.editor()
      const current = e?.isActive('alert') ? e.getAttributes('alert').type : null
      for (const el of menu.querySelectorAll<HTMLElement>('.menu-item')) {
        el.classList.toggle('active', el.dataset.alert === current)
        if (el.dataset.alert === 'none') (el as HTMLButtonElement).disabled = !current
      }
      const rect = trigger.getBoundingClientRect()
      Object.assign(pop.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.bottom + 4}px` })
      pop.hidden = false
      document.addEventListener('mousedown', outside, true)
    })
    document.body.append(pop)
    return trigger
  }

  private buildTablePicker(): HTMLElement {
    const COLS = 10
    const ROWS = 8
    const label = h('div.table-picker-label', {}, 'Insert Table')
    const grid = h('div.table-picker')
    const cells: HTMLDivElement[] = []
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const cell = h('div.cell', { 'data-r': r, 'data-c': c })
        cells.push(cell)
        grid.append(cell)
      }
    }
    const pop = h('div.popover', { hidden: true }, label, grid)
    const trigger = h('button.rb.rb-large', { type: 'button', title: 'Insert a table', 'aria-haspopup': 'true' }, icon(Table, 28), h('span', {}, 'Table'))
    const close = () => {
      pop.hidden = true
      document.removeEventListener('mousedown', outside, true)
    }
    const outside = (ev: MouseEvent) => {
      if (!pop.contains(ev.target as Node) && ev.target !== trigger) close()
    }
    trigger.addEventListener('mousedown', (ev) => ev.preventDefault())
    trigger.addEventListener('click', () => {
      if (!pop.hidden) return close()
      const rect = trigger.getBoundingClientRect()
      pop.style.left = `${rect.left}px`
      pop.style.top = `${rect.bottom + 4}px`
      pop.style.position = 'fixed'
      pop.hidden = false
      document.addEventListener('mousedown', outside, true)
    })
    grid.addEventListener('mouseover', (ev) => {
      const t = ev.target as HTMLElement
      if (!t.classList.contains('cell')) return
      const r = Number(t.dataset.r)
      const c = Number(t.dataset.c)
      for (const cell of cells) cell.classList.toggle('hl', Number(cell.dataset.r) <= r && Number(cell.dataset.c) <= c)
      label.textContent = `${c + 1} x ${r + 1} Table`
    })
    grid.addEventListener('mousedown', (ev) => ev.preventDefault())
    grid.addEventListener('click', (ev) => {
      const t = ev.target as HTMLElement
      if (!t.classList.contains('cell')) return
      close()
      const e = this.actions.editor()
      // Insert at the caret like Word; never replace selected text.
      e?.chain()
        .focus()
        .setTextSelection(e.state.selection.to)
        .insertTable({ rows: Number(t.dataset.r) + 1, cols: Number(t.dataset.c) + 1, withHeaderRow: true })
        .run()
    })
    document.body.append(pop)
    return trigger
  }

  select(id: string): void {
    this.current = id
    for (const [key, { tab, panel }] of this.tabs) {
      tab.classList.toggle('active', key === id)
      tab.setAttribute('aria-selected', String(key === id))
      panel.classList.toggle('active', key === id)
    }
  }

  /** Update toggle/enabled states. Cheap enough to call on every selection change. */
  refresh(): void {
    const e = this.actions.editor()
    for (const { el, spec } of this.buttons) {
      const pressed = spec.pressed ? spec.pressed() : e && spec.active ? spec.active(e) : false
      el.classList.toggle('active', !!pressed)
      el.setAttribute('aria-pressed', String(!!pressed))
      el.disabled = spec.enabled ? !e || !spec.enabled(e) : !e && !spec.pressed
    }
    for (const { el, id } of this.styleItems) el.classList.toggle('active', !!e && styleActive(e, id))
    // Contextual tabs, like Word: shown only while the selection is in a table / on a picture.
    const contextual: [HTMLButtonElement, string, boolean][] = [
      [this.tableTab, 'table', !!e && e.isActive('table')],
      [this.pictureTab, 'picture', !!e && isPicture(e)]
    ]
    for (const [tab, id, show] of contextual) {
      if (tab.hidden !== show) continue
      tab.hidden = !show
      if (!show && this.current === id) this.select('home')
    }
    this.autosave.checked = this.actions.isAutosave()
  }
}
