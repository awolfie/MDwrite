// Notices when an open document is changed or deleted by another program.
//
// Each folder holding an open document is watched (not the file itself: many editors save by
// writing a new file and renaming it over the old one, which a file watcher loses track of).
// Changes are debounced, then the file is read and sent to the renderer, which compares it with
// what it last loaded or saved; MDwrite's own saves therefore look like "no change". Watchers
// can miss changes (network drives, some sync tools), so all open files are also re-read when
// the window gets focus.

import { app, BrowserWindow } from 'electron'
import { watch, type FSWatcher } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { IPC, type DiskChange } from '../shared/ipc'
import { readOpenedFile } from './files'

const caseless = process.platform === 'win32' || process.platform === 'darwin'
// Normalised path for comparisons (slashes, case on Windows and macOS).
const key = (p: string) => (caseless ? resolve(p).toLowerCase() : resolve(p))

const files = new Map<string, string>() // key(path) -> path
const folders = new Map<string, FSWatcher>() // key(folder) -> watcher
const timers = new Map<string, NodeJS.Timeout>()

/** Read the file as it is now: its text (BOM removed), or null if it no longer exists. */
export async function readDisk(path: string): Promise<string | null> {
  try {
    return (await readOpenedFile(path)).content
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

function send(path: string): void {
  clearTimeout(timers.get(key(path)))
  timers.set(
    key(path),
    setTimeout(async () => {
      timers.delete(key(path))
      if (!files.has(key(path))) return
      let content: string | null
      try {
        content = await readDisk(path)
      } catch {
        return // locked or unreadable for a moment: the next event or focus will retry
      }
      const change: DiskChange = { path, content }
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IPC.diskChanged, change)
    }, 300)
  )
}

/** Watch exactly these files (the open documents that have a path). */
export function setWatchedFiles(paths: string[]): void {
  files.clear()
  for (const p of paths) files.set(key(p), p)
  const wanted = new Set(paths.map((p) => key(dirname(p))))
  for (const [folder, watcher] of folders) {
    if (!wanted.has(folder)) {
      watcher.close()
      folders.delete(folder)
    }
  }
  for (const p of paths) {
    const folder = dirname(p)
    if (folders.has(key(folder))) continue
    try {
      const watcher = watch(folder, (_event, name) => {
        if (!name) {
          // Some platforms don't say which file: check every open file in this folder.
          for (const f of files.values()) if (key(dirname(f)) === key(folder)) send(f)
          return
        }
        const changed = files.get(key(join(folder, String(name))))
        if (changed) send(changed)
      })
      watcher.on('error', () => {
        watcher.close()
        folders.delete(key(folder))
      })
      folders.set(key(folder), watcher)
    } catch {
      // Folder can't be watched (removed, no permission): the focus check still covers it.
    }
  }
}

export function registerWatchIpc(ipcMain: Electron.IpcMain): void {
  ipcMain.on(IPC.watchFiles, (_e, paths: unknown) => {
    if (Array.isArray(paths)) setWatchedFiles(paths.filter((p): p is string => typeof p === 'string'))
  })
  ipcMain.handle(IPC.readDisk, (_e, path: string) => readDisk(String(path)))
  app.on('browser-window-focus', () => {
    for (const p of files.values()) send(p)
  })
}
