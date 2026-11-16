import { app, ipcMain } from 'electron'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { IPC, type RecoveryEntry } from '../shared/ipc'
import { atomicWrite } from './fs-utils'

const recoveryDir = (): string => join(app.getPath('userData'), 'recovery')
const sanitizeId = (id: unknown): string => String(id ?? '').replace(/[^A-Za-z0-9_-]/g, '')

/** Entries left on disk by previous sessions, captured once at startup. */
let previousSession: RecoveryEntry[] = []

function parseEntry(raw: unknown): RecoveryEntry | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const id = sanitizeId(r.id)
  if (!id || typeof r.markdown !== 'string') return null
  return {
    id,
    path: typeof r.path === 'string' ? r.path : null,
    title: typeof r.title === 'string' ? r.title : 'Untitled',
    markdown: r.markdown,
    savedAt: typeof r.savedAt === 'number' ? r.savedAt : 0
  }
}

/** Must run at startup, before the window exists and can write new snapshots. */
export function snapshotPreviousSession(): void {
  previousSession = []
  try {
    for (const name of readdirSync(recoveryDir())) {
      if (!name.endsWith('.json')) continue
      try {
        const entry = parseEntry(JSON.parse(readFileSync(join(recoveryDir(), name), 'utf8')))
        if (entry) previousSession.push(entry)
      } catch {
        // corrupt file: skip
      }
    }
  } catch {
    // no recovery directory yet
  }
  previousSession.sort((a, b) => a.savedAt - b.savedAt)
}

export function registerRecoveryIpc(): void {
  ipcMain.handle(IPC.recoveryWrite, async (_e, entry: RecoveryEntry) => {
    const id = sanitizeId(entry?.id)
    if (!id) throw new Error('Invalid recovery id')
    mkdirSync(recoveryDir(), { recursive: true })
    await atomicWrite(join(recoveryDir(), `${id}.json`), JSON.stringify({ ...entry, id }))
  })

  ipcMain.handle(IPC.recoveryRemove, async (_e, id: string) => {
    const safe = sanitizeId(id)
    if (!safe) return
    await fs.rm(join(recoveryDir(), `${safe}.json`), { force: true })
  })

  ipcMain.handle(IPC.recoveryList, () => previousSession)
}
