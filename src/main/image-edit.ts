import { promises as fs } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import type { ImageEditInfo, ImageRecipe } from '../shared/ipc'

// No `electron` import on purpose: this module is unit-tested in plain Node.

const SIDECAR_DIR = '.mdwrite'

const toPosix = (p: string): string => p.replace(/\\/g, '/')

function sidecarPath(imagePath: string): string {
  return join(dirname(imagePath), SIDECAR_DIR, `${basename(imagePath)}.json`)
}

async function exists(path: string): Promise<boolean> {
  try {
    await fs.access(path)
    return true
  } catch {
    return false
  }
}

const isPositiveInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0
const isFiniteNonNeg = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

/** Returns the recipe if `value` is a well-formed version-1 recipe, otherwise null. */
function parseRecipe(value: unknown): ImageRecipe | null {
  if (!value || typeof value !== 'object') return null
  const r = value as Record<string, unknown>
  if (r.version !== 1) return null
  if (typeof r.original !== 'string' || !r.original || r.original.includes('\\')) return null
  if (r.rotate !== 0 && r.rotate !== 90 && r.rotate !== 180 && r.rotate !== 270) return null

  let crop: ImageRecipe['crop'] = null
  if (r.crop !== null) {
    if (!r.crop || typeof r.crop !== 'object') return null
    const c = r.crop as Record<string, unknown>
    if (!isFiniteNonNeg(c.x) || !isFiniteNonNeg(c.y) || !isFiniteNonNeg(c.width) || !isFiniteNonNeg(c.height)) {
      return null
    }
    if (c.width <= 0 || c.height <= 0) return null
    crop = { x: c.x, y: c.y, width: c.width, height: c.height }
  }

  if (!isPositiveInt(r.width) || !isPositiveInt(r.height)) return null
  if (!Array.isArray(r.steps) || !r.steps.every((s) => typeof s === 'string')) return null

  return {
    version: 1,
    original: r.original,
    rotate: r.rotate,
    crop,
    width: r.width,
    height: r.height,
    steps: [...(r.steps as string[])]
  }
}

export async function imageEditInfo(imagePath: string): Promise<ImageEditInfo> {
  const unedited: ImageEditInfo = { originalPath: imagePath, recipe: null }
  try {
    const raw = await fs.readFile(sidecarPath(imagePath), 'utf8')
    const recipe = parseRecipe(JSON.parse(raw.replace(/^﻿/, '')))
    if (!recipe || isAbsolute(recipe.original)) return unedited
    const originalPath = resolve(dirname(imagePath), recipe.original)
    const stat = await fs.stat(originalPath)
    if (!stat.isFile()) return unedited
    return { originalPath, recipe }
  } catch {
    return unedited
  }
}

export async function saveEditedImage(
  docPath: string,
  originalPath: string,
  bytes: Uint8Array,
  extension: string,
  recipe: ImageRecipe
): Promise<string> {
  const ext = String(extension).replace(/^\./, '').toLowerCase()
  if (!/^[a-z0-9]{1,5}$/.test(ext)) throw new Error(`Unsupported image extension: ${extension}`)

  const dir = dirname(originalPath)
  const stem = basename(originalPath, extname(originalPath))
  const metaDir = join(dir, SIDECAR_DIR)
  await fs.mkdir(metaDir, { recursive: true })

  const data = Buffer.from(bytes)
  let editedPath: string | null = null
  for (let n = 1; n <= 10000 && !editedPath; n++) {
    const name = `${stem}-edit-${n}.${ext}`
    const path = join(dir, name)
    if (await exists(join(metaDir, `${name}.json`))) continue
    let handle: Awaited<ReturnType<typeof fs.open>>
    try {
      handle = await fs.open(path, 'wx')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw err
    }
    try {
      await handle.writeFile(data)
    } catch (err) {
      await handle.close().catch(() => undefined)
      await fs.rm(path, { force: true }).catch(() => undefined)
      throw err
    }
    await handle.close()
    editedPath = path
  }
  if (!editedPath) throw new Error('Could not find a free file name for the edited image')

  const stored: ImageRecipe = { ...recipe, original: basename(originalPath) }
  try {
    await fs.writeFile(sidecarPath(editedPath), JSON.stringify(stored, null, 2) + '\n', {
      encoding: 'utf8',
      flag: 'wx'
    })
  } catch (err) {
    await fs.rm(editedPath, { force: true }).catch(() => undefined)
    throw err
  }

  const rel = relative(dirname(docPath), editedPath)
  return toPosix(!rel || isAbsolute(rel) ? editedPath : rel)
}
