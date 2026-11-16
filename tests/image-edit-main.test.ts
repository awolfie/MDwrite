// @vitest-environment node
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { imageEditInfo, saveEditedImage } from '../src/main/image-edit'
import type { ImageRecipe } from '../src/shared/ipc'

let tmp: string

const recipe = (over: Partial<ImageRecipe> = {}): ImageRecipe => ({
  version: 1,
  original: 'ignored.png',
  rotate: 90,
  crop: { x: 1, y: 2, width: 30, height: 40 },
  width: 15,
  height: 20,
  steps: ['Rotate right', 'Crop'],
  ...over
})

const bytes = (...n: number[]): Uint8Array => new Uint8Array(n)

async function setup(): Promise<{ doc: string; original: string; imagesDir: string }> {
  const imagesDir = join(tmp, 'images')
  await fs.mkdir(imagesDir, { recursive: true })
  const original = join(imagesDir, 'photo.png')
  await fs.writeFile(original, bytes(1, 2, 3))
  return { doc: join(tmp, 'doc.md'), original, imagesDir }
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(join(tmpdir(), 'mdwrite-imgedit-'))
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('imageEditInfo', () => {
  it('reports an unedited image as its own original', async () => {
    const { original } = await setup()
    expect(await imageEditInfo(original)).toEqual({ originalPath: original, recipe: null })
  })

  it('returns the original and recipe for an edited image', async () => {
    const { doc, original, imagesDir } = await setup()
    const rel = await saveEditedImage(doc, original, bytes(9), 'png', recipe())
    const info = await imageEditInfo(join(tmp, rel))
    expect(info.originalPath).toBe(original)
    expect(info.recipe).toEqual(recipe({ original: 'photo.png' }))
    expect(info.originalPath.startsWith(imagesDir)).toBe(true)
  })

  it('treats a missing original as unedited', async () => {
    const { doc, original } = await setup()
    const rel = await saveEditedImage(doc, original, bytes(9), 'png', recipe())
    await fs.rm(original)
    const edited = join(tmp, rel)
    expect(await imageEditInfo(edited)).toEqual({ originalPath: edited, recipe: null })
  })

  it('treats a corrupt sidecar as unedited', async () => {
    const { doc, original, imagesDir } = await setup()
    const rel = await saveEditedImage(doc, original, bytes(9), 'png', recipe())
    await fs.writeFile(join(imagesDir, '.mdwrite', 'photo-edit-1.png.json'), '{ not json')
    const edited = join(tmp, rel)
    expect(await imageEditInfo(edited)).toEqual({ originalPath: edited, recipe: null })
  })

  it('treats an invalid recipe as unedited', async () => {
    const { doc, original, imagesDir } = await setup()
    const rel = await saveEditedImage(doc, original, bytes(9), 'png', recipe())
    const edited = join(tmp, rel)
    const sidecar = join(imagesDir, '.mdwrite', 'photo-edit-1.png.json')
    const bad: unknown[] = [
      { ...recipe({ original: 'photo.png' }), version: 2 },
      recipe({ original: 'sub\\photo.png' }),
      recipe({ original: '' }),
      { ...recipe({ original: 'photo.png' }), rotate: 45 },
      recipe({ original: 'photo.png', crop: { x: 0, y: 0, width: 0, height: 5 } }),
      recipe({ original: 'photo.png', crop: { x: -1, y: 0, width: 5, height: 5 } }),
      recipe({ original: 'photo.png', width: 1.5 }),
      recipe({ original: 'photo.png', height: 0 }),
      { ...recipe({ original: 'photo.png' }), steps: [1] }
    ]
    for (const b of bad) {
      await fs.writeFile(sidecar, JSON.stringify(b))
      expect(await imageEditInfo(edited)).toEqual({ originalPath: edited, recipe: null })
    }
  })
})

describe('saveEditedImage', () => {
  it('writes the image and sidecar next to the original and returns a doc-relative path', async () => {
    const { doc, original, imagesDir } = await setup()
    const rel = await saveEditedImage(doc, original, bytes(7, 8), 'png', recipe())
    expect(rel).toBe('images/photo-edit-1.png')
    expect([...(await fs.readFile(join(imagesDir, 'photo-edit-1.png')))]).toEqual([7, 8])
    const raw = await fs.readFile(join(imagesDir, '.mdwrite', 'photo-edit-1.png.json'), 'utf8')
    expect(raw.endsWith('}\n')).toBe(true)
    expect(raw).toBe(JSON.stringify(recipe({ original: 'photo.png' }), null, 2) + '\n')
    expect(JSON.parse(raw).original).toBe('photo.png')
    // the original is untouched
    expect([...(await fs.readFile(original))]).toEqual([1, 2, 3])
  })

  it('uses the next free number on repeated saves', async () => {
    const { doc, original } = await setup()
    await saveEditedImage(doc, original, bytes(1), 'png', recipe())
    expect(await saveEditedImage(doc, original, bytes(2), 'png', recipe())).toBe('images/photo-edit-2.png')
  })

  it('never overwrites an existing edit, even without its sidecar', async () => {
    const { doc, original, imagesDir } = await setup()
    await fs.writeFile(join(imagesDir, 'photo-edit-1.png'), bytes(42))
    expect(await saveEditedImage(doc, original, bytes(1), 'png', recipe())).toBe('images/photo-edit-2.png')
    expect([...(await fs.readFile(join(imagesDir, 'photo-edit-1.png')))]).toEqual([42])
  })

  it('skips a number whose sidecar already exists', async () => {
    const { doc, original, imagesDir } = await setup()
    await fs.mkdir(join(imagesDir, '.mdwrite'), { recursive: true })
    await fs.writeFile(join(imagesDir, '.mdwrite', 'photo-edit-1.png.json'), 'keep')
    expect(await saveEditedImage(doc, original, bytes(1), 'png', recipe())).toBe('images/photo-edit-2.png')
    expect(await fs.readFile(join(imagesDir, '.mdwrite', 'photo-edit-1.png.json'), 'utf8')).toBe('keep')
  })

  it('normalises the extension', async () => {
    const { doc, original } = await setup()
    expect(await saveEditedImage(doc, original, bytes(1), '.JPG', recipe())).toBe('images/photo-edit-1.jpg')
  })

  it('rejects invalid extensions', async () => {
    const { doc, original } = await setup()
    for (const ext of ['', 'png/../x', 'p.ng', 'toolong', '../png', 'a b']) {
      await expect(saveEditedImage(doc, original, bytes(1), ext, recipe())).rejects.toThrow()
    }
  })

  it('returns a bare file name when the original sits next to the document', async () => {
    const original = join(tmp, 'photo.png')
    await fs.writeFile(original, bytes(1))
    expect(await saveEditedImage(join(tmp, 'doc.md'), original, bytes(2), 'png', recipe())).toBe(
      'photo-edit-1.png'
    )
  })
})
