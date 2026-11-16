import { app, BrowserWindow, ipcMain, Menu, nativeTheme } from 'electron'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { IPC, type OpenedFile } from '../shared/ipc'
import { getMainWindow, sendToRenderer, setMainWindow } from './app-window'
import { attachContextMenu, configureSpellChecker } from './context-menu'
import { registerExportIpc } from './export'
import { registerFileIpc, readOpenedFile } from './files'
import { registerWatchIpc } from './watch'
import { isFileSync } from './fs-utils'
import { openExternalSafe } from './external'
import { buildAppMenu } from './menu'
import { registerAssetHandler, registerAssetScheme } from './protocol'
import { getRecent, getRecentCached, onRecentChange, registerRecentIpc } from './recent'
import { registerRecoveryIpc, snapshotPreviousSession } from './recovery'
import { loadWindowState, trackWindowState } from './window-state'

const here = dirname(fileURLToPath(import.meta.url))

// Must happen before the app is ready.
registerAssetScheme()

/** Set once the renderer has finished its unsaved-document handling. */
let allowClose = false

/**
 * Files to hand to the renderer via getInitialFiles. Files that arrive (open-file,
 * second-instance) before the renderer asked are queued here too, so none are lost.
 */
let pendingFiles: string[] = []
let initialFilesRequested = false

/** Existing files among command-line arguments (argv[0], and the app path in dev, are skipped). */
function filesFromArgv(argv: string[], cwd: string): string[] {
  const skip = process.defaultApp ? 2 : 1
  return argv
    .slice(skip)
    .filter((arg) => arg && !arg.startsWith('-') && arg !== '.')
    .map((arg) => resolve(cwd, arg))
    .filter(isFileSync)
}

async function readFiles(paths: string[]): Promise<OpenedFile[]> {
  const files: OpenedFile[] = []
  for (const path of new Set(paths)) {
    try {
      files.push(await readOpenedFile(path))
    } catch (err) {
      console.error(`Could not read ${path}:`, err)
    }
  }
  return files
}

/** Opens files in the running app, or queues them if the renderer is not ready yet. */
async function openFilesInApp(paths: string[]): Promise<void> {
  if (paths.length === 0) return
  if (!initialFilesRequested || !getMainWindow()) {
    pendingFiles.push(...paths)
    return
  }
  const files = await readFiles(paths)
  if (files.length > 0) sendToRenderer(IPC.openFiles, files)
}

function rendererIndexUrl(): string {
  return pathToFileURL(join(here, '../renderer/index.html')).href
}

function isAppUrl(url: string): boolean {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    try {
      return new URL(url).origin === new URL(devUrl).origin
    } catch {
      return false
    }
  }
  return url.split(/[?#]/)[0] === rendererIndexUrl()
}

function createWindow(): BrowserWindow {
  const state = loadWindowState()
  const iconPath = join(app.getAppPath(), 'build', 'icon.png')

  const win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 800,
    minHeight: 500,
    title: 'MDwrite',
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1f1f1f' : '#f3f3f3',
    autoHideMenuBar: process.platform !== 'darwin',
    ...(!app.isPackaged && existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true
    }
  })
  setMainWindow(win)
  trackWindowState(win)
  attachContextMenu(win)

  win.once('ready-to-show', () => {
    if (state.maximized) win.maximize()
    win.show()
  })

  // The renderer controls the title through setTitle.
  win.on('page-title-updated', (e) => e.preventDefault())

  // Closing goes through the renderer so it can prompt for unsaved documents.
  win.on('close', (e) => {
    if (allowClose) return
    e.preventDefault()
    win.webContents.send(IPC.beforeClose)
  })
  win.webContents.on('render-process-gone', () => {
    allowClose = true // nothing left to ask
  })
  win.on('session-end', () => {
    allowClose = true // do not block OS shutdown
  })
  win.on('closed', () => setMainWindow(null))

  // Never navigate away from the app; send web links to the system browser.
  win.webContents.on('will-navigate', (e, url) => {
    if (isAppUrl(url)) return
    e.preventDefault()
    openExternalSafe(url)
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(here, '../renderer/index.html'))
  return win
}

function rebuildMenu(): void {
  Menu.setApplicationMenu(buildAppMenu(getRecentCached()))
}

function registerCoreIpc(): void {
  ipcMain.on(IPC.closeWindow, () => {
    allowClose = true
    getMainWindow()?.close()
  })
  ipcMain.handle(IPC.getInitialFiles, async () => {
    initialFilesRequested = true
    const paths = pendingFiles
    pendingFiles = []
    return readFiles(paths)
  })
}

function focusWindow(): void {
  const win = getMainWindow()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  pendingFiles = filesFromArgv(process.argv, process.cwd())

  app.on('second-instance', (_event, argv, workingDirectory) => {
    focusWindow()
    void openFilesInApp(filesFromArgv(argv, workingDirectory))
  })

  // macOS: may fire before the app is ready.
  app.on('open-file', (event, path) => {
    event.preventDefault()
    void openFilesInApp([path])
  })

  // Cmd+Q / the Exit menu item: let the renderer handle unsaved documents first.
  app.on('before-quit', (e) => {
    const win = getMainWindow()
    if (win && !allowClose) {
      e.preventDefault()
      win.webContents.send(IPC.beforeClose)
    }
  })

  // Single-window document app: quit on every platform when the window is gone.
  app.on('window-all-closed', () => app.quit())

  void app.whenReady().then(async () => {
    snapshotPreviousSession() // before the window can write new snapshots
    registerAssetHandler()
    registerCoreIpc()
    registerFileIpc()
    registerWatchIpc(ipcMain)
    registerRecentIpc()
    registerRecoveryIpc()
    registerExportIpc()

    onRecentChange(rebuildMenu)
    await getRecent() // fills the cache for the Open Recent submenu
    rebuildMenu()

    const win = createWindow()
    configureSpellChecker(win)
  })
}
