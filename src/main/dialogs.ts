import { app, dialog, type FileFilter, type OpenDialogOptions } from 'electron'
import { basename, dirname, extname, join } from 'node:path'
import { getMainWindow } from './app-window'

export const MARKDOWN_EXTENSIONS = ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'txt']
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']

export const MARKDOWN_FILTERS: FileFilter[] = [
  { name: 'Markdown', extensions: MARKDOWN_EXTENSIONS },
  { name: 'All files', extensions: ['*'] }
]

/** Directory of the last file the user opened or saved (in memory only). */
let lastDir: string | null = null

export function rememberDirectory(filePath: string): void {
  lastDir = dirname(filePath)
}

function defaultDirectory(): string {
  return lastDir ?? app.getPath('documents')
}

/** Shows an Open dialog; resolves to the chosen paths, or [] if cancelled. */
export async function showOpenDialog(options: OpenDialogOptions): Promise<string[]> {
  const win = getMainWindow()
  const opts: OpenDialogOptions = { defaultPath: defaultDirectory(), ...options }
  const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  if (result.canceled || result.filePaths.length === 0) return []
  rememberDirectory(result.filePaths[0])
  return result.filePaths
}

/**
 * Shows a Save dialog and returns the chosen path (guaranteed to have an
 * extension, `defaultExt` is appended otherwise) or null if cancelled.
 */
export async function showSaveDialog(
  defaultName: string,
  filters: FileFilter[],
  defaultExt: string
): Promise<string | null> {
  const win = getMainWindow()
  let name = basename(defaultName || 'Untitled')
  if (extname(name) === '') name += `.${defaultExt}`
  const opts = { defaultPath: join(defaultDirectory(), name), filters }
  const result = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  if (result.canceled || !result.filePath) return null
  let path = result.filePath
  if (extname(path) === '') path += `.${defaultExt}`
  rememberDirectory(path)
  return path
}
