// Renders an edited picture from its original and a recipe, using an OffscreenCanvas.

import type { ImageRecipe } from '../../../shared/ipc'
import { drawPlan } from './image-recipe'

export interface OutputFormat {
  ext: string
  mime: string
}

/**
 * The format an edited copy is saved in, or null when the picture can't be edited
 * without losing something (animation in GIFs, vector data in SVGs).
 */
export function outputFormat(path: string): OutputFormat | null {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''
  if (ext === 'gif' || ext === 'svg') return null
  if (ext === 'jpg' || ext === 'jpeg') return { ext: 'jpg', mime: 'image/jpeg' }
  if (ext === 'webp') return { ext: 'webp', mime: 'image/webp' }
  return { ext: 'png', mime: 'image/png' }
}

/** Decode a picture, applying any EXIF orientation so width/height are as displayed. */
export async function loadBitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Couldn't read the picture (${res.status})`)
  return createImageBitmap(await res.blob(), { imageOrientation: 'from-image' })
}

function canvas(width: number, height: number) {
  const c = new OffscreenCanvas(Math.max(1, width), Math.max(1, height))
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  return { c, ctx }
}

export async function renderRecipe(bitmap: ImageBitmap, recipe: ImageRecipe, format: OutputFormat): Promise<Uint8Array> {
  const plan = drawPlan(recipe, { width: bitmap.width, height: bitmap.height })

  // 1. Rotate the whole original.
  const rot = canvas(plan.rotated.width, plan.rotated.height)
  const W = bitmap.width
  const H = bitmap.height
  if (plan.rotate === 90) rot.ctx.setTransform(0, 1, -1, 0, H, 0)
  else if (plan.rotate === 180) rot.ctx.setTransform(-1, 0, 0, -1, W, H)
  else if (plan.rotate === 270) rot.ctx.setTransform(0, -1, 1, 0, 0, W)
  rot.ctx.drawImage(bitmap, 0, 0)

  // 2. Crop and scale. Big reductions go in halving steps, which looks much better
  //    than one large bilinear step.
  let src: OffscreenCanvas = rot.c
  let { x, y, width: sw, height: sh } = plan.source
  const { width: ow, height: oh } = plan.output
  while (sw / 2 >= ow && sh / 2 >= oh) {
    const half = canvas(Math.ceil(sw / 2), Math.ceil(sh / 2))
    half.ctx.drawImage(src, x, y, sw, sh, 0, 0, half.c.width, half.c.height)
    src = half.c
    x = 0
    y = 0
    sw = half.c.width
    sh = half.c.height
  }
  const out = canvas(ow, oh)
  if (format.mime === 'image/jpeg') {
    // JPEG has no transparency; flatten onto white like Word does.
    out.ctx.fillStyle = '#fff'
    out.ctx.fillRect(0, 0, ow, oh)
  }
  out.ctx.drawImage(src, x, y, sw, sh, 0, 0, ow, oh)
  const blob = await out.c.convertToBlob({ type: format.mime, quality: 0.92 })
  return new Uint8Array(await blob.arrayBuffer())
}
