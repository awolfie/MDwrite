import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { constants as fsConstants, promises as fs } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path'
import {
  IPC,
  type ImageRecipe,
  type MessageOptions,
  type OpenedFile,
  type UnsavedChoice,
  type WriteOptions
} from '../shared/ipc'
import { getMainWindow } from './app-window'
import {
  IMAGE_EXTENSIONS,
  MARKDOWN_FILTERS,
  rememberDirectory,
  showOpenDialog,
  showSaveDialog
} from './dialogs'
import { openExternalSafe } from './external'
import { atomicWrite, repoInfo } from './fs-utils'
import { imageEditInfo, saveEditedImage } from './image-edit'

export async function readOpenedFile(path: string): Promise<OpenedFile> {
  const buf = await fs.readFile(path)
  const bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
  const content = buf.toString('utf8', bom ? 3 : 0)
  return { path, content, bom, eol: content.includes('\r\n') ? '\r\n' : '\n', repo: await repoInfo(path) }
}

async function writeTextFile(path: string, content: string, options?: WriteOptions): Promise<void> {
  let text = content.replace(/\r\n?/g, '\n')
  if (options?.eol === '\r\n') text = text.replace(/\n/g, '\r\n')
  if (options?.bom) text = '﻿' + text
  await atomicWrite(path, Buffer.from(text, 'utf8'))
}

// ---- images ---------------------------------------------------------------

function sanitizeFileName(name: string): string {
  const cleaned = basename(String(name).replace(/\\/g, '/'))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, '-')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
  return cleaned || 'image.png'
}

/** Runs `create(path)` with `name`, `name-1`, `name-2`... until one does not exist yet. */
async function createUnique(
  dir: string,
  fileName: string,
  create: (path: string) => Promise<void>
): Promise<string> {
  await fs.mkdir(dir, { recursive: true })
  const ext = extname(fileName)
  const stem = fileName.slice(0, fileName.length - ext.length)
  for (let i = 0; i < 1000; i++) {
    const name = i === 0 ? fileName : `${stem}-${i}${ext}`
    try {
      await create(join(dir, name))
      return name
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  throw new Error('Could not find a free file name for the image')
}

const toPosix = (p: string): string => p.replace(/\\/g, '/')

async function saveImageBytes(docPath: string, fileName: string, bytes: Uint8Array): Promise<string> {
  const imagesDir = join(dirname(docPath), 'images')
  const data = Buffer.from(bytes)
  const name = await createUnique(imagesDir, sanitizeFileName(fileName), (p) =>
    fs.writeFile(p, data, { flag: 'wx' })
  )
  return `images/${name}`
}

async function importImageFile(docPath: string | null, sourcePath: string): Promise<string> {
  if (!docPath) return toPosix(sourcePath)
  const docDir = dirname(docPath)
  const rel = relative(docDir, sourcePath)
  if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return toPosix(rel)
  const name = await createUnique(join(docDir, 'images'), sanitizeFileName(basename(sourcePath)), (p) =>
    fs.copyFile(sourcePath, p, fsConstants.COPYFILE_EXCL)
  )
  return `images/${name}`
}

// ---- IPC ------------------------------------------------------------------

function messageBox(options: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> {
  const win = getMainWindow()
  return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)
}

export function registerFileIpc(): void {
  ipcMain.handle(IPC.openDialog, async (): Promise<OpenedFile[]> => {
    const paths = await showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: MARKDOWN_FILTERS
    })
    const files: OpenedFile[] = []
    for (const p of paths) {
      try {
        files.push(await readOpenedFile(p))
      } catch (err) {
        dialog.showErrorBox('Could not open file', `${p}\n\n${(err as Error).message}`)
      }
    }
    return files
  })

  ipcMain.handle(IPC.readFile, async (_e, path: string) => {
    const file = await readOpenedFile(path)
    rememberDirectory(path)
    return file
  })

  ipcMain.handle(IPC.repoInfo, (_e, path: string) => repoInfo(String(path)))

  ipcMain.handle(IPC.writeFile, async (_e, path: string, content: string, options?: WriteOptions) => {
    await writeTextFile(path, content, options)
    rememberDirectory(path)
  })

  ipcMain.handle(IPC.saveAsDialog, (_e, defaultName: string) =>
    showSaveDialog(defaultName, MARKDOWN_FILTERS, 'md')
  )

  ipcMain.handle(IPC.saveImageBytes, (_e, docPath: string, fileName: string, bytes: Uint8Array) =>
    saveImageBytes(docPath, fileName, bytes)
  )
  ipcMain.handle(IPC.importImageFile, (_e, docPath: string | null, sourcePath: string) =>
    importImageFile(docPath, sourcePath)
  )
  ipcMain.handle(IPC.pickImage, async (): Promise<string | null> => {
    const paths = await showOpenDialog({
      properties: ['openFile'],
      filters: [
        { name: 'Images', extensions: IMAGE_EXTENSIONS },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    return paths[0] ?? null
  })

  ipcMain.handle(IPC.imageEditInfo, (_e, p: string) => imageEditInfo(p))
  ipcMain.handle(
    IPC.saveEditedImage,
    (_e, docPath: string, originalPath: string, bytes: Uint8Array, ext: string, recipe: ImageRecipe) =>
      saveEditedImage(docPath, originalPath, bytes, ext, recipe)
  )

  ipcMain.handle(IPC.confirmUnsaved, async (_e, docName: string): Promise<UnsavedChoice> => {
    const { response } = await messageBox({
      type: 'warning',
      message: `Do you want to save changes to ${docName}?`,
      detail: "Your changes will be lost if you don't save them.",
      buttons: ['Save', "Don't Save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      noLink: true
    })
    return response === 0 ? 'save' : response === 1 ? 'discard' : 'cancel'
  })

  ipcMain.handle(IPC.showMessage, async (_e, options: MessageOptions): Promise<number> => {
    const { response } = await messageBox({
      type: options.type ?? 'info',
      title: options.title,
      message: options.message,
      detail: options.detail,
      buttons: options.buttons?.length ? options.buttons : ['OK'],
      noLink: true
    })
    return response
  })

  ipcMain.on(IPC.setTitle, (e, title: string) => {
    BrowserWindow.fromWebContents(e.sender)?.setTitle(String(title))
  })
  ipcMain.on(IPC.setEdited, (e, edited: boolean) => {
    BrowserWindow.fromWebContents(e.sender)?.setDocumentEdited(Boolean(edited))
  })
  ipcMain.on(IPC.openExternal, (_e, url: string) => openExternalSafe(url))
  ipcMain.on(IPC.revealInFolder, (_e, path: string) => {
    if (typeof path === 'string' && path) shell.showItemInFolder(path)
  })
  ipcMain.handle(IPC.appVersion, () => app.getVersion())
  ipcMain.on(IPC.clipboardCommand, (e, command: string) => {
    if (command === 'cut') e.sender.cut()
    else if (command === 'copy') e.sender.copy()
    else if (command === 'paste') e.sender.paste()
  })
}
