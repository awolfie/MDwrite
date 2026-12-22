import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IPC, type DiskChange, type MdwriteApi, type MenuCommand, type OpenedFile } from '../shared/ipc'

const api: MdwriteApi = {
  platform: process.platform,

  openDialog: () => ipcRenderer.invoke(IPC.openDialog),
  readFile: (path) => ipcRenderer.invoke(IPC.readFile, path),
  writeFile: (path, content, options) => ipcRenderer.invoke(IPC.writeFile, path, content, options),
  saveAsDialog: (defaultName) => ipcRenderer.invoke(IPC.saveAsDialog, defaultName),

  recentGet: () => ipcRenderer.invoke(IPC.recentGet),
  recentAdd: (path) => ipcRenderer.invoke(IPC.recentAdd, path),
  recentClear: () => ipcRenderer.invoke(IPC.recentClear),

  recoveryWrite: (entry) => ipcRenderer.invoke(IPC.recoveryWrite, entry),
  recoveryRemove: (id) => ipcRenderer.invoke(IPC.recoveryRemove, id),
  recoveryList: () => ipcRenderer.invoke(IPC.recoveryList),

  exportHtml: (defaultName, html) => ipcRenderer.invoke(IPC.exportHtml, defaultName, html),
  exportPdf: (defaultName, html, baseDir, settings) =>
    ipcRenderer.invoke(IPC.exportPdf, defaultName, html, baseDir, settings),
  print: (html, baseDir, settings) => ipcRenderer.invoke(IPC.print, html, baseDir, settings),
  printPreview: (html, baseDir, settings) => ipcRenderer.invoke(IPC.printPreview, html, baseDir, settings),

  saveImageBytes: (docPath, fileName, bytes) =>
    ipcRenderer.invoke(IPC.saveImageBytes, docPath, fileName, bytes),
  importImageFile: (docPath, sourcePath) =>
    ipcRenderer.invoke(IPC.importImageFile, docPath, sourcePath),
  pickImage: () => ipcRenderer.invoke(IPC.pickImage),
  imageEditInfo: (imagePath) => ipcRenderer.invoke(IPC.imageEditInfo, imagePath),
  saveEditedImage: (docPath, originalPath, bytes, extension, recipe) =>
    ipcRenderer.invoke(IPC.saveEditedImage, docPath, originalPath, bytes, extension, recipe),

  confirmUnsaved: (docName) => ipcRenderer.invoke(IPC.confirmUnsaved, docName),
  showMessage: (options) => ipcRenderer.invoke(IPC.showMessage, options),

  setTitle: (title) => ipcRenderer.send(IPC.setTitle, title),
  setEdited: (edited) => ipcRenderer.send(IPC.setEdited, edited),
  closeWindow: () => ipcRenderer.send(IPC.closeWindow),
  openExternal: (url) => ipcRenderer.send(IPC.openExternal, url),
  revealInFolder: (path) => ipcRenderer.send(IPC.revealInFolder, path),
  clipboardCommand: (command) => ipcRenderer.send(IPC.clipboardCommand, command),
  appVersion: () => ipcRenderer.invoke(IPC.appVersion),
  watchFiles: (paths) => ipcRenderer.send(IPC.watchFiles, paths),
  readDisk: (path) => ipcRenderer.invoke(IPC.readDisk, path),
  repoInfo: (path) => ipcRenderer.invoke(IPC.repoInfo, path),
  getInitialFiles: () => ipcRenderer.invoke(IPC.getInitialFiles),
  pathForFile: (file) => webUtils.getPathForFile(file),

  onDiskChanged: (callback) => {
    ipcRenderer.on(IPC.diskChanged, (_e, change: DiskChange) => callback(change))
  },
  onMenuCommand: (callback) => {
    ipcRenderer.on(IPC.menuCommand, (_e, command: MenuCommand) => callback(command))
  },
  onOpenFiles: (callback) => {
    ipcRenderer.on(IPC.openFiles, (_e, files: OpenedFile[]) => callback(files))
  },
  onBeforeClose: (callback) => {
    ipcRenderer.on(IPC.beforeClose, () => callback())
  }
}

contextBridge.exposeInMainWorld('mdwrite', api)
