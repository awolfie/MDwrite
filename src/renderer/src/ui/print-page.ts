// File > Print, like Word's: print settings on the left, a preview of the pages on the right.
//
// Windows' own print dialog can't preview for Electron apps ("This app doesn't support print
// preview"), so MDwrite shows the exact PDF that printing produces, drawn with pdf.js (loaded on
// first use). The printer, copies and page range are then chosen in the system dialog.

import { Printer } from 'lucide'
import type { PrintSettings } from '../../../shared/ipc'
import { h, icon } from './dom'

export interface PrintPageActions {
  settings(): PrintSettings
  saveSettings(settings: PrintSettings): void
  /** The PDF for the active document with these settings. */
  preview(settings: PrintSettings): Promise<Uint8Array>
  print(settings: PrintSettings): void
}

const PAPER: { value: PrintSettings['pageSize']; label: string }[] = [
  { value: 'Letter', label: 'Letter (8.5 × 11 in)' },
  { value: 'A4', label: 'A4 (210 × 297 mm)' },
  { value: 'Legal', label: 'Legal (8.5 × 14 in)' }
]

type PdfJs = typeof import('pdfjs-dist')
let pdfjs: Promise<PdfJs> | null = null

function loadPdfJs(): Promise<PdfJs> {
  pdfjs ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(
    ([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default
      return lib
    }
  )
  return pdfjs
}

/** Builds the Print page; each call renders a fresh preview of the active document. */
export function printPage(actions: PrintPageActions, close: () => void): HTMLElement {
  let settings = actions.settings()
  let generation = 0

  const paper = h(
    'select.print-select',
    { 'aria-label': 'Paper size' },
    ...PAPER.map((p) => h('option', { value: p.value }, p.label))
  )
  paper.value = settings.pageSize
  const orientation = h(
    'select.print-select',
    { 'aria-label': 'Orientation' },
    h('option', { value: 'portrait' }, 'Portrait'),
    h('option', { value: 'landscape' }, 'Landscape')
  )
  orientation.value = settings.landscape ? 'landscape' : 'portrait'

  const status = h('p.print-status', { role: 'status' })
  const pages = h('div.print-pages')
  const preview = h('div.print-preview', { 'aria-label': 'Print preview' }, status, pages)

  const printButton = h(
    'button.print-button',
    {
      type: 'button',
      onclick: () => {
        close()
        actions.print(settings)
      }
    },
    icon(Printer, 32),
    h('span', {}, 'Print')
  )

  const update = async () => {
    const mine = ++generation
    status.textContent = 'Preparing preview…'
    status.hidden = false
    try {
      const [bytes, lib] = await Promise.all([actions.preview(settings), loadPdfJs()])
      if (mine !== generation) return
      const pdf = await lib.getDocument({ data: bytes }).promise
      const width = Math.min(Math.max(pages.clientWidth - 48, 240), 760)
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n)
        if (mine !== generation) return
        const base = page.getViewport({ scale: 1 })
        const scale = width / base.width
        const viewport = page.getViewport({ scale: scale * (window.devicePixelRatio || 1) })
        const canvas = h('canvas.print-sheet', { 'aria-label': `Page ${n}` })
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        canvas.style.width = `${Math.floor(base.width * scale)}px`
        await page.render({ canvas, viewport }).promise
        if (n === 1) pages.replaceChildren()
        pages.append(canvas)
      }
      if (mine !== generation) return
      status.textContent = `${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}`
      void pdf.loadingTask.destroy()
    } catch (err) {
      if (mine !== generation) return
      pages.replaceChildren()
      status.textContent = `The preview couldn’t be shown: ${String((err as Error)?.message ?? err)}`
    }
  }

  const changed = () => {
    settings = { pageSize: paper.value as PrintSettings['pageSize'], landscape: orientation.value === 'landscape' }
    actions.saveSettings(settings)
    void update()
  }
  paper.addEventListener('change', changed)
  orientation.addEventListener('change', changed)

  const el = h(
    'div.print-layout',
    {},
    h(
      'div.print-settings',
      {},
      printButton,
      h('label.print-field', {}, h('span', {}, 'Paper size'), paper),
      h('label.print-field', {}, h('span', {}, 'Orientation'), orientation),
      h(
        'p.print-note',
        {},
        'Choose the printer, copies and pages in the next window. Margins are 1 inch. Export as PDF uses these settings too.'
      )
    ),
    preview
  )
  // Render once the page is in the document, so the preview width is known.
  requestAnimationFrame(() => void update())
  return el
}
