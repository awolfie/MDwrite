import type { ImageRecipe } from '../../../shared/ipc'

/**
 * Pure geometry for non-destructive picture editing.
 *
 * A recipe always means: take the original (natural size, already EXIF-oriented), rotate it
 * clockwise by `rotate`, crop `crop` (pixels of the rotated image; null = all of it), then
 * resample to `width` x `height`. Every edit derives a new recipe from the previous one.
 */

export interface Size {
  width: number
  height: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const MAX_SIZE = 20000
const EPS = 1e-9

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function rotatedSize(natural: Size, rotate: ImageRecipe['rotate']): Size {
  return rotate === 90 || rotate === 270
    ? { width: natural.height, height: natural.width }
    : { width: natural.width, height: natural.height }
}

export function initialRecipe(original: string, natural: Size): ImageRecipe {
  return {
    version: 1,
    original,
    rotate: 0,
    crop: null,
    width: natural.width,
    height: natural.height,
    steps: []
  }
}

/** The crop rectangle, or the full rotated rectangle when there is no crop. */
export function cropRect(recipe: ImageRecipe, natural: Size): Rect {
  if (recipe.crop) return { ...recipe.crop }
  const rotated = rotatedSize(natural, recipe.rotate)
  return { x: 0, y: 0, width: rotated.width, height: rotated.height }
}

function isFullRect(rect: Rect, size: Size): boolean {
  return rect.x === 0 && rect.y === 0 && rect.width === size.width && rect.height === size.height
}

export function rotateRecipe(
  recipe: ImageRecipe,
  natural: Size,
  direction: 'left' | 'right'
): ImageRecipe {
  const right = direction === 'right'
  const rotate = ((recipe.rotate + (right ? 90 : 270)) % 360) as ImageRecipe['rotate']
  const before = rotatedSize(natural, recipe.rotate)
  const after = rotatedSize(natural, rotate)

  let crop: Rect | null = null
  if (recipe.crop) {
    const { x, y, width: w, height: h } = recipe.crop
    const turned: Rect = right
      ? { x: before.height - y - h, y: x, width: h, height: w }
      : { x: y, y: before.width - x - w, width: h, height: w }
    crop = isFullRect(turned, after) ? null : turned
  }

  return {
    ...recipe,
    rotate,
    crop,
    width: recipe.height,
    height: recipe.width,
    steps: [...recipe.steps, right ? 'Rotate right' : 'Rotate left']
  }
}

/**
 * `selection` is in fractions (0..1) of the picture as currently shown. The pixel density of
 * the current output is kept.
 */
export function cropRecipe(recipe: ImageRecipe, natural: Size, selection: Rect): ImageRecipe {
  const fx0 = clamp(selection.x, 0, 1)
  const fy0 = clamp(selection.y, 0, 1)
  const fx1 = clamp(selection.x + selection.width, 0, 1)
  const fy1 = clamp(selection.y + selection.height, 0, 1)
  const fw = fx1 - fx0
  const fh = fy1 - fy0
  if (!(fw >= 0.001) || !(fh >= 0.001)) return recipe

  const rotated = rotatedSize(natural, recipe.rotate)
  const current = cropRect(recipe, natural)

  const x0 = clamp(Math.floor(current.x + fx0 * current.width + EPS), 0, rotated.width - 1)
  const y0 = clamp(Math.floor(current.y + fy0 * current.height + EPS), 0, rotated.height - 1)
  const x1 = clamp(Math.ceil(current.x + fx1 * current.width - EPS), x0 + 1, rotated.width)
  const y1 = clamp(Math.ceil(current.y + fy1 * current.height - EPS), y0 + 1, rotated.height)
  const next: Rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }

  const width = Math.max(1, Math.round(fw * recipe.width))
  const height = Math.max(1, Math.round(fh * recipe.height))

  const unchanged =
    next.x === current.x &&
    next.y === current.y &&
    next.width === current.width &&
    next.height === current.height &&
    width === recipe.width &&
    height === recipe.height
  if (unchanged) return recipe

  return {
    ...recipe,
    crop: isFullRect(next, rotated) ? null : next,
    width,
    height,
    steps: [...recipe.steps, 'Crop']
  }
}

/** Set the output width in px; the height follows the crop's aspect ratio. */
export function resizeRecipe(recipe: ImageRecipe, natural: Size, width: number): ImageRecipe {
  const rect = cropRect(recipe, natural)
  const w = clamp(Math.round(width), 1, MAX_SIZE)
  const h = Math.max(1, Math.round((w * rect.height) / rect.width))
  if (w === recipe.width && h === recipe.height) return recipe
  return {
    ...recipe,
    width: w,
    height: h,
    steps: [...recipe.steps, `Resize to ${w} × ${h}`]
  }
}

export function isOriginal(recipe: ImageRecipe, natural: Size): boolean {
  if (recipe.rotate !== 0) return false
  if (recipe.crop && !isFullRect(recipe.crop, natural)) return false
  return recipe.width === natural.width && recipe.height === natural.height
}

/** For drawing: rotate the original by `rotate`, take `source` from it, draw it scaled to `output`. */
export function drawPlan(
  recipe: ImageRecipe,
  natural: Size
): { rotate: ImageRecipe['rotate']; rotated: Size; source: Rect; output: Size } {
  return {
    rotate: recipe.rotate,
    rotated: rotatedSize(natural, recipe.rotate),
    source: cropRect(recipe, natural),
    output: { width: recipe.width, height: recipe.height }
  }
}
