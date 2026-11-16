import { app, ipcMain } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { IPC } from '../shared/ipc'
import { atomicWrite, pathExists } from './fs-utils'

const MAX_RECENT = 12

let list: string[] | null = null
let writeQueue: Promise<void> = Promise.resolve()
const listeners = new Set<(list: string[]) => void>()

const recentFile = (): string => join(app.getPath('userData'), 'recent.json')
const keyOf = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p)

function persist(): void {
  const data = JSON.stringify(list ?? [])
  writeQueue = writeQueue
    .then(() => atomicWrite(recentFile(), data))
    .catch(() => undefined)
}

function emit(): void {
  for (const cb of listeners) cb([...(list ?? [])])
}

async function load(): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(recentFile(), 'utf8'))
    if (Array.isArray(parsed)) {
      return parsed.filter((p): p is string => typeof p === 'string').slice(0, MAX_RECENT)
    }
  } catch {
    // missing or corrupt: start empty
  }
  return []
}

/** Returns the recent list, dropping entries whose files no longer exist. */
export async function getRecent(): Promise<string[]> {
  if (list === null) list = await load()
  const exists = await Promise.all(list.map(pathExists))
  const kept = list.filter((_, i) => exists[i])
  if (kept.length !== list.length) {
    list = kept
    persist()
    emit()
  }
  return [...list]
}

/** Last known list without touching the disk (used to build the menu). */
export function getRecentCached(): string[] {
  return [...(list ?? [])]
}

export async function addRecent(path: string): Promise<string[]> {
  if (list === null) list = await load()
  const key = keyOf(path)
  list = [path, ...list.filter((p) => keyOf(p) !== key)].slice(0, MAX_RECENT)
  try {
    app.addRecentDocument(path)
  } catch {
    // unsupported on some platforms
  }
  persist()
  emit()
  return [...list]
}

export function clearRecent(): void {
  list = []
  app.clearRecentDocuments()
  persist()
  emit()
}

/** Called whenever the list changes (used to rebuild the Open Recent menu). */
export function onRecentChange(cb: (list: string[]) => void): void {
  listeners.add(cb)
}

export function registerRecentIpc(): void {
  ipcMain.handle(IPC.recentGet, () => getRecent())
  ipcMain.handle(IPC.recentAdd, (_e, path: string) => addRecent(path))
  ipcMain.handle(IPC.recentClear, () => clearRecent())
}
