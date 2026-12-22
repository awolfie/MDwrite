// End-to-end smoke test: launches the built app (run `npm run build` first), opens a
// Markdown file, edits it with Markdown typing shortcuts and the ribbon, saves, and
// checks the file on disk. Screenshots go to SCREENSHOT_DIR (default: ./smoke-shots).
//
//   node scripts/smoke-electron.mjs            (Windows/macOS, or Linux with a display)
//   xvfb-run -a node scripts/smoke-electron.mjs (headless Linux)

import { _electron as electron } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'

const require = createRequire(import.meta.url)
const root = path.resolve(import.meta.dirname, '..')
const shots = path.resolve(process.env.SCREENSHOT_DIR ?? path.join(root, 'smoke-shots'))
fs.mkdirSync(shots, { recursive: true })

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mdwrite-smoke-'))
const file = path.join(work, 'sample.md')
fs.writeFileSync(
  file,
  '# Sample document\n\nSome **bold** and *italic* text with a [link](https://example.com).\n\n' +
    '- one\n- two\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n> [!NOTE]\n> Existing note.\n\n![Logo](images/pic.png)\n'
)
// A 1024x1024 PNG to edit.
fs.mkdirSync(path.join(work, 'images'))
const picture = path.join(work, 'images', 'pic.png')
fs.copyFileSync(path.join(root, 'build', 'icon.png'), picture)
const originalBytes = fs.readFileSync(picture)
const pngSize = (p) => {
  const b = fs.readFileSync(p)
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
}
const sidecar = (name) => JSON.parse(fs.readFileSync(path.join(work, 'images', '.mdwrite', `${name}.json`), 'utf8'))

const failures = []
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`)
  if (!ok) failures.push(msg)
}

const app = await electron.launch({
  executablePath: require('electron'),
  args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), `--user-data-dir=${path.join(work, 'profile')}`, root, file],
  cwd: root,
  timeout: 60_000
})
const page = await app.firstWindow()
page.on('console', (m) => m.type() === 'error' && console.log('renderer error:', m.text()))
page.on('pageerror', (e) => failures.push(`page error: ${e.message}`))
const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) })
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

try {
  await page.waitForSelector('.ProseMirror h1', { timeout: 30_000 })
  await page.setViewportSize?.({ width: 1280, height: 860 })
  await page.waitForTimeout(500)
  await shot('01-opened')
  check((await page.textContent('.ProseMirror h1')) === 'Sample document', 'file opened from the command line')
  check((await page.locator('.doc-tab').count()) === 1, 'one document tab')

  // Markdown typing shortcuts at the end of the document.
  await page.click('.ProseMirror')
  await page.keyboard.press(`${mod}+End`)
  await page.keyboard.press('Enter')
  await page.keyboard.type('## Typed heading')
  await page.keyboard.press('Enter')
  await page.keyboard.type('- [ ] a task')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('This is **strong** text and `code`.')
  await page.waitForTimeout(300)
  check((await page.locator('.ProseMirror h2').count()) === 1, '"## " became a heading')
  check((await page.locator('.ProseMirror ul[data-type="taskList"]').count()) === 1, '"- [ ] " became a checklist')
  check((await page.locator('.ProseMirror strong', { hasText: 'strong' }).count()) === 1, '**strong** converted live')
  check(await page.locator('.doc-tab.dirty').isVisible(), 'tab shows unsaved changes')

  // Ribbon: select the last word and make it italic.
  await page.keyboard.press('Shift+Home')
  await page.click('button.rb[aria-label="Italic"]')
  await shot('02-edited')

  await page.keyboard.press(`${mod}+s`)
  await page.waitForTimeout(800)
  const saved = fs.readFileSync(file, 'utf8')
  console.log('--- saved file ---\n' + saved + '------------------')
  check(saved.startsWith('# Sample document\n\nSome **bold** and *italic* text'), 'untouched blocks written verbatim')
  check(saved.includes('## Typed heading'), 'heading saved as Markdown')
  check(/- \[ \] a task/.test(saved), 'task saved as Markdown')
  check(saved.includes('*This is **strong** text and `code`.*'), 'italic from ribbon saved')
  check(!(await page.locator('.doc-tab.dirty').count()), 'tab clean after save')

  // Picture Format: rotate, crop, size dialog, corner drag, undo, reset.
  const imgFile = () =>
    page.evaluate(() => decodeURIComponent(document.querySelector('.md-image img').getAttribute('src')).split('/').pop())
  const waitFor = async (name) => {
    for (let i = 0; i < 50 && (await imgFile()) !== name; i++) await page.waitForTimeout(100)
    return imgFile()
  }
  await page.click('.md-image img')
  const pictureTab = page.locator('.ribbon-tab:has-text("Picture Format")')
  check(await pictureTab.waitFor({ timeout: 3000 }).then(() => true, () => false), 'Picture Format tab appears for a picture')
  await page.click('.ribbon-tab:has-text("Picture Format")')
  await page.click('button.rb-large:has-text("Rotate Right")')
  check((await waitFor('pic-edit-1.png')) === 'pic-edit-1.png', 'rotate writes pic-edit-1.png')
  check(sidecar('pic-edit-1.png').rotate === 90 && sidecar('pic-edit-1.png').original === 'pic.png', 'rotate recipe saved')

  await page.click('button.rb-large:has-text("Crop")')
  // Measure the handles only once the picture in the dialog has loaded and been laid out.
  await page.waitForFunction(() => { const img = document.querySelector('.crop-stage img'); return !!img && img.complete && img.naturalWidth > 0 && img.getBoundingClientRect().width > 50 })
  // ...and the crop frame has been fitted to it (its corner handle sits at the picture's corner).
  await page.waitForFunction(() => {
    const img = document.querySelector('.crop-stage img').getBoundingClientRect()
    const se = document.querySelector('.crop-handle[data-h="se"]').getBoundingClientRect()
    return Math.abs(se.right - img.right) < 16 && Math.abs(se.bottom - img.bottom) < 16
  })
  await page.waitForTimeout(200)
  const se = await page.locator('.crop-handle[data-h="se"]').boundingBox()
  const stage = await page.locator('.crop-stage').boundingBox()
  await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2)
  await page.mouse.down()
  await page.mouse.move(se.x + se.width / 2 - stage.width / 2, se.y + se.height / 2 - stage.height / 4, { steps: 5 })
  await page.mouse.up()
  await shot('08-crop-dialog')
  await page.click('.modal button.primary')
  check((await waitFor('pic-edit-2.png')) === 'pic-edit-2.png', 'crop writes pic-edit-2.png')
  const cropped = pngSize(path.join(work, 'images', 'pic-edit-2.png'))
  check(Math.abs(cropped.width - 512) <= 2 && Math.abs(cropped.height - 768) <= 2, `crop size ${cropped.width}x${cropped.height} ≈ 512x768`)
  check(sidecar('pic-edit-2.png').steps.join(',') === 'Rotate right,Crop', 'recipe logs the steps')

  // Resizing sets the size the picture is shown at; the file isn't resampled.
  const shownWidth = () => page.locator('.md-image img').evaluate((img) => img.offsetWidth)
  const imageFiles = () => fs.readdirSync(path.join(work, 'images')).filter((f) => !f.startsWith('.')).length
  const filesBefore = imageFiles()
  await page.click('button.rb-large:has-text("Size")')
  await page.fill('.modal input >> nth=0', '200')
  await page.click('.modal button.primary')
  await page.waitForTimeout(300)
  check((await shownWidth()) === 200 && (await imgFile()) === 'pic-edit-2.png', 'Size dialog shows the picture 200px wide')

  await page.click('.md-image img')
  const handle = await page.locator('.md-image-handle[data-corner="se"]').boundingBox()
  await page.mouse.move(handle.x + 5, handle.y + 5)
  await page.mouse.down()
  await page.mouse.move(handle.x + 105, handle.y + 5, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  check((await shownWidth()) > 200, 'dragging the corner makes it larger')
  check(imageFiles() === filesBefore, 'resizing writes no new picture files')
  await shot('09-picture')

  await page.keyboard.press(`${mod}+z`)
  await page.waitForTimeout(300)
  check((await shownWidth()) === 200, `Ctrl+Z goes back to the previous size (got ${await shownWidth()}px)`)
  await page.keyboard.press(`${mod}+s`)
  await page.waitForTimeout(800)
  check(
    fs.readFileSync(file, 'utf8').includes('<img src="images/pic-edit-2.png" alt="Logo" width="200">'),
    'a resized picture is saved as <img width>'
  )
  await page.click('.md-image img')
  await page.click('.ribbon-tab:has-text("Picture Format")')
  await page.click('button.rb-large:has-text("Reset Picture")')
  check((await waitFor('pic.png')) === 'pic.png', 'Reset Picture returns to the original')
  await page.keyboard.press(`${mod}+s`)
  await page.waitForTimeout(800)
  check(fs.readFileSync(file, 'utf8').includes('![Logo](images/pic.png)'), 'saved file points at the original, actual size')
  check(Buffer.compare(fs.readFileSync(picture), originalBytes) === 0, 'original picture file untouched')

  // The 1024px original is wider than the page, so it is shown shrunk to fit. Dragging its
  // corner in shows it at the dragged width, keeping the file's full resolution.
  await page.click('.md-image img')
  const fitWidth = await shownWidth()
  const corner = await page.locator('.md-image-handle[data-corner="se"]').boundingBox()
  await page.mouse.move(corner.x + 5, corner.y + 5)
  await page.mouse.down()
  await page.mouse.move(corner.x + 5 - fitWidth / 3, corner.y + 5, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  const shownAfter = await shownWidth()
  check(
    fitWidth < 1024 && Math.abs(shownAfter - (fitWidth * 2) / 3) <= 4 && (await imgFile()) === 'pic.png',
    `shrinking a wide picture keeps the dragged size and the full-resolution file (page ${fitWidth}px, shown ${shownAfter}px)`
  )

  // GitHub alerts: an existing one is shown as an alert, typing "[!WARNING] " makes one,
  // and Insert > Alert changes its type.
  check((await page.locator('.md-alert.md-alert-note').count()) === 1, 'existing [!NOTE] shown as an alert')
  await page.keyboard.press(`${mod}+End`)
  await page.keyboard.press('Enter')
  await page.keyboard.type('[!WARNING] Mind the gap')
  check((await page.locator('.md-alert-warning').count()) === 1, 'typing "[!WARNING] " makes an alert')
  await page.click('.ribbon-tab:has-text("Insert")')
  await page.click('button.rb-large:has-text("Alert")')
  await shot('10-alert-menu')
  await page.click('.menu-item[data-alert="caution"]')
  check((await page.locator('.md-alert-caution').count()) === 1, 'Insert > Alert changes the type')
  await page.keyboard.press(`${mod}+s`)
  await page.waitForTimeout(800)
  const withAlerts = fs.readFileSync(file, 'utf8')
  check(withAlerts.includes('> [!NOTE]\n> Existing note.'), 'existing alert written back verbatim')
  check(/> \[!CAUTION\]\n> \*?Mind the gap/.test(withAlerts), 'new alert saved in GitHub syntax')

  // Find bar.
  await page.keyboard.press(`${mod}+f`)
  await page.keyboard.type('text')
  await page.waitForTimeout(300)
  check((await page.locator('.search-match').count()) >= 2, 'find highlights matches')
  await shot('03-find')
  await page.keyboard.press('Escape')

  // Help > About MDwrite, then its third-party licenses list.
  await app.evaluate(({ Menu }) => {
    const find = (items) => {
      for (const item of items) {
        if (/About/.test(item.label)) return item
        const sub = item.submenu && find(item.submenu.items)
        if (sub) return sub
      }
    }
    find(Menu.getApplicationMenu().items).click()
  })
  const about = page.locator('.about-dialog')
  check(await about.waitFor({ timeout: 3000 }).then(() => true, () => false), 'Help > About opens the About dialog')
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
  check((await about.textContent()).includes(`version ${version}`), 'About shows the version')
  check((await page.textContent('.about-license')).includes('Permission is hereby granted'), 'About shows the MIT license')
  await shot('03a-about')
  await page.click('.about-dialog button:has-text("Third-party licenses")')
  await page.waitForSelector('.license-entry', { timeout: 5000 }).catch(() => {})
  const packages = await page.locator('.license-entry').count()
  check(packages > 50, `third-party licenses listed (${packages} packages)`)
  await page.fill('.license-filter', 'prosemirror-view')
  await page.click('.license-entry summary >> nth=0')
  check(
    (await page.textContent('.license-entry[open] .license-text')).includes('Copyright'),
    'opening a package shows its license text'
  )
  await shot('03b-licenses')
  await page.keyboard.press('Escape')
  check(!(await page.locator('.licenses-dialog').count()), 'Escape closes the licenses dialog')

  // Insert tab: 3x2 table from the picker; then contextual Table tab appears.
  await page.click('.ribbon-tab:has-text("Insert")')
  await page.click('button.rb-large[title="Insert a table"]')
  await page.click('.table-picker .cell[data-r="1"][data-c="2"]')
  check(
    await page.locator('.ribbon-tab.contextual:has-text("Table")').waitFor({ timeout: 3000 }).then(() => true, () => false),
    'Table tab appears inside a table'
  )
  await shot('04-table')

  // Dark mode + web layout.
  await page.click('.ribbon-tab:has-text("View")')
  await page.click('button.rb-large:has-text("Dark Mode")')
  await page.waitForTimeout(300)
  check((await page.getAttribute('html', 'data-theme')) === 'dark', 'dark mode toggles')
  await shot('05-dark')
  await page.click('button.rb-large:has-text("Dark Mode")')

  // New tab via Ctrl+N.
  await page.keyboard.press(`${mod}+n`)
  check((await page.locator('.doc-tab').count()) === 2, 'Ctrl+N opens a new tab')
  await page.click('.ribbon-tab.file-tab')
  await page.waitForTimeout(300)
  await shot('06-backstage')

  // File > Info has an About section whose buttons open the About and licenses dialogs on top.
  await page.click('.backstage-item:has-text("Info")')
  await page.waitForSelector('.backstage-about', { timeout: 3000 }).catch(() => {})
  const infoAbout = (await page.textContent('.backstage-about').catch(() => '')) ?? ''
  check(infoAbout.includes('MDwrite version') && infoAbout.includes('MIT License'), 'File > Info shows the version and license')
  await shot('06b-info')
  await page.click('.backstage-buttons button:has-text("Third-party licenses")')
  check(await page.locator('.licenses-dialog').waitFor({ timeout: 3000 }).then(() => true, () => false), 'Info opens the licenses list')
  await page.keyboard.press('Escape')
  await page.click('.backstage-buttons button:has-text("About MDwrite")')
  check(await page.locator('.about-dialog').waitFor({ timeout: 3000 }).then(() => true, () => false), 'Info opens the About dialog')
  await page.keyboard.press('Escape')
  check(!(await page.locator('.about-dialog').count()) && (await page.locator('.backstage').isVisible()), 'Esc closes the dialog, leaving File > Info open')
  await page.keyboard.press('Escape')
  check(!(await page.locator('.backstage').isVisible()), 'a second Esc closes the File tab')

  // Markdown copied from Visual Studio (syntax-coloured HTML in a <pre> plus the plain text),
  // pasted with the ribbon's Paste button: it must be formatted, not one big code block.
  await page.click('.editor-host.active .ProseMirror')
  await app.evaluate(({ clipboard, ClipboardItem }) =>
    clipboard.write([
      new ClipboardItem({
        'text/plain': '# Pasted Module\r\n\r\nSome **bold** text.\r\n\r\n- one\r\n- two\r\n\r\n```c\r\nint x;\r\n```\r\n',
        'text/html':
          '<pre style="font-family:Cascadia Mono;font-size:13px;color:#dadada;background:#1e1e1e;">' +
          '<span style="color:#569cd6;"># Pasted Module</span>\r\n\r\nSome **bold** text.\r\n\r\n- one\r\n- two\r\n\r\n```c\r\nint x;\r\n```\r\n</pre>'
      })
    ])
  )
  await page.click('.ribbon-tab:has-text("Home")')
  await page.click('button.rb-large:has-text("Paste")')
  await page.waitForTimeout(800)
  const pasted = page.locator('.editor-host.active .ProseMirror')
  check((await pasted.locator('h1', { hasText: 'Pasted Module' }).count()) === 1, 'Markdown from Visual Studio pastes as a heading')
  check(
    (await pasted.locator('strong', { hasText: 'bold' }).count()) === 1 && (await pasted.locator('li').count()) === 2,
    'pasted Markdown keeps bold and the list'
  )
  check((await pasted.locator('pre').count()) === 1, 'only the fenced block becomes a code block')
  await shot('08-paste-from-vs')
  await page.keyboard.press(`${mod}+End`)
  await page.keyboard.press('Enter')

  // Crash recovery: type into the new document, let the snapshot happen, then kill the app.
  await page.click('.editor-host.active .ProseMirror')
  await page.keyboard.type('Text that must survive a crash')
  await page.waitForTimeout(6000)
} catch (err) {
  failures.push(String(err))
  await shot('99-error').catch(() => {})
}
// Simulate a crash. Kill the whole process tree: on Windows, killing only the main process
// leaves helper processes running, and they keep holding the single-instance lock.
const pid = app.process().pid
if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
else app.process().kill('SIGKILL')

// The killed instance's helper processes hold the single-instance lock for a moment,
// during which a new instance quits immediately (by design), so retry.
let app2
let page2
for (let attempt = 0; attempt < 6 && !page2; attempt++) {
  await new Promise((r) => setTimeout(r, 2000))
  try {
    app2 = await electron.launch({
      executablePath: require('electron'),
      args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), `--user-data-dir=${path.join(work, 'profile')}`, root],
      cwd: root,
      timeout: 30_000
    })
    page2 = await app2.firstWindow({ timeout: 15_000 })
  } catch {
    await app2?.close().catch(() => {})
    app2 = undefined
  }
}
try {
  if (!page2) throw new Error('could not relaunch after the crash')
  await page2.waitForSelector('.notice-bar:not([hidden])', { timeout: 15_000 })
  check(/recovered/i.test(await page2.textContent('.notice-bar')), 'recovery notice after a crash')
  await page2.screenshot({ path: path.join(shots, '07-recovery.png') })
  await page2.click('.notice-action:has-text("Open recovered")')
  await page2.waitForTimeout(500)
  check(
    (await page2.locator('.ProseMirror', { hasText: 'Text that must survive a crash' }).count()) === 1,
    'recovered document restored'
  )
} catch (err) {
  failures.push(String(err))
} finally {
  // Skip the unsaved-changes prompts.
  await app2?.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => {})
  await app2?.close().catch(() => {})
}

// GitHub extras in a file of their own: raw HTML rendered like GitHub, sub/sup/kbd.
const extras = path.join(work, 'extras.md')
fs.writeFileSync(path.join(work, 'other.md'), '# Other\n\nIntro.\n\n## Part two\n\nText.\n')
// Makes the folder a git repository, so /images/pic.png means the picture in it, as on GitHub.
fs.mkdirSync(path.join(work, '.git'))
fs.writeFileSync(
  extras,
  '# Extras\n\nFirst paragraph.\n\n<br>\n\n' +
    'Water is H<sub>2</sub>O and E = mc<sup>2</sup>. Press <kbd>Ctrl</kbd>+<kbd>S</kbd>.\n\n' +
    '<details>\n<summary>More info</summary>\n\nHidden **text**.\n\n</details>\n\n' +
    '<p align="center"><img src="images/pic.png" width="64" alt="Logo"></p>\n\n<!-- a comment -->\n\n' +
    'A claim[^1].\n\nEuler: $e^{i\\pi} + 1 = 0$.\n\n' +
    'Links: [site](https://example.com/page), [jump](#extras), [other](other.md#part-two), [pic](images/pic.png).\n\n$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$\n\n' +
    '```mermaid\nflowchart LR\n  A[Write] --> B[Save]\n```\n\n' +
    '![Root](/images/pic.png)\n\n' +
    '[^1]: The source.\n'
)
let app3
try {
  app3 = await electron.launch({
    executablePath: require('electron'),
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), `--user-data-dir=${path.join(work, 'profile3')}`, root, extras],
    cwd: root,
    timeout: 60_000
  })
  const p = await app3.firstWindow()
  p.on('pageerror', (e) => failures.push(`page error: ${e.message}`))
  await p.waitForSelector('.ProseMirror h1', { timeout: 30_000 })
  await p.setViewportSize?.({ width: 1280, height: 860 })
  await p.waitForTimeout(800)
  const doc = p.locator('.ProseMirror')
  check((await doc.locator('.md-html-spacer').count()) === 1, 'a <br> on its own line shows as an empty line')
  check(
    (await doc.locator('sub').count()) === 1 && (await doc.locator('sup:not(.md-fnref)').count()) === 1 && (await doc.locator('kbd').count()) === 2,
    '<sub>, <sup> and <kbd> render as formatting'
  )
  check((await doc.locator('.md-html details summary', { hasText: 'More info' }).count()) === 1, '<details> shows its summary')
  check(
    await doc.locator('.md-html img').evaluate((img) => img.complete && img.naturalWidth > 0 && img.getAttribute('width') === '64'),
    'HTML <img width> loads from the document folder'
  )
  check(
    await doc.locator('.md-image img[alt="Root"]').evaluate((img) => img.complete && img.naturalWidth > 0),
    'a picture path starting with / loads from the top of the git repository'
  )
  check((await doc.locator('.md-raw', { hasText: '<!-- a comment -->' }).count()) === 1, 'an HTML comment stays visible as a chip')
  check(
    (await doc.locator('.md-fnref').count()) === 1 && (await doc.locator('.md-footnote', { hasText: 'The source.' }).count()) === 1,
    'footnote reference and definition shown'
  )
  check((await doc.locator('.md-math .katex').count()) === 1, 'inline math rendered with KaTeX')
  check(
    await doc
      .locator('.md-code-preview[data-kind="mermaid"] svg')
      .waitFor({ timeout: 15_000 })
      .then(
        () => doc.locator('.md-code-preview[data-kind="mermaid"] svg').evaluate((s) => s.getBoundingClientRect().width > 100),
        () => false
      ),
    'Mermaid diagram rendered at full size'
  )
  const mathBlock = doc.locator('.md-code.md-has-preview', { has: p.locator('.md-code-preview[data-kind="math"]') })
  check(
    (await mathBlock.locator('.md-code-preview .katex-display').count()) === 1 && !(await mathBlock.locator('pre').isVisible()),
    '$$ block shows the equation, not its source'
  )
  await p.screenshot({ path: path.join(shots, '11-extras.png') })
  await mathBlock.locator('.md-code-preview').click()
  check(
    (await doc.locator('.md-code.md-editing').count()) === 1 && (await mathBlock.locator('pre').isVisible()),
    'clicking the equation shows its source for editing'
  )
  // Typing `$x^2$` makes an inline equation.
  await doc.locator('p', { hasText: 'First paragraph.' }).click()
  await p.keyboard.press('End')
  await p.keyboard.type(' Area $x^2$ done.')
  check((await doc.locator('.md-math .katex').count()) === 2, 'typing $x^2$ makes an equation')
  await p.screenshot({ path: path.join(shots, '13-math-editing.png') })
  // Edit the paragraph with sub/sup/kbd so it is re-serialized, then save.
  await doc.locator('p', { hasText: 'Water is' }).click()
  await p.keyboard.press('End')
  await p.keyboard.type(' More.')
  // Insert > Footnote adds [^2] here and its definition at the end, with the caret in it.
  await p.click('.ribbon-tab:has-text("Insert")')
  await p.click('button.rb-large:has-text("Footnote")')
  await p.keyboard.type('My note.')
  check((await doc.locator('.md-footnote', { hasText: 'My note.' }).count()) === 1, 'Insert > Footnote adds a note at the end')
  await p.keyboard.press(`${mod}+s`)
  await p.waitForTimeout(800)
  const saved = fs.readFileSync(extras, 'utf8')
  check(saved.includes('\n\n<br>\n\n'), '<br> line kept in the file')
  check(
    saved.includes('Water is H<sub>2</sub>O and E = mc<sup>2</sup>. Press <kbd>Ctrl</kbd>+<kbd>S</kbd>. More.[^2]'),
    'edited paragraph keeps <sub>, <sup> and <kbd>'
  )
  check(saved.includes('[^1]: The source.') && saved.trimEnd().endsWith('[^2]: My note.'), 'footnotes saved in GitHub syntax')
  check(
    saved.includes('First paragraph. Area $x^2$ done.') && saved.includes('$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$'),
    'math saved in GitHub syntax'
  )

  // Ctrl+click follows links (Cmd+click on macOS). Record instead of opening a browser.
  await app3.evaluate(({ shell }) => {
    shell.openExternal = async (url) => void (globalThis.smokeOpened = url)
    shell.showItemInFolder = (p) => void (globalThis.smokeShown = p)
  })
  const link = (text) => doc.locator('a', { hasText: text })
  await link('site').hover()
  check(/Click to follow link/.test((await p.textContent('.link-tip')) ?? ''), 'hovering a link shows "Ctrl+Click to follow link"')
  await link('site').click({ modifiers: [mod] })
  await p.waitForTimeout(300)
  check((await app3.evaluate(() => globalThis.smokeOpened)) === 'https://example.com/page', 'Ctrl+click opens a web link in the browser')
  await doc.locator('p', { hasText: 'Hidden' }).click()
  await link('jump').click({ modifiers: [mod] })
  await p.waitForTimeout(300)
  check(
    await p.evaluate(() => !!getSelection().anchorNode?.parentElement?.closest('h1')),
    'Ctrl+click on #extras moves to that heading'
  )
  await link('pic').click({ modifiers: [mod] })
  await p.waitForTimeout(300)
  check(String(await app3.evaluate(() => globalThis.smokeShown)).endsWith('pic.png'), 'Ctrl+click on a file link shows it in its folder')
  await link('other').click({ modifiers: [mod] })
  await p.waitForSelector('.doc-tab.active:has-text("other.md")', { timeout: 5000 }).catch(() => {})
  check(
    (await p.locator('.doc-tab.active', { hasText: 'other.md' }).count()) === 1 &&
      (await p.evaluate(() => getSelection().anchorNode?.parentElement?.closest('h2')?.textContent)) === 'Part two',
    'Ctrl+click on other.md#part-two opens it at that heading'
  )
  // View > Navigation Pane: headings outline; click to go there; follows edits and the caret.
  await p.click('.ribbon-tab:has-text("View")')
  await p.click('button.rb-large:has-text("Navigation Pane")')
  const navItems = p.locator('.nav-pane .nav-item')
  check((await navItems.allTextContents()).join('|') === 'Other|Part two', 'Navigation pane lists the headings')
  await navItems.filter({ hasText: 'Other' }).click()
  await p.waitForTimeout(300)
  check(
    (await p.textContent('.nav-item.current')) === 'Other' &&
      (await p.evaluate(() => getSelection().anchorNode?.parentElement?.closest('h1')?.textContent)) === 'Other',
    'clicking a heading in the pane goes to it'
  )
  await p.locator('.editor-host.active .ProseMirror p', { hasText: 'Text.' }).click()
  // ProseMirror picks up a click's caret position from the browser's selectionchange event,
  // a few ms later; keys pressed sooner than any person could would go to the old position.
  await p.waitForTimeout(150)
  await p.keyboard.press('End')
  await p.keyboard.press('Enter')
  await p.keyboard.type('## Added later')
  await p.waitForTimeout(500)
  check(
    (await navItems.allTextContents()).join('|') === 'Other|Part two|Added later' && (await p.textContent('.nav-item.current')) === 'Added later',
    'the pane follows new headings and the caret'
  )
  await p.screenshot({ path: path.join(shots, '14-navigation-pane.png') })
  await p.keyboard.press(`${mod}+s`)
  await p.waitForTimeout(500)

  // Changes by another program. other.md is open and saved.
  const otherPath = path.join(work, 'other.md')
  const editorText = () => p.textContent('.editor-host.active .ProseMirror')
  const noticeText = () =>
    p
      .locator('.notice-bar:not([hidden])')
      .waitFor({ timeout: 5000 })
      .then(() => p.textContent('.notice-bar'), () => '')
  const noticeHidden = () => p.locator('.notice-bar:not([hidden])').count().then((n) => n === 0)
  // 1. Unchanged here: offered a reload.
  fs.writeFileSync(otherPath, '# Other\n\nChanged outside.\n')
  check(/was changed by another program\./.test(await noticeText()), 'a change by another program is noticed')
  await p.click('.notice-action:has-text("Reload")')
  await p.waitForTimeout(300)
  check(
    (await editorText()).includes('Changed outside.') && !(await p.locator('.doc-tab.active.dirty').count()),
    'Reload loads the new version'
  )
  // 2. MDwrite's own save isn't reported as a change.
  await doc.locator('p', { hasText: 'Changed outside.' }).click()
  await p.waitForTimeout(150)
  await p.keyboard.press('End')
  await p.keyboard.type(' Saved here.')
  await p.keyboard.press(`${mod}+s`)
  await p.waitForTimeout(1500)
  check(await noticeHidden(), 'saving in MDwrite is not reported as an outside change')
  // 3. Unsaved changes here: compare, then save mine as a copy and load theirs.
  await p.keyboard.type(' Mine.')
  fs.writeFileSync(otherPath, '# Other\n\nTheirs.\n')
  check(/you have unsaved changes here/.test(await noticeText()), 'an outside change with unsaved changes here asks what to do')
  await p.click('.notice-action:has-text("Compare")')
  await p.waitForSelector('.compare-diff')
  check(
    (await p.locator('.compare-disk .compare-text', { hasText: 'Theirs.' }).count()) === 1 &&
      (await p.locator('.compare-mine .compare-text', { hasText: 'Mine.' }).count()) === 1,
    'Compare shows both versions'
  )
  await p.screenshot({ path: path.join(shots, '15-compare.png') })
  const copyPath = path.join(work, 'other (my version).md')
  await app3.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  }, copyPath)
  await p.click('.modal button:has-text("Save mine as a copy")')
  await p.waitForSelector('.doc-tab.active:has-text("my version")', { timeout: 5000 }).catch(() => {})
  check(
    fs.existsSync(copyPath) && fs.readFileSync(copyPath, 'utf8').includes('Saved here. Mine.') && (await p.locator('.doc-tab.active', { hasText: 'my version' }).count()) === 1,
    'Save mine as a copy writes my version and opens it'
  )
  await p.click('.doc-tab:has-text("other.md")')
  await p.waitForTimeout(300)
  check((await editorText()).includes('Theirs.') && !(await editorText()).includes('Mine.'), 'the original tab now has their version')
  // 4. Saving over a change MDwrite hasn't seen yet asks first (Cancel keeps their file).
  await doc.locator('p', { hasText: 'Theirs.' }).click()
  await p.waitForTimeout(150)
  await p.keyboard.press('End')
  await p.keyboard.type(' Edit.')
  await app3.evaluate(({ dialog }) => {
    globalThis.smokeAsked = ''
    dialog.showMessageBox = async (_w, o) => ((globalThis.smokeAsked = (o ?? _w).message), { response: 2 })
  })
  fs.writeFileSync(otherPath, '# Other\n\nRace.\n')
  await p.keyboard.press(`${mod}+s`)
  await p.waitForTimeout(500)
  check(
    /changed by another program since you opened it/.test(await app3.evaluate(() => globalThis.smokeAsked)) &&
      fs.readFileSync(otherPath, 'utf8') === '# Other\n\nRace.\n',
    'Save asks before overwriting an outside change, and Cancel keeps it'
  )
  // 5. Deleted by another program: noticed, text kept and marked unsaved.
  await p.locator('.notice-close').click().catch(() => {})
  fs.unlinkSync(otherPath)
  check(/was deleted or moved/.test(await noticeText()) && (await p.locator('.doc-tab.active.dirty').count()) === 1, 'a deleted file is noticed')
  await p.locator('.notice-close').click().catch(() => {})

  // File > Print (Ctrl+P): a preview of the pages; orientation re-renders it.
  await p.click('.doc-tab:has-text("extras.md")')
  await p.waitForTimeout(200)
  await p.keyboard.press(`${mod}+p`)
  const sheet = p.locator('.print-sheet').first()
  const shape = () => sheet.evaluate((c) => c.height / c.width)
  check(
    await sheet.waitFor({ timeout: 20_000 }).then(async () => (await shape()) > 1.2, () => false),
    'Ctrl+P shows a print preview of portrait pages'
  )
  check(/\d+ pages?/.test((await p.textContent('.print-status')) ?? ''), 'the preview says how many pages')
  await p.screenshot({ path: path.join(shots, '16-print-preview.png') })
  await p.selectOption('.print-select[aria-label="Orientation"]', 'landscape')
  await p.waitForFunction(() => {
    const c = document.querySelector('.print-sheet')
    return !!c && c.height < c.width
  }, null, { timeout: 20_000 }).catch(() => {})
  check((await shape()) < 1, 'Landscape re-renders the preview')
  await p.selectOption('.print-select[aria-label="Orientation"]', 'portrait')
  await p.keyboard.press('Escape')

  // After an update (an older version recorded), the next start says so once.
  check((await p.locator('.notice-bar:not([hidden])').count()) === 0, 'no "updated" notice on a first run')
  await p.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('mdwrite.settings') ?? '{}')
    localStorage.setItem('mdwrite.settings', JSON.stringify({ ...s, lastVersion: '0.0.1' }))
  })
  await p.reload()
  await p.waitForSelector('.ProseMirror', { timeout: 30_000 })
  const updated = await p
    .locator('.notice-bar:not([hidden])')
    .waitFor({ timeout: 5000 })
    .then(() => p.textContent('.notice-bar'), () => '')
  check(/updated to version \d/.test(updated) && /What’s new/.test(updated), `"updated" notice after an update (${updated.trim()})`)
} catch (err) {
  failures.push(String(err))
} finally {
  await app3?.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => {})
  await app3?.close().catch(() => {})
}

console.log(`\nScreenshots: ${shots}`)
if (failures.length) {
  console.log(`\n${failures.length} failure(s):\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log('\nSmoke test passed.')
