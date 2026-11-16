import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'

/** Picks spellchecker languages from the system languages (Windows/Linux only). */
export function configureSpellChecker(win: BrowserWindow): void {
  if (process.platform === 'darwin') return // macOS uses the native checker
  const session = win.webContents.session
  const available = session.availableSpellCheckerLanguages
  const chosen = new Set<string>()
  for (const lang of app.getPreferredSystemLanguages()) {
    const exact = available.find((a) => a.toLowerCase() === lang.toLowerCase())
    const base = lang.split('-')[0].toLowerCase()
    const loose = available.find((a) => a.toLowerCase().split('-')[0] === base)
    const match = exact ?? loose
    if (match) chosen.add(match)
  }
  session.setSpellCheckerLanguages(chosen.size > 0 ? [...chosen] : ['en-US'])
}

/** Right-click menu with spelling suggestions and clipboard commands. */
export function attachContextMenu(win: BrowserWindow): void {
  const wc = win.webContents
  wc.on('context-menu', (_event, params) => {
    const template: MenuItemConstructorOptions[] = []
    if (params.misspelledWord) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
        template.push({ label: suggestion, click: () => wc.replaceMisspelling(suggestion) })
      }
      template.push(
        {
          label: 'Add to Dictionary',
          click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord)
        },
        { type: 'separator' }
      )
    }
    const { editFlags } = params
    template.push(
      { role: 'cut', enabled: editFlags.canCut },
      { role: 'copy', enabled: editFlags.canCopy },
      { role: 'paste', enabled: editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll', enabled: editFlags.canSelectAll }
    )
    Menu.buildFromTemplate(template).popup({ window: win })
  })
}
