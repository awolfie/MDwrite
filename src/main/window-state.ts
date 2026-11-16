import { app, screen, type BrowserWindow, type Rectangle } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}

const DEFAULT_STATE: WindowState = { width: 1280, height: 860, maximized: false }
const MIN_WIDTH = 800
const MIN_HEIGHT = 500

const stateFile = (): string => join(app.getPath('userData'), 'window-state.json')

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function overlap(a: Rectangle, b: Rectangle): { w: number; h: number } {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return { w, h }
}

export function loadWindowState(): WindowState {
  try {
    const raw = JSON.parse(readFileSync(stateFile(), 'utf8')) as Record<string, unknown>
    const width = isNum(raw.width) ? Math.max(MIN_WIDTH, Math.round(raw.width)) : DEFAULT_STATE.width
    const height = isNum(raw.height)
      ? Math.max(MIN_HEIGHT, Math.round(raw.height))
      : DEFAULT_STATE.height
    const state: WindowState = { width, height, maximized: raw.maximized === true }
    if (isNum(raw.x) && isNum(raw.y)) {
      const rect = { x: Math.round(raw.x), y: Math.round(raw.y), width, height }
      // Only restore the position if a useful part of the window is on a display.
      const visible = screen.getAllDisplays().some((d) => {
        const o = overlap(rect, d.workArea)
        return o.w >= 100 && o.h >= 50
      })
      if (visible) {
        state.x = rect.x
        state.y = rect.y
      }
    }
    return state
  } catch {
    return { ...DEFAULT_STATE }
  }
}

/** Persists bounds and maximized state whenever they change. */
export function trackWindowState(win: BrowserWindow): void {
  let timer: NodeJS.Timeout | undefined
  const save = (): void => {
    if (win.isDestroyed()) return
    try {
      const b = win.getNormalBounds()
      const state: WindowState = {
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        maximized: win.isMaximized()
      }
      writeFileSync(stateFile(), JSON.stringify(state))
    } catch {
      // not worth failing over
    }
  }
  const schedule = (): void => {
    clearTimeout(timer)
    timer = setTimeout(save, 500)
  }
  win.on('resize', schedule)
  win.on('move', schedule)
  win.on('maximize', schedule)
  win.on('unmaximize', schedule)
  win.on('close', () => {
    clearTimeout(timer)
    save()
  })
}
