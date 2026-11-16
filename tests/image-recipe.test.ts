import { describe, expect, it } from 'vitest'
import type { ImageRecipe } from '../src/shared/ipc'
import {
  cropRecipe,
  cropRect,
  drawPlan,
  initialRecipe,
  isOriginal,
  resizeRecipe,
  rotateRecipe,
  rotatedSize,
  type Rect,
  type Size
} from '../src/renderer/src/editor/image-recipe'

const natural: Size = { width: 1000, height: 600 }

/** Map a point in the rotated space back to original coordinates. */
function toOriginal(
  p: { x: number; y: number },
  rotate: ImageRecipe['rotate'],
  n: Size
): { x: number; y: number } {
  switch (rotate) {
    case 0:
      return { x: p.x, y: p.y }
    case 90:
      return { x: p.y, y: n.height - p.x }
    case 180:
      return { x: n.width - p.x, y: n.height - p.y }
    case 270:
      return { x: n.width - p.y, y: p.x }
  }
}

/** Region of the picture selected by the recipe, in original coordinates. */
function originalRegion(recipe: ImageRecipe, n: Size): Rect {
  const r = cropRect(recipe, n)
  const a = toOriginal({ x: r.x, y: r.y }, recipe.rotate, n)
  const b = toOriginal({ x: r.x + r.width, y: r.y + r.height }, recipe.rotate, n)
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y)
  }
}

function cropped(): ImageRecipe {
  return cropRecipe(initialRecipe('a.png', natural), natural, {
    x: 0.1,
    y: 0.2,
    width: 0.5,
    height: 0.5
  })
}

describe('initialRecipe / isOriginal', () => {
  it('describes the untouched picture', () => {
    const r = initialRecipe('pics/a.png', natural)
    expect(r).toEqual({
      version: 1,
      original: 'pics/a.png',
      rotate: 0,
      crop: null,
      width: 1000,
      height: 600,
      steps: []
    })
    expect(isOriginal(r, natural)).toBe(true)
    expect(cropRect(r, natural)).toEqual({ x: 0, y: 0, width: 1000, height: 600 })
  })

  it('treats a full-frame crop as original, but not other edits', () => {
    const r = initialRecipe('a.png', natural)
    expect(isOriginal({ ...r, crop: { x: 0, y: 0, width: 1000, height: 600 } }, natural)).toBe(true)
    expect(isOriginal({ ...r, crop: { x: 1, y: 0, width: 999, height: 600 } }, natural)).toBe(false)
    expect(isOriginal({ ...r, rotate: 180 }, natural)).toBe(false)
    expect(isOriginal({ ...r, width: 500, height: 300 }, natural)).toBe(false)
  })
})

describe('rotatedSize', () => {
  it('swaps for quarter turns', () => {
    expect(rotatedSize(natural, 0)).toEqual({ width: 1000, height: 600 })
    expect(rotatedSize(natural, 90)).toEqual({ width: 600, height: 1000 })
    expect(rotatedSize(natural, 180)).toEqual({ width: 1000, height: 600 })
    expect(rotatedSize(natural, 270)).toEqual({ width: 600, height: 1000 })
  })
})

describe('rotateRecipe', () => {
  it('four right turns return to the original geometry and log four steps', () => {
    let r = initialRecipe('a.png', natural)
    for (let i = 0; i < 4; i++) r = rotateRecipe(r, natural, 'right')
    expect(r.rotate).toBe(0)
    expect(r.crop).toBeNull()
    expect(r.width).toBe(1000)
    expect(r.height).toBe(600)
    expect(r.steps).toEqual(['Rotate right', 'Rotate right', 'Rotate right', 'Rotate right'])
    expect(isOriginal(r, natural)).toBe(true)
  })

  it('right then left is the identity geometry', () => {
    const start = cropRecipe(initialRecipe('a.png', natural), natural, {
      x: 0.25,
      y: 0.1,
      width: 0.4,
      height: 0.6
    })
    const r = rotateRecipe(rotateRecipe(start, natural, 'right'), natural, 'left')
    expect(r.rotate).toBe(start.rotate)
    expect(r.crop).toEqual(start.crop)
    expect(r.width).toBe(start.width)
    expect(r.height).toBe(start.height)
    expect(r.steps).toEqual([...start.steps, 'Rotate right', 'Rotate left'])
  })

  it('swaps the output size and tracks the angle', () => {
    const r0 = initialRecipe('a.png', natural)
    const right = rotateRecipe(r0, natural, 'right')
    expect(right.rotate).toBe(90)
    expect([right.width, right.height]).toEqual([600, 1000])
    const left = rotateRecipe(r0, natural, 'left')
    expect(left.rotate).toBe(270)
    expect([left.width, left.height]).toEqual([600, 1000])
    expect(left.steps).toEqual(['Rotate left'])
  })

  it('keeps the same picture region selected through any sequence of turns', () => {
    const start = cropped()
    const expected = originalRegion(start, natural)
    expect(expected).toEqual({ x: 100, y: 120, width: 500, height: 300 })

    const sequences: Array<Array<'left' | 'right'>> = [
      ['right'],
      ['left'],
      ['right', 'right'],
      ['left', 'left'],
      ['right', 'right', 'right'],
      ['left', 'right', 'left'],
      ['right', 'left', 'left', 'right', 'right']
    ]
    for (const seq of sequences) {
      let r = start
      for (const d of seq) {
        r = rotateRecipe(r, natural, d)
        expect(originalRegion(r, natural)).toEqual(expected)
        const rs = rotatedSize(natural, r.rotate)
        const c = cropRect(r, natural)
        expect(c.x).toBeGreaterThanOrEqual(0)
        expect(c.y).toBeGreaterThanOrEqual(0)
        expect(c.x + c.width).toBeLessThanOrEqual(rs.width)
        expect(c.y + c.height).toBeLessThanOrEqual(rs.height)
      }
    }
  })

  it('keeps the region for an off-centre crop in a corner', () => {
    const start = cropRecipe(initialRecipe('a.png', natural), natural, {
      x: 0.7,
      y: 0.6,
      width: 0.3,
      height: 0.4
    })
    const expected = originalRegion(start, natural)
    let r = start
    for (let i = 0; i < 4; i++) {
      r = rotateRecipe(r, natural, 'right')
      expect(originalRegion(r, natural)).toEqual(expected)
    }
  })
})

describe('cropRecipe', () => {
  it('stores the crop in rotated-original pixels and keeps density', () => {
    const r = cropped()
    expect(r.crop).toEqual({ x: 100, y: 120, width: 500, height: 300 })
    expect([r.width, r.height]).toEqual([500, 300])
    expect(r.steps).toEqual(['Crop'])
  })

  it('composes: 50% then 50% is 25% of the original, density kept', () => {
    const base = initialRecipe('a.png', natural)
    const once = cropRecipe(base, natural, { x: 0, y: 0, width: 0.5, height: 0.5 })
    const twice = cropRecipe(once, natural, { x: 0, y: 0, width: 0.5, height: 0.5 })
    expect(twice.crop).toEqual({ x: 0, y: 0, width: 250, height: 150 })
    expect([twice.width, twice.height]).toEqual([250, 150])
    expect(twice.steps).toEqual(['Crop', 'Crop'])

    const second = cropRecipe(once, natural, { x: 0.5, y: 0.5, width: 0.5, height: 0.5 })
    expect(second.crop).toEqual({ x: 250, y: 150, width: 250, height: 150 })
  })

  it('a full-frame selection changes nothing', () => {
    const base = initialRecipe('a.png', natural)
    expect(cropRecipe(base, natural, { x: 0, y: 0, width: 1, height: 1 })).toEqual(base)
    const c = cropped()
    expect(cropRecipe(c, natural, { x: 0, y: 0, width: 1, height: 1 })).toEqual(c)
    // out-of-range selection clamps to the full frame
    expect(cropRecipe(base, natural, { x: -0.5, y: -1, width: 3, height: 5 })).toEqual(base)
  })

  it('ignores degenerate selections', () => {
    const base = initialRecipe('a.png', natural)
    expect(cropRecipe(base, natural, { x: 0.2, y: 0.2, width: 0.0005, height: 0.5 })).toBe(base)
    expect(cropRecipe(base, natural, { x: 0.2, y: 0.2, width: 0.5, height: 0 })).toBe(base)
    expect(cropRecipe(base, natural, { x: 1, y: 0, width: 0.5, height: 1 })).toBe(base)
  })

  it('clamps and rounds inside the bounds', () => {
    const base = initialRecipe('a.png', natural)
    const r = cropRecipe(base, natural, { x: 0.8003, y: -0.2, width: 0.5, height: 0.3337 })
    // x1 clamps to 1; y0 clamps to 0 so the far edge is -0.2 + 0.3337 = 0.1337 (80.2 px -> ceil 81)
    expect(r.crop).toEqual({ x: 800, y: 0, width: 200, height: 81 })
    const c = r.crop!
    expect(Number.isInteger(c.x + c.y + c.width + c.height)).toBe(true)
    expect(c.x + c.width).toBeLessThanOrEqual(1000)
    expect(c.y + c.height).toBeLessThanOrEqual(600)
    expect(r.width).toBeGreaterThanOrEqual(1)
    expect(r.height).toBeGreaterThanOrEqual(1)
  })

  it('never yields an empty crop on tiny images', () => {
    const tiny: Size = { width: 3, height: 3 }
    const r = cropRecipe(initialRecipe('t.png', tiny), tiny, {
      x: 0.9,
      y: 0.9,
      width: 0.05,
      height: 0.05
    })
    const c = r.crop!
    expect(c.width).toBeGreaterThanOrEqual(1)
    expect(c.height).toBeGreaterThanOrEqual(1)
    expect(c.x + c.width).toBeLessThanOrEqual(3)
    expect(r.width).toBeGreaterThanOrEqual(1)
  })

  it('stores null when the selection covers the whole rotated image', () => {
    const base = rotateRecipe(initialRecipe('a.png', natural), natural, 'right')
    const r = cropRecipe(base, natural, { x: 0, y: 0, width: 0.9999999, height: 1 })
    expect(r.crop).toBeNull()
  })

  it('crops relative to the current picture after a rotation', () => {
    const rotated = rotateRecipe(initialRecipe('a.png', natural), natural, 'right') // 600 x 1000
    const r = cropRecipe(rotated, natural, { x: 0, y: 0, width: 1, height: 0.5 })
    expect(r.crop).toEqual({ x: 0, y: 0, width: 600, height: 500 })
    // top half of the rotated picture = right half of the original
    expect(originalRegion(r, natural)).toEqual({ x: 0, y: 0, width: 500, height: 600 })
  })
})

describe('resizeRecipe', () => {
  it('keeps the aspect ratio of the crop', () => {
    const c = cropped() // crop 500 x 300
    const r = resizeRecipe(c, natural, 250)
    expect([r.width, r.height]).toEqual([250, 150])
    expect(r.crop).toEqual(c.crop)
    expect(r.steps).toEqual(['Crop', 'Resize to 250 × 150'])
  })

  it('uses the whole rotated image when uncropped', () => {
    const r = resizeRecipe(initialRecipe('a.png', natural), natural, 500)
    expect([r.width, r.height]).toEqual([500, 300])
    expect(r.steps).toEqual(['Resize to 500 × 300'])
  })

  it('is a no-op for the same size and clamps the width', () => {
    const base = initialRecipe('a.png', natural)
    expect(resizeRecipe(base, natural, 1000)).toBe(base)
    expect(resizeRecipe(base, natural, 1000.2)).toBe(base)
    expect(resizeRecipe(base, natural, 0).width).toBe(1)
    expect(resizeRecipe(base, natural, 0).height).toBe(1)
    expect(resizeRecipe(base, natural, 99999).width).toBe(20000)
  })

  it('resize then crop keeps the density', () => {
    const base = initialRecipe('a.png', natural)
    const small = resizeRecipe(base, natural, 500) // half density
    const r = cropRecipe(small, natural, { x: 0, y: 0, width: 0.5, height: 0.5 })
    expect(r.crop).toEqual({ x: 0, y: 0, width: 500, height: 300 })
    expect([r.width, r.height]).toEqual([250, 150])
  })

  it('resize after rotate follows the rotated aspect', () => {
    const rot = rotateRecipe(initialRecipe('a.png', natural), natural, 'left')
    const r = resizeRecipe(rot, natural, 300) // 600 x 1000 -> 300 x 500
    expect([r.width, r.height]).toEqual([300, 500])
  })
})

describe('drawPlan', () => {
  it('describes how to draw the recipe', () => {
    const r = resizeRecipe(rotateRecipe(cropped(), natural, 'right'), natural, 150)
    const plan = drawPlan(r, natural)
    expect(plan.rotate).toBe(90)
    expect(plan.rotated).toEqual({ width: 600, height: 1000 })
    expect(plan.source).toEqual(cropRect(r, natural))
    expect(plan.output).toEqual({ width: r.width, height: r.height })
    expect(plan.output.width).toBe(150)
  })

  it('uses the full rotated rect when uncropped', () => {
    const plan = drawPlan(initialRecipe('a.png', natural), natural)
    expect(plan).toEqual({
      rotate: 0,
      rotated: { width: 1000, height: 600 },
      source: { x: 0, y: 0, width: 1000, height: 600 },
      output: { width: 1000, height: 600 }
    })
  })
})

describe('immutability', () => {
  it('never mutates the input recipe', () => {
    const base = cropped()
    const snapshot = JSON.parse(JSON.stringify(base))
    rotateRecipe(base, natural, 'right')
    rotateRecipe(base, natural, 'left')
    cropRecipe(base, natural, { x: 0.1, y: 0.1, width: 0.5, height: 0.5 })
    resizeRecipe(base, natural, 123)
    drawPlan(base, natural)
    expect(base).toEqual(snapshot)
  })

  it('copies steps and crop into new objects', () => {
    const base = cropped()
    const rotated = rotateRecipe(base, natural, 'right')
    expect(rotated.steps).not.toBe(base.steps)
    const resized = resizeRecipe(base, natural, 100)
    expect(resized.steps).not.toBe(base.steps)
    expect(cropRect(base, natural)).not.toBe(base.crop)
  })
})
