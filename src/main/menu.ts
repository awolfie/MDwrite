import { app, Menu, type MenuItemConstructorOptions } from 'electron'
import { IPC, type MenuCommand } from '../shared/ipc'
import { sendToRenderer } from './app-window'
import { openExternalSafe } from './external'
import { clearRecent } from './recent'

const isMac = process.platform === 'darwin'

const send = (command: MenuCommand): void => sendToRenderer(IPC.menuCommand, command)

/**
 * Item that forwards a command to the renderer. The renderer handles the actual
 * keyboard shortcut, so the accelerator is only displayed, not registered.
 */
function command(
  label: string,
  cmd: MenuCommand,
  accelerator?: string
): MenuItemConstructorOptions {
  return { label, accelerator, registerAccelerator: false, click: () => send(cmd) }
}

function recentSubmenu(recent: string[]): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] =
    recent.length > 0
      ? recent.map((path) => ({
          label: path.replace(/&/g, '&&'),
          click: () => send(`openRecent:${path}`)
        }))
      : [{ label: 'No Recent Files', enabled: false }]
  items.push(
    { type: 'separator' },
    { label: 'Clear Recently Opened', enabled: recent.length > 0, click: () => clearRecent() }
  )
  return items
}

export function buildAppMenu(recent: string[]): Menu {
  const template: MenuItemConstructorOptions[] = []

  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { label: `About ${app.name}`, click: () => send('about') },
        { type: 'separator' },
        { role: 'services' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    })
  }

  template.push({
    label: '&File',
    submenu: [
      command('&New', 'new', 'CmdOrCtrl+N'),
      command('&Open…', 'open', 'CmdOrCtrl+O'),
      { label: 'Open &Recent', submenu: recentSubmenu(recent) },
      { type: 'separator' },
      command('&Save', 'save', 'CmdOrCtrl+S'),
      command('Save &As…', 'saveAs', 'CmdOrCtrl+Shift+S'),
      command('Re&load from Disk', 'reload'),
      { type: 'separator' },
      command('Export as &PDF…', 'exportPdf'),
      command('Export as &HTML…', 'exportHtml'),
      { type: 'separator' },
      command('&Print…', 'print', 'CmdOrCtrl+P'),
      { type: 'separator' },
      command('&Close Document', 'close', 'CmdOrCtrl+W'),
      ...(isMac ? [] : [{ role: 'quit', label: 'E&xit' } as MenuItemConstructorOptions])
    ]
  })

  template.push({
    label: '&Edit',
    submenu: [
      command('&Undo', 'undo', 'CmdOrCtrl+Z'),
      command('&Redo', 'redo', isMac ? 'Shift+CmdOrCtrl+Z' : 'CmdOrCtrl+Y'),
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'pasteAndMatchStyle', label: 'Paste as Plain Text' },
      { type: 'separator' },
      { role: 'selectAll' },
      { type: 'separator' },
      command('&Find…', 'find', 'CmdOrCtrl+F'),
      command('R&eplace…', 'replace', isMac ? 'Alt+CmdOrCtrl+F' : 'CmdOrCtrl+H')
    ]
  })

  template.push({
    label: '&View',
    submenu: [
      command('Zoom &In', 'zoomIn', 'CmdOrCtrl+='),
      command('Zoom &Out', 'zoomOut', 'CmdOrCtrl+-'),
      command('&Reset Zoom', 'zoomReset', 'CmdOrCtrl+0'),
      { type: 'separator' },
      command('Toggle &Page View', 'togglePageView'),
      command('Toggle &Dark Mode', 'toggleTheme'),
      { type: 'separator' },
      { role: 'togglefullscreen' },
      ...(app.isPackaged
        ? []
        : ([{ role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
    ]
  })

  template.push({
    label: '&Help',
    submenu: [
      command('&About MDwrite', 'about'),
      {
        label: 'Markdown &Guide',
        click: () => openExternalSafe('https://commonmark.org/help/')
      }
    ]
  })

  return Menu.buildFromTemplate(template)
}
