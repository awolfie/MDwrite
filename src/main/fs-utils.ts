import { randomBytes } from 'node:crypto'
import { promises as fs, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import type { RepoInfo } from '../shared/ipc'

/**
 * Writes `data` to `target` via a temp file in the same directory followed by a
 * rename, so a crash never leaves a half-written file. If the rename fails
 * (e.g. the target is locked on Windows) it falls back to a direct write.
 */
export async function atomicWrite(target: string, data: string | Uint8Array): Promise<void> {
  const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`
  try {
    await fs.writeFile(tmp, data)
    try {
      await fs.rename(tmp, target)
    } catch {
      await fs.writeFile(target, data)
      await fs.rm(tmp, { force: true })
    }
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw err
  }
}

export function isFileSync(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await fs.access(path)
    return true
  } catch {
    return false
  }
}

/** The git repository `file` is in, or null. `.git` is a file in worktrees and submodules. */
export async function repoInfo(file: string): Promise<RepoInfo | null> {
  const folder = dirname(resolve(file))
  for (let dir = folder; ; dir = dirname(dir)) {
    if (await pathExists(join(dir, '.git'))) {
      const up = relative(dir, folder).split(/[\\/]/).filter(Boolean).map(() => '../').join('')
      return fs.readdir(dir).then((entries) => ({ up, entries }), () => null)
    }
    if (dirname(dir) === dir) return null
  }
}
