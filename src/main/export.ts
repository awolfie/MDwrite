import { BrowserWindow, ipcMain } from 'electron'
import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IPC, type PrintSettings } from '../shared/ipc'
import { showSaveDialog } from './dialogs'
import { atomicWrite } from './fs-utils'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * Writes the HTML to a temp file so relative image paths resolve. Prefers
 * `baseDir` (images are relative to the document), falling back to the OS temp dir.
 */
async function writeTempHtml(html: string, baseDir: string | null): Promise<string> {
  const name = `.mdwrite-print-${randomBytes(6).toString('hex')}.html`
  const data = '﻿' + html // BOM so Chromium decodes the file as UTF-8
  if (baseDir) {
    try {
      const path = join(baseDir, name)
      await fs.writeFile(path, data, { encoding: 'utf8', flag: 'wx' })
      return path
    } catch {
      // directory missing or read-only: use the temp dir instead
    }
  }
  const path = join(tmpdir(), name)
  await fs.writeFile(path, data, { encoding: 'utf8', flag: 'wx' })
  return path
}

/** Loads `html` into a hidden window; the caller must call `dispose` when done. */
async function renderHidden(
  html: string,
  baseDir: string | null
): Promise<{ win: BrowserWindow; dispose: () => Promise<void> }> {
  const tempPath = await writeTempHtml(html, baseDir)
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false
    }
  })
  const dispose = async (): Promise<void> => {
    if (!win.isDestroyed()) win.destroy()
    await fs.rm(tempPath, { force: true }).catch(() => undefined)
  }
  try {
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    await win.loadFile(tempPath)
    await sleep(300) // let images finish decoding/layout
    return { win, dispose }
  } catch (err) {
    await dispose()
    throw err
  }
}

/** Only the values the Print page offers (the renderer is not trusted to send anything else). */
function checked(settings: PrintSettings | undefined): PrintSettings {
  const pageSize = settings?.pageSize === 'A4' || settings?.pageSize === 'Legal' ? settings.pageSize : 'Letter'
  return { pageSize, landscape: settings?.landscape === true }
}

/**
 * The PDF for `html`. Margins come from the page's own @page rule (as when printing), so the
 * preview, the PDF export and the printout are laid out the same.
 */
async function renderPdf(html: string, baseDir: string | null, settings: PrintSettings): Promise<Buffer> {
  const { win, dispose } = await renderHidden(html, baseDir)
  try {
    return await win.webContents.printToPDF({
      pageSize: settings.pageSize,
      landscape: settings.landscape,
      printBackground: true,
      preferCSSPageSize: true
    })
  } finally {
    await dispose()
  }
}

async function exportHtml(defaultName: string, html: string): Promise<string | null> {
  const path = await showSaveDialog(defaultName, [{ name: 'HTML', extensions: ['html', 'htm'] }], 'html')
  if (!path) return null
  await atomicWrite(path, Buffer.from(html, 'utf8'))
  return path
}

async function exportPdf(
  defaultName: string,
  html: string,
  baseDir: string | null,
  settings: PrintSettings
): Promise<string | null> {
  const path = await showSaveDialog(defaultName, [{ name: 'PDF', extensions: ['pdf'] }], 'pdf')
  if (!path) return null
  await atomicWrite(path, await renderPdf(html, baseDir, settings))
  return path
}

async function print(html: string, baseDir: string | null, settings: PrintSettings): Promise<void> {
  const { win, dispose } = await renderHidden(html, baseDir)
  try {
    await new Promise<void>((resolve, reject) => {
      // Paper size and orientation from the Print page become the dialog's starting values.
      const options = { silent: false, printBackground: true, pageSize: settings.pageSize, landscape: settings.landscape }
      win.webContents.print(options, (success, reason) => {
        if (success || /cancel/i.test(reason)) resolve()
        else reject(new Error(`Printing failed: ${reason}`))
      })
    })
  } finally {
    await dispose()
  }
}

export function registerExportIpc(): void {
  ipcMain.handle(IPC.exportHtml, (_e, defaultName: string, html: string) =>
    exportHtml(defaultName, html)
  )
  ipcMain.handle(
    IPC.exportPdf,
    (_e, defaultName: string, html: string, baseDir: string | null, settings?: PrintSettings) =>
      exportPdf(defaultName, html, baseDir, checked(settings))
  )
  ipcMain.handle(IPC.print, (_e, html: string, baseDir: string | null, settings?: PrintSettings) =>
    print(html, baseDir, checked(settings))
  )
  ipcMain.handle(IPC.printPreview, async (_e, html: string, baseDir: string | null, settings?: PrintSettings) =>
    new Uint8Array(await renderPdf(html, baseDir, checked(settings)))
  )
}
