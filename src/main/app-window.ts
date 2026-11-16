import type { BrowserWindow } from 'electron'

let mainWindow: BrowserWindow | null = null

export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

export function setMainWindow(win: BrowserWindow | null): void {
  mainWindow = win
}

/** Sends a message to the renderer of the main window, if it is alive. */
export function sendToRenderer(channel: string, ...args: unknown[]): void {
  const win = getMainWindow()
  if (win && !win.webContents.isDestroyed()) win.webContents.send(channel, ...args)
}
