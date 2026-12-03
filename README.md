# MDwrite

A cross-platform WYSIWYG Markdown editor that feels like Microsoft Word.

> [!IMPORTANT]
> **Personal project, shared as is.** I built MDwrite for my own use and I'm sharing it in case it helps someone else. It isn't actively maintained: I may fix things when I have time, but there's no promise of fixes, updates, or replies to issues and pull requests. You're welcome to fork it and make it your own. See [LICENSE](LICENSE) (MIT, no warranty).

## What it is

MDwrite lets you edit formatted text live, the way you would in Word: there is no split preview and no raw syntax to look at. The file on disk is always plain Markdown (CommonMark plus GitHub Flavored Markdown: tables, task lists, strikethrough, autolinks). Parts of a file you don't touch are written back byte-for-byte, so opening and saving a file doesn't reformat it; only the blocks you edit are re-serialized.

## Features

**Editing**

- Word-style ribbon: a File backstage, Home, Insert, a contextual Table tab (appears when the cursor is in a table), View and Review.
- Styles gallery: Normal, Heading 1-6, Quote, Code.
- Bold, italic, strikethrough and inline code. Subscript, superscript and keyboard keys are saved as `<sub>`, `<sup>` and `<kbd>`, which GitHub displays.
- Bullets, numbering and checklists, with indent and outdent.
- Quote, code block and horizontal line.
- Links, with a dialog on Ctrl+K. Ctrl+click a link to follow it, as in Word (Cmd+click on macOS). Web and email links open in your browser or mail app, `#heading` links jump to that heading, and links to other Markdown files open them in a new tab. Links to any other file show it in its folder rather than running it.
- Pictures: insert from a file, drag and drop, or paste screenshots. Images are stored in an `images/` folder next to the document.
- Picture editing (select a picture to get the **Picture Format** tab): crop, rotate left/right 90°, resize (Size dialog or drag a corner handle), Reset Picture, and alt text. Edits are non-destructive: the original file is never changed; each edit saves a new `name-edit-N` file next to it, rendered from the original, plus a small recipe file in a hidden-by-convention `.mdwrite/` folder recording the steps. Ctrl+Z steps back through edits; Reset Picture returns to the original. Resizing only changes the size the picture is shown at: the file keeps its full resolution, so screenshots stay sharp, and the picture is saved as `<img src="…" width="600">`, which GitHub honours. GIF and SVG pictures, and pictures linked from the web, can be resized but not cropped or rotated.
- Tables: a grid picker to insert, insert and delete rows and columns, header row, and GFM column alignment. A cell that starts with `[ ]` or `[x]` shows a checkbox you can click: type `[ ] ` or `[x] ` at the start of a cell, or use Checklist there. It's saved as `[ ]` / `[x]`, which GitHub shows as text. Typing `- `, `1. `, `# `, `> ` or `---` in a cell stays text, since a table cell holds only one line.
- Markdown typing shortcuts: type `# `, `- `, `1. `, `- [ ] `, `> `, ```` ``` ````, `---`, `**bold**`, `*italic*`, `~~strike~~` or `` `code` `` and the formatting is applied as you type.
- Find and replace, with match case and whole words.
- File > Info (and Help > About) shows the version and license, and lists the open-source packages MDwrite is built with and their licenses.

**Documents and files**

- Multiple documents in tabs, and a recent files list.
- AutoSave toggle. It is off by default, like Word for local files.
- Crash recovery: unsaved changes are snapshotted every few seconds and offered back after a crash.
- Changes by other programs: if an open file is changed on disk (by a text editor, git, a sync tool…), a message bar offers to **Reload** it. If you also have unsaved changes, it offers **Compare…** (a line-by-line view of both versions, from which you can save your version as a copy before loading theirs), **Reload theirs** or **Keep mine**. Saving never silently overwrites an outside change: MDwrite asks first, and AutoSave waits. A deleted or moved file stays open and is marked unsaved. Reloading can be undone with Ctrl+Z. **File > Reload from Disk** reloads on demand.
- Raw HTML in existing files is shown the way GitHub shows it (a `<br>` on its own line as an empty line, `<details>`, `<img width="…">`, `<p align="center">` …) and kept exactly as written. HTML GitHub doesn't display, such as comments, shows as a grey chip. YAML front matter is shown as a grey block. Both are read-only.
- [GitHub alerts](https://github.com/orgs/community/discussions/16925) (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`) are shown as coloured callouts like on GitHub. Insert one from **Insert > Alert** (which also changes or removes the type), or type `[!NOTE] ` at the start of a paragraph or quote. Exported HTML and PDF use GitHub's alert markup and colours.
- Footnotes (`[^1]` and `[^1]: text`, as on GitHub). **Insert > Footnote** (Ctrl+Alt+F) adds a numbered reference at the cursor and its note at the end of the document. Double-click a reference to jump to its note. Exported HTML and PDF list the notes at the end, like GitHub.
- Math, in GitHub's syntax: `$…$` inline, `$$ … $$` or a ```` ```math ```` block for display equations, shown with KaTeX. Type `$x^2$` and the equation appears when you type the closing `$`. Dollar amounts like "$5 and $10" stay text. **Insert > Equation** adds a display equation on an empty line, or opens the equation editor (LaTeX with a live preview) elsewhere. Double-click an inline equation to edit it; click a display equation to edit its source. Exported HTML and PDF use MathML.
- Mermaid diagrams (```` ```mermaid ```` blocks, as on GitHub) are drawn as diagrams. Click one to edit its source, and the drawing updates as you type. **Insert > Diagram** adds a starter flowchart. Exported HTML and PDF include the drawn diagrams.
- Export to PDF and HTML, and print. **File > Print** (Ctrl+P) shows a preview of the pages, like Word, with paper size (Letter, A4, Legal) and orientation; the Print button then opens the system print dialog for the printer and copies. Windows' own print dialog can't preview for apps like MDwrite, so the preview is on the Print page. PDF export uses the same paper settings.

**View and review**

- Word and character count in the status bar, and under Review > Word Count.
- Zoom with the status-bar slider or Ctrl+wheel.
- Print Layout and Web Layout.
- Navigation Pane (View > Navigation Pane): an outline of the headings on the left. Click one to go to it, and the heading you are in is highlighted. It updates as you type, and you can drag its right edge to resize it.
- Dark and light theme. It follows the OS until you toggle it.
- Spell check using the OS spell checker. Right-click a word for suggestions.

**Paste**

- Paste from Word, Google Docs or web pages is converted to clean Markdown. A notice lists any formatting that couldn't be kept.
- Pasting plain text that looks like Markdown parses it. That includes Markdown copied from a code editor such as Visual Studio, VS Code or a JetBrains IDE, which also puts syntax-coloured HTML on the clipboard. To paste Markdown source literally, paste it inside a code block.

## Not supported (by design)

Fonts, font sizes, colours, underline, paragraph alignment, margins, page layout, headers and footers, tracked changes and comments. Markdown can't store them, so MDwrite doesn't offer them. Ctrl+U shows a hint instead of underlining.

Other limits:

- `.docx` export is not implemented yet.
- Empty paragraphs aren't saved, because Markdown has no empty paragraphs.

Known normalisations apply only to a block you actually edit. Untouched blocks keep their original text. In edited text, MDwrite adds a backslash only where a character would otherwise become formatting. "2 * 3", `snake_case`, `[[Wiki Links]]`, "$5 and $10" and `C:\path` are saved as typed.

| In an edited block | Written as |
| --- | --- |
| Emphasis | `*italic*` and `**bold**` |
| Headings | ATX (`# Heading`) |
| Code blocks | Fenced |
| Soft line breaks inside a paragraph | Joined |
| Nested same-type emphasis (`*a *b* c*`) | Collapses |

## Keyboard shortcuts

Windows and Linux shown. On macOS use Cmd instead of Ctrl.

| Shortcut | Action |
| --- | --- |
| Ctrl+N / Ctrl+O / Ctrl+S | New / Open / Save |
| Ctrl+Shift+S or F12 | Save As |
| Ctrl+P | Print (File > Print, with preview) |
| Ctrl+W | Close document |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous document |
| Ctrl+Z / Ctrl+Y | Undo / Redo (Ctrl+Shift+Z also redoes) |
| Ctrl+A | Select all |
| Ctrl+F | Find |
| Ctrl+H | Replace (macOS: Cmd+Option+F) |
| Ctrl+B / Ctrl+I | Bold / Italic |
| Ctrl+Shift+X | Strikethrough |
| Ctrl+, / Ctrl+. | Subscript / Superscript |
| Ctrl+Alt+F | Insert footnote (Windows and Linux) |
| Ctrl+E | Inline code |
| Ctrl+K | Link |
| Ctrl+click | Follow a link |
| Ctrl+Alt+1 ... Ctrl+Alt+6 | Heading 1-6 |
| Ctrl+Alt+0 or Ctrl+Shift+N | Normal text |
| Ctrl+Shift+L | Bullets |
| Ctrl+Shift+7 | Numbering |
| Ctrl+Shift+9 | Checklist |
| Ctrl+Shift+B | Quote |
| Ctrl+Alt+C | Code block |
| Tab / Shift+Tab | Indent / outdent list items; move between table cells |
| Ctrl+= / Ctrl+- / Ctrl+0 | Zoom in / zoom out / reset zoom |

## Install

Download an installer from [GitHub Releases](https://github.com/awolfie/MDwrite/releases), or from the artifacts of a CI run. The installers are unsigned. They associate `.md` and `.markdown` files with MDwrite (also `.mdown`, `.mkd` and `.mkdn`).

**Windows.** Use the NSIS installer (per-user, with a choice of install directory) or the zip. On first run SmartScreen may warn about an unknown publisher: click More info, then Run anyway.

**macOS.** Use the dmg (x64 and Apple Silicon). The app is unsigned, so right-click it and choose Open the first time, or clear the quarantine flag:

```sh
xattr -cr /Applications/MDwrite.app
```

**Linux.** Use the AppImage or the `.deb`:

```sh
chmod +x MDwrite-*.AppImage && ./MDwrite-*.AppImage
# or
sudo apt install ./MDwrite-*.deb
```

### Updating

Install the new version over the old one; there's no need to uninstall first.

- **Windows:** run the new installer. It removes the old version, installs into the same folder, and keeps your settings, recent files and pinned icons. With the zip, replace the old folder.
- **macOS:** drag the new MDwrite into Applications and replace the old one.
- **Linux:** install the new `.deb` over the old one, or replace the old `.AppImage` file with the new one. Anything that pointed at the old AppImage file needs to point at the new one.

The first time an updated MDwrite starts, it shows a one-time note with a **What's new** link to the release notes.

## Build and run from source

MDwrite is an Electron app built with TipTap and Vite. You need Node.js 24 LTS and git on every platform.

Commands, the same on all platforms:

| Command | What it does |
| --- | --- |
| `npm ci` | Install dependencies from the lockfile |
| `npm run dev` | Start the app with hot reload |
| `npm test` | Run the unit tests (Vitest) |
| `npm run typecheck` | Type-check the project |
| `npm run build` | Build the app into `out/` |
| `npm run smoke` | End-to-end smoke test: launches the built app, edits a file with typing shortcuts and the ribbon, saves, and checks the result on disk. Run `npm run build` first. |
| `npm run dist:win` / `dist:mac` / `dist:linux` | Build installers into `release/` |

Electron 45 downloads its binary on first launch (or run `npx install-electron` to fetch it up front).

You can generally only build a platform's installers on that platform. macOS builds are unsigned unless you configure code signing.

### Windows

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
git clone https://github.com/awolfie/MDwrite.git
cd MDwrite
npm ci
npm run dev
```

### macOS

```sh
brew install node@24 git     # or install Node.js from nodejs.org
git clone https://github.com/awolfie/MDwrite.git
cd MDwrite
npm ci
npm run dev
```

### Linux

Install Node.js 24 with [NodeSource](https://github.com/nodesource/distributions) or [nvm](https://github.com/nvm-sh/nvm), plus git. No extra packaging dependencies are needed to build the AppImage or `.deb` on Ubuntu.

```sh
git clone https://github.com/awolfie/MDwrite.git
cd MDwrite
npm ci
npm run dev
```

On a headless Linux machine, run the smoke test under a virtual display:

```sh
npm run build
xvfb-run -a npm run smoke
```

## Project layout

```
src/
  main/            Electron main process: windows, menu, files, recent files,
                   crash recovery, export, and the md-asset image protocol
  preload/         contextBridge API exposed to the renderer
  shared/ipc.ts    IPC contract shared by main, preload and renderer
  renderer/src/
    app.ts         Application controller (tabs, shortcuts, file commands)
    document-tab.ts
    editor/        Schema, TipTap extensions, find/replace, paste cleaner
    markdown/      Markdown parser and serializer
    export/        HTML used for export, print and PDF
    ui/            Ribbon and panels
    styles/
tests/             Vitest: Markdown round trip (including the full CommonMark
                   spec), find/replace, paste cleaner, export
scripts/           Smoke test, icon generator
docs/              DEVLOG (history), DECISIONS (design rationale), HANDOFF (status and next steps)
```

## How the Markdown round trip is tested

- Every CommonMark spec example (652 of them) is parsed into the editor model and written back. The result must render to identical HTML.
- Untouched files must come back byte-identical.
- A handful of documented normalisations are checked to make sure they keep the visible text.
- A 1 MB document round-trips in about a second or less.

Run it with `npm test`.

## CI and releases

CI (`.github/workflows/ci.yml`) runs on pushes to `main`, pull requests and manual dispatch:

1. Typecheck, unit tests and build.
2. The end-to-end smoke test under xvfb.
3. Installers for Windows, macOS and Linux, uploaded as workflow artifacts.

To make a release:

1. Bump `version` in `package.json` (`npm version X.Y.Z --no-git-tag-version`) and add a `## X.Y.Z` section to `CHANGELOG.md`. The workflow puts that section at the top of the release notes as "What's new", and the app's **What's new** button opens those notes after an update.
2. Tag the commit `vX.Y.Z` and push the tag.
3. The Release workflow checks the tag matches `package.json`, creates a draft release, builds
   the installers on all three platforms and uploads them to it.
4. When all three builds succeed, the workflow publishes the release. If one fails, the release
   stays a draft; fix the problem and re-run the failed job from the Actions tab.

## Contributing and support

There is no support. Bug reports are welcome but may never get a reply or a fix; the same goes for pull requests. If you need something changed, forking is the reliable way: the build steps above produce your own installers.

## License

[MIT](LICENSE). The software is provided "as is", without warranty of any kind.
