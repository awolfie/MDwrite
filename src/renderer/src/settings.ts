// User preferences, kept in localStorage (per machine, renderer only).

export type ThemeSetting = 'system' | 'light' | 'dark'

export interface Settings {
  theme: ThemeSetting
  pageView: boolean
  zoom: number
  spellcheck: boolean
  autosave: boolean
  /** View > Navigation Pane is open. */
  navPane: boolean
  /** Version that last ran, to say "Updated to …" once after an update. */
  lastVersion: string | null
  /** Paper chosen on File > Print; null = the usual paper where the user lives. */
  printPaper: 'Letter' | 'A4' | 'Legal' | null
  printLandscape: boolean
}

const DEFAULTS: Settings = {
  theme: 'system',
  pageView: true,
  zoom: 1,
  spellcheck: true,
  autosave: false,
  navPane: false,
  lastVersion: null,
  printPaper: null,
  printLandscape: false
}

const KEY = 'mdwrite.settings'

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS }
  } catch {
    return { ...DEFAULTS }
  }
}

/** Settings were saved by an earlier run (so a missing `lastVersion` means an older version). */
export const hadSettings = (() => {
  try {
    return localStorage.getItem(KEY) !== null
  } catch {
    return false
  }
})()

export const settings: Settings = load()

export function saveSettings(patch: Partial<Settings>): void {
  Object.assign(settings, patch)
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    // Storage unavailable: settings just won't persist.
  }
}
