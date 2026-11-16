// Modal dialogs for Picture Format: crop (drag a frame over the picture) and size.

import { h } from './dom'

export interface FracRect {
  x: number
  y: number
  width: number
  height: number
}

export function modal(title: string, body: HTMLElement[], okLabel: string, onOk: () => void, onCancel: () => void, extra?: HTMLElement) {
  const ok = h('button.primary', { type: 'submit' }, okLabel)
  const form = h(
    'form.modal',
    { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('h2', {}, title),
    ...body,
    h('div.modal-actions', {}, extra ?? '', h('button', { type: 'button', onclick: onCancel }, 'Cancel'), ok)
  )
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    onOk()
  })
  form.addEventListener('keydown', (e) => e.key === 'Escape' && onCancel())
  const backdrop = h('div.modal-backdrop', {}, form)
  document.body.append(backdrop)
  return { backdrop, form, ok }
}

/**
 * Show the picture with a crop frame. Resolves to the kept area as fractions of the
 * picture, or null if cancelled. `pixelSize` is the picture's current size, for the label.
 */
export function cropDialog(url: string, pixelSize: { width: number; height: number }): Promise<FracRect | null> {
  return new Promise((resolve) => {
    let sel: FracRect = { x: 0, y: 0, width: 1, height: 1 }
    const img = h('img.crop-image', { src: url, alt: '', draggable: 'false' })
    const box = h('div.crop-box')
    for (const handle of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
      box.append(h('div.crop-handle', { 'data-h': handle }))
    }
    const stage = h('div.crop-stage', {}, img, box)
    const label = h('div.crop-label')
    const draw = () => {
      box.style.left = `${sel.x * 100}%`
      box.style.top = `${sel.y * 100}%`
      box.style.width = `${sel.width * 100}%`
      box.style.height = `${sel.height * 100}%`
      const w = Math.max(1, Math.round(sel.width * pixelSize.width))
      const hgt = Math.max(1, Math.round(sel.height * pixelSize.height))
      label.textContent = `${w} × ${hgt} pixels`
    }
    draw()

    const MIN = 0.02
    stage.addEventListener('pointerdown', (e) => {
      const target = e.target as HTMLElement
      const handle = target.dataset.h ?? (target === box ? 'move' : null)
      if (!handle) return
      e.preventDefault()
      const rect = stage.getBoundingClientRect()
      const start = { ...sel }
      const sx = e.clientX
      const sy = e.clientY
      stage.setPointerCapture(e.pointerId)
      const move = (ev: PointerEvent) => {
        const dx = (ev.clientX - sx) / rect.width
        const dy = (ev.clientY - sy) / rect.height
        let { x, y, width, height } = start
        if (handle === 'move') {
          x = Math.min(1 - width, Math.max(0, x + dx))
          y = Math.min(1 - height, Math.max(0, y + dy))
        } else {
          let left = x
          let top = y
          let right = x + width
          let bottom = y + height
          if (handle.includes('w')) left = Math.min(right - MIN, Math.max(0, left + dx))
          if (handle.includes('e')) right = Math.max(left + MIN, Math.min(1, right + dx))
          if (handle.includes('n')) top = Math.min(bottom - MIN, Math.max(0, top + dy))
          if (handle.includes('s')) bottom = Math.max(top + MIN, Math.min(1, bottom + dy))
          x = left
          y = top
          width = right - left
          height = bottom - top
        }
        sel = { x, y, width, height }
        draw()
      }
      const up = () => {
        stage.removeEventListener('pointermove', move)
        stage.removeEventListener('pointerup', up)
      }
      stage.addEventListener('pointermove', move)
      stage.addEventListener('pointerup', up)
    })

    const done = (v: FracRect | null) => {
      d.backdrop.remove()
      resolve(v)
    }
    const reset = h('button', { type: 'button', onclick: () => ((sel = { x: 0, y: 0, width: 1, height: 1 }), draw()) }, 'Reset Frame')
    const d = modal(
      'Crop Picture',
      [h('p.crop-help', {}, 'Drag the handles to choose the part of the picture to keep.'), stage, label],
      'Crop',
      () => done(sel),
      () => done(null),
      reset
    )
    d.form.classList.add('modal-wide')
    d.ok.focus()
  })
}

/**
 * Picture Size: the width the picture is shown at, in pixels (proportions kept). Scale is
 * relative to the picture's actual size, as in Word. Resolves to the width, or null.
 */
export function sizeDialog(
  current: { width: number; height: number },
  actual: { width: number; height: number }
): Promise<number | null> {
  return new Promise((resolve) => {
    const ratio = actual.height / actual.width
    const w = h('input', { type: 'number', min: 1, max: 20000, value: current.width })
    const hgt = h('input', { type: 'number', min: 1, max: 20000, value: current.height })
    const pct = h('input', { type: 'number', min: 1, max: 1000, value: Math.round((current.width / actual.width) * 100) })
    const sync = (from: 'w' | 'h' | 'p') => {
      let width = Number(w.value)
      if (from === 'h') width = Math.round(Number(hgt.value) / ratio)
      if (from === 'p') width = Math.round((actual.width * Number(pct.value)) / 100)
      if (!Number.isFinite(width) || width < 1) return
      if (from !== 'w') w.value = String(width)
      if (from !== 'h') hgt.value = String(Math.max(1, Math.round(width * ratio)))
      if (from !== 'p') pct.value = String(Math.round((width / actual.width) * 100))
    }
    w.addEventListener('input', () => sync('w'))
    hgt.addEventListener('input', () => sync('h'))
    pct.addEventListener('input', () => sync('p'))
    const done = (v: number | null) => {
      d.backdrop.remove()
      resolve(v)
    }
    const d = modal(
      'Picture Size',
      [
        h('label.field', {}, h('span', {}, 'Width (pixels)'), w),
        h('label.field', {}, h('span', {}, 'Height (pixels)'), hgt),
        h('label.field', {}, h('span', {}, 'Scale (% of actual size)'), pct),
        h(
          'p.crop-help',
          {},
          `Sets the size the picture is shown at. The picture file isn’t changed, so it stays sharp. Actual size: ${actual.width} × ${actual.height}.`
        )
      ],
      'OK',
      () => {
        const width = Math.round(Number(w.value))
        done(Number.isFinite(width) && width >= 1 ? width : null)
      },
      () => done(null)
    )
    w.focus()
    w.select()
  })
}
