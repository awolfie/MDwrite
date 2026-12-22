// IPC contract between the main process and the renderer.
// The preload script exposes `MdwriteApi` as `window.mdwrite`.
// Every invoke channel below is handled in src/main with ipcMain.handle.

export const IPC = {
  // renderer -> main (invoke, returns a promise)
  openDialog: 'file:open-dialog',
  readFile: 'file:read',
  writeFile: 'file:write',
  saveAsDialog: 'file:save-as-dialog',
  recentGet: 'recent:get',
  recentAdd: 'recent:add',
  recentClear: 'recent:clear',
  recoveryWrite: 'recovery:write',
  recoveryRemove: 'recovery:remove',
  recoveryList: 'recovery:list',
  exportHtml: 'export:html',
  exportPdf: 'export:pdf',
  print: 'export:print',
  printPreview: 'export:print-preview',
  saveImageBytes: 'image:save-bytes',
  importImageFile: 'image:import-file',
  pickImage: 'image:pick',
  imageEditInfo: 'image:edit-info',
  saveEditedImage: 'image:save-edited',
  confirmUnsaved: 'dialog:confirm-unsaved',
  showMessage: 'dialog:message',
  setTitle: 'window:set-title',
  setEdited: 'window:set-edited',
  closeWindow: 'window:close',
  openExternal: 'shell:open-external',
  revealInFolder: 'shell:reveal',
  clipboardCommand: 'edit:clipboard',
  appVersion: 'app:version',
  watchFiles: 'file:watch',
  readDisk: 'file:read-disk',
  repoInfo: 'file:repo-info',
  getInitialFiles: 'app:initial-files',

  // main -> renderer (webContents.send)
  menuCommand: 'menu:command',
  diskChanged: 'file:disk-changed',
  openFiles: 'app:open-files',
  beforeClose: 'window:before-close'
} as const

/**
 * The git repository a document is in. On GitHub a path starting with `/` in a document is
 * relative to the top of the repository, not to the disk.
 */
export interface RepoInfo {
  /** From the document's folder up to the repository's: `''`, `'../'`, `'../../'`... */
  up: string
  /** Names of the files and folders at the top of the repository. */
  entries: string[]
}

export interface OpenedFile {
  path: string
  /** File content decoded as UTF-8, with any BOM removed. */
  content: string
  /** True when the file on disk started with a UTF-8 BOM. */
  bom: boolean
  /** Line ending style detected in the file. */
  eol: '\n' | '\r\n'
  /** The git repository the file is in, or null. */
  repo: RepoInfo | null
}

export interface WriteOptions {
  bom?: boolean
  eol?: '\n' | '\r\n'
}

export interface RecoveryEntry {
  /** Stable id of the editor tab that produced this entry. */
  id: string
  /** Path of the file on disk, or null for an untitled document. */
  path: string | null
  title: string
  markdown: string
  /** ms since epoch when the snapshot was taken. */
  savedAt: number
}

export type UnsavedChoice = 'save' | 'discard' | 'cancel'

/**
 * How an edited picture was made from its original, in a fixed order:
 * rotate clockwise, then crop (in the rotated image), then resample to width x height.
 * Re-editing always starts again from the original, so quality never degrades.
 */
export interface ImageRecipe {
  version: 1
  /** File name of the original, relative to the edited picture's folder (forward slashes). */
  original: string
  rotate: 0 | 90 | 180 | 270
  /** Crop rectangle in pixels of the rotated original; null = the whole image. */
  crop: { x: number; y: number; width: number; height: number } | null
  /** Final size in pixels after cropping and resampling. */
  width: number
  height: number
  /** Human-readable log of the edits, oldest first, e.g. "Rotate right", "Crop", "Resize to 800 × 600". */
  steps: string[]
}

export interface ImageEditInfo {
  /** Absolute path of the untouched original (the input path itself for unedited pictures). */
  originalPath: string
  /** Recipe that produced the input picture, or null if it is an original. */
  recipe: ImageRecipe | null
}

export interface MessageOptions {
  type?: 'info' | 'warning' | 'error' | 'question'
  title?: string
  message: string
  detail?: string
  buttons?: string[]
}

/**
 * Commands sent from the native application menu to the renderer.
 * The renderer owns all editing and file logic; the menu only forwards.
 */
export type MenuCommand =
  | 'new'
  | 'open'
  | 'save'
  | 'saveAs'
  | 'close'
  | 'print'
  | 'exportPdf'
  | 'exportHtml'
  | 'undo'
  | 'redo'
  | 'find'
  | 'replace'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'toggleTheme'
  | 'togglePageView'
  | 'about'
  | 'reload'
  | `openRecent:${string}`

/** Page setup chosen on the Print page; used for printing, the preview and PDF export. */
export interface PrintSettings {
  pageSize: 'Letter' | 'A4' | 'Legal'
  landscape: boolean
}

/** A watched file as it is now on disk; content is null when it was deleted or moved. */
export interface DiskChange {
  path: string
  content: string | null
}

export interface MdwriteApi {
  platform: NodeJS.Platform

  /** Shows the Open dialog. Resolves to the files read, or [] if cancelled. */
  openDialog(): Promise<OpenedFile[]>
  readFile(path: string): Promise<OpenedFile>
  /** Writes text atomically (temp file + rename). Normalises line endings to `eol`. */
  writeFile(path: string, content: string, options?: WriteOptions): Promise<void>
  /** Shows the Save As dialog. Resolves to the chosen path, or null if cancelled. */
  saveAsDialog(defaultName: string): Promise<string | null>

  recentGet(): Promise<string[]>
  recentAdd(path: string): Promise<string[]>
  recentClear(): Promise<void>

  recoveryWrite(entry: RecoveryEntry): Promise<void>
  recoveryRemove(id: string): Promise<void>
  /** Entries left behind by a previous session that did not shut down cleanly. */
  recoveryList(): Promise<RecoveryEntry[]>

  /** Save-dialog + write a standalone HTML document. Resolves to path or null. */
  exportHtml(defaultName: string, html: string): Promise<string | null>
  /**
   * Save-dialog + render `html` in a hidden window and print it to PDF.
   * `baseDir` is the directory relative image paths resolve against (may be null).
   */
  exportPdf(defaultName: string, html: string, baseDir: string | null, settings: PrintSettings): Promise<string | null>
  /** Render `html` in a hidden window and open the system print dialog. */
  print(html: string, baseDir: string | null, settings: PrintSettings): Promise<void>
  /** The PDF that printing `html` with `settings` produces, for the print preview. */
  printPreview(html: string, baseDir: string | null, settings: PrintSettings): Promise<Uint8Array>

  /**
   * Store image bytes (e.g. a pasted screenshot) next to the document,
   * in `<docDir>/images/`. Resolves to the Markdown-ready relative path
   * (forward slashes), e.g. `images/pasted-20260101-120000.png`.
   */
  saveImageBytes(docPath: string, fileName: string, bytes: Uint8Array): Promise<string>
  /**
   * Make an image file on disk usable from the document. If `docPath` is set,
   * the image is copied into `<docDir>/images/` (unless already inside docDir)
   * and a relative path is returned; otherwise the absolute path is returned
   * with forward slashes.
   */
  importImageFile(docPath: string | null, sourcePath: string): Promise<string>
  /** Shows an Open dialog filtered to images. Resolves to a path or null. */
  pickImage(): Promise<string | null>
  /**
   * Find the untouched original behind an image file and the recipe that produced it.
   * For an image with no sidecar (or whose original is missing) returns
   * `{ originalPath: imagePath, recipe: null }`.
   */
  imageEditInfo(imagePath: string): Promise<ImageEditInfo>
  /**
   * Write an edited picture next to its original as `<stem>-edit-<n>.<extension>` (n = smallest
   * unused number, never overwriting) and its recipe as `.mdwrite/<edited file name>.json` in
   * the same folder. Resolves to the edited file's path relative to the document's folder,
   * with forward slashes, ready to use as the Markdown image src.
   */
  saveEditedImage(
    docPath: string,
    originalPath: string,
    bytes: Uint8Array,
    extension: string,
    recipe: ImageRecipe
  ): Promise<string>

  /** Word-style "Do you want to save changes to X?" dialog. */
  confirmUnsaved(docName: string): Promise<UnsavedChoice>
  /** Generic message box; resolves to the index of the clicked button. */
  showMessage(options: MessageOptions): Promise<number>

  setTitle(title: string): void
  /** macOS dirty-dot on the close button; no-op elsewhere. */
  setEdited(edited: boolean): void
  /** Called by the renderer once all unsaved documents were handled. */
  closeWindow(): void
  openExternal(url: string): void
  revealInFolder(path: string): void
  /**
   * Cut, copy or paste in the focused page, as the Edit menu does. Ribbon buttons need this:
   * `document.execCommand('paste')` is blocked for web content.
   */
  clipboardCommand(command: 'cut' | 'copy' | 'paste'): void
  /** MDwrite's version, e.g. "0.2.0". */
  appVersion(): Promise<string>
  /** Watch these files (the open documents) for changes by other programs; replaces the list. */
  watchFiles(paths: string[]): void
  /** A file's current text (BOM removed), or null if it doesn't exist. Doesn't affect recent files. */
  readDisk(path: string): Promise<string | null>
  /** The git repository the file at `path` is in, or null. */
  repoInfo(path: string): Promise<RepoInfo | null>
  /** A watched file changed or was deleted on disk (possibly by MDwrite's own save). */
  onDiskChanged(callback: (change: DiskChange) => void): void
  /** Files passed on the command line / via the OS at launch. */
  getInitialFiles(): Promise<OpenedFile[]>
  /** Absolute path of a File from a drag-and-drop or <input type=file>. */
  pathForFile(file: File): string

  onMenuCommand(callback: (command: MenuCommand) => void): void
  /** Files opened while the app is running (second instance, macOS open-file). */
  onOpenFiles(callback: (files: OpenedFile[]) => void): void
  /** The user asked to close the window; renderer must call closeWindow() to proceed. */
  onBeforeClose(callback: () => void): void
}

/** Custom protocol used to display local images inside the editor. */
export const ASSET_PROTOCOL = 'md-asset'

/**
 * Build a URL the renderer can use in <img src> for a local absolute path.
 * Main resolves it back with `assetUrlToPath`.
 */
export function pathToAssetUrl(absPath: string): string {
  return `${ASSET_PROTOCOL}://file/${encodeURIComponent(absPath.replace(/\\/g, '/'))}`
}

export function assetUrlToPath(url: string): string {
  const prefix = `${ASSET_PROTOCOL}://file/`
  if (!url.startsWith(prefix)) throw new Error(`Not an asset URL: ${url}`)
  return decodeURIComponent(url.slice(prefix.length).split(/[?#]/)[0])
}
