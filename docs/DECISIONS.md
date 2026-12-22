# Design decisions

Why MDwrite is built the way it is. Each entry: the decision, the reason, and what it costs.

## Stack

- **Electron** (user's choice over Tauri). One Chromium everywhere means the editor renders and
  behaves identically on Windows, macOS and Linux, and printing/PDF use Chromium's engine.
- **TipTap 3 / ProseMirror** for editing: a schema-enforced document model, so formatting that
  Markdown cannot store simply cannot exist in the editor.
- **Vanilla TypeScript UI** (no React). The chrome is a ribbon, tabs and a few panels; a 40-line
  `h()` helper is enough and keeps the bundle and the mental model small.
- **electron-vite** for building main/preload/renderer; **electron-builder** for installers;
  **Vitest** for tests; **playwright-core** only to drive the real app in the smoke test.

## The document model

- Every node and mark in `editor/schema.ts` has a Markdown representation. Underline, fonts,
  colours and alignment are *absent*, not hidden. Ctrl+U shows a hint instead of underlining.
- Extra attributes carry Markdown detail with no visual meaning so it survives editing:
  list `tight`, `bullet` (`-`/`*`/`+`), ordered `delimiter` (`.`/`)`), table cell `align`.
- **Raw HTML and YAML front matter** in existing files become read-only atom nodes, written
  back verbatim. Losing them would corrupt files.
  - Raw HTML is **shown the way GitHub renders it**: sanitized with GitHub's allowlist
    (`editor/html-preview.ts`; no scripts, styles, event handlers or `javascript:` links), with
    local `<img>` sources resolved like Markdown pictures. A `<br>` on its own line shows as an
    empty line. HTML that GitHub shows as nothing (comments, a lone `</details>`) and inline tags
    other than `<img>` stay grey chips, so they can be seen and deleted. Front matter stays grey.
  - Raw HTML can't be edited in place (yet); it can be deleted or retyped.
- `<sub>`, `<sup>` and `<kbd>` pairs inside a paragraph become formatting (Subscript /
  Superscript buttons, Ctrl+, / Ctrl+.) and are written back as the same tags. `<b>`, `<em>`,
  `<del>`… are left as HTML chips: turning them into marks would rewrite them as `**`/`*`/`~~`.
  Pasted sub/superscript (including Word's `vertical-align`) is kept too.
- `<br>` inside a paragraph is a hard break (it's the only way to have line breaks in GFM table
  cells), so it is parsed as one and written back as `<br>` inside tables.
- The **code** mark is allowed to combine with bold/italic (`**`x`**` is valid Markdown);
  TipTap's default excludes all other marks.
- TipTap's **trailing node** plugin is disabled: it appended an empty paragraph to opened files,
  which made every file look modified.

## Round-trip guarantees

The core promise: *opening and saving a file never corrupts it, and doesn't reformat it.*

1. **Source preservation.** The parser records the original text of each top-level block.
   ProseMirror never mutates nodes and shares unchanged nodes between versions, so a block
   whose node object is still the one the parser created is untouched and is written back
   verbatim, together with the original blank lines / link definitions between adjacent
   untouched blocks. Only edited blocks are re-serialized. (`markdown/serialize.ts`)
   - Safety valves: an untouched list is re-serialized if it would merge with a list written
     right before it; an untouched indented code block after a list likewise.
   - Link reference definitions are kept in place; definitions nested in containers are
     re-emitted at the end only after an edit (their block may have been rewritten as inline links).
2. **Fresh serialization is lossless.** Tested against all 652 CommonMark spec examples: the
   re-serialized Markdown must render to the same HTML (`tests/commonmark.test.ts`). Known,
   documented normalisations (asserted to keep the visible text):
   - a mark nested inside itself (`*a *b* c*`, `****x****`) collapses to one level —
     ProseMirror can't nest a mark in itself and it looks the same;
   - links with no text (`[](url)`) are dropped — they are invisible and can't exist in the model;
   - whitespace inside raw `<pre>` HTML following a soft break.
   Also normalised (not content changes): `*`/`**` emphasis, ATX headings, fenced code, soft
   line breaks in an edited paragraph become spaces, `<br>` vs `\` hard breaks, mark order
   `*[x](u)*` → `[*x*](u)`.
3. **Empty paragraphs** (pressing Enter twice) are not saved: Markdown has no empty paragraphs.
4. **Line endings and BOM** are detected on open and preserved on save.
5. Mixed task/non-task bullet lists stay plain lists with literal `[ ]` text, because a TipTap
   task list can only contain task items. Whether an item is a task is decided on the source
   text, so an escaped `\[ ]` is not a task (as on GitHub).
6. **Escaping only where needed.** An edited paragraph is first written with minimal escaping
   (only line-start syntax such as `#`, `-`, `1.`, `>`, fences, alert/task markers, plus
   `&entity;` and `<tag` lookalikes), then read back with the file's link and footnote
   definitions. If it reads back as the same paragraph, that text is used; otherwise it is
   written with full escaping (every `*`, `_`, `[`, `` ` ``, `~`, `\`, `$`). So "2 * 3",
   `snake_case`, `[[Wiki Links]]`, "$5 and $10" and `C:\path` stay as typed, while text that
   would really become formatting (`a *b* c` typed literally) is still escaped. Cost: about 10%
   more time when writing a fully edited 1 MB document; untouched blocks are unaffected.

## Word behaviours mirrored

- Ribbon with File backstage, Home/Insert/View/Review tabs and a **contextual Table tab**.
- Styles gallery (Normal, Heading 1–6, Quote, Code) instead of a font dropdown.
- Opening a file replaces an untouched blank "Document1", as Word does.
- "Do you want to save changes to X?" Save / Don't Save / Cancel on close.
- **AutoSave is off by default** (Word's default for local files); crash recovery (AutoRecover)
  is always on: dirty documents are snapshotted 3 s after the last change into
  `userData/recovery/`, removed on save/discard, and offered back after a crash.
- Find (Ctrl+F) and Replace (Ctrl+H) in one docked bar; first "Replace" selects the next match,
  the second replaces it, as in Word's dialog. The current match is scrolled to the middle of
  the window (as far as the document's top and bottom allow) whenever it changes: typing in the
  Find box, Next/Previous, Replace, or changing the options. The find plugin scrolls the
  editor's scroll container itself, because ProseMirror's `scrollIntoView` does nothing while
  focus is outside the editor (it is in the Find box) and only scrolls the minimum anyway.
- Paste notice like Word's: pasted formatting that Markdown can't hold is dropped and a
  message bar lists what was lost (throttled to once per 15 s).
- Markdown copied from a **code editor** (Visual Studio, VS Code, JetBrains) comes with
  syntax-coloured HTML: a `<pre>` or a monospace `white-space: pre` div of coloured spans. That
  HTML would paste as one big code block, so when the HTML is only that
  (`isCodeEditorHtml` in `editor/paste-clean.ts`) and the plain text looks like Markdown, the
  plain text is parsed instead. Code that isn't Markdown still pastes as a code block.
- Ribbon Cut/Copy/Paste go through the main process (`webContents.cut/copy/paste`), because
  `document.execCommand('paste')` is blocked for web content. The document is focused
  synchronously first; TipTap's deferred `focus()` let the paste land on the ribbon tab.
- **Ctrl+click follows a link** (Cmd+click on macOS); a plain click edits it, as in Word.
  Hovering shows the address and "Ctrl+Click to follow link" in a floating hint outside the
  editor (attributes added to ProseMirror's DOM would make it re-render). Web/mail links go to
  the system browser/mail app (main process allows only http, https, mailto); `#anchor` jumps
  to the heading with that GitHub-style anchor; links to `.md` files open in a tab (and jump to
  `#anchor`). Links to any other local file are **shown in their folder, never run**, so a
  document can't launch a program.
- Print Layout (white page on grey canvas, Letter-sized) and Web Layout toggles; zoom slider.
- **Navigation Pane** (View > Show) lists headings like Word's Headings view, open state kept
  in settings. Its buttons don't take keyboard focus, so typing after a click goes to the
  document. It scrolls only the editor and its own list (`scrollIntoView` would also scroll
  ancestors). No collapsing of sections or drag-to-reorder yet.
- Tab in a normal paragraph keeps focus in the document (Word never tabs out of the page).

## Changes by other programs

- **Detection** (`main/watch.ts`): the folder of each open document is watched, not the file,
  because many editors save by writing a new file and renaming it over the old one, which a
  file watcher loses. Events are debounced (300 ms), then the file is read and sent to the
  renderer. Watchers can miss changes (network drives, sync tools), so open files are also
  re-read whenever the window gets focus.
- **What counts as a change**: the text (LF line endings, no BOM) differs from what MDwrite last
  read or wrote (`DocumentTab.diskText`). MDwrite's own saves therefore never show up as
  changes, and no timestamps are involved. A recovered document takes the file as it is when
  reopened as its baseline.
- **Unchanged here** → message bar: Reload / Keep this version. Asking rather than reloading
  silently was the user's call. **Unsaved changes here** → Compare… / Reload theirs / Keep
  mine. Compare is a read-only line diff (jsdiff) with "Save mine as a copy…", which writes
  MDwrite's version to a new file, opens it in a tab, and loads the disk version in the
  original, so the two can be merged by copy and paste. No external diff tool: many users won't
  have one configured.
- **Reload is one undoable step** (the document content is replaced in a transaction, keeping
  parsed node identity for source preservation), so Ctrl+Z gets the previous text back.
- "Keep mine/this version" marks the document unsaved, since the file on disk now differs.
- **Save guard**: before writing to the document's own file, MDwrite re-reads it; if it changed
  since MDwrite last read or wrote it, it asks Overwrite / Compare… / Cancel. AutoSave never
  overwrites: it stops and shows the message bar instead, and is paused while a change or
  deletion is pending.
- **Deleted or moved**: the text stays open, marked unsaved; AutoSave doesn't recreate the file.

## Images

- Markdown references images; it can't embed them. Inserted or dropped images are copied into
  `images/` next to the document and referenced relatively. Unsaved documents reference the
  absolute path. Pasted screenshots (no file on disk) need a saved document, so MDwrite asks to
  Save As first.
- The renderer displays local images through a custom `md-asset://` protocol (image extensions
  only), because pages served from the dev server or `file://` can't load arbitrary local files.
  The scheme is CORS-enabled and sends `Access-Control-Allow-Origin: *`, so the renderer can
  `fetch()` a picture into a canvas without tainting it (needed for picture editing).
- **Paths starting with `/`** mean "from the top of the repository" on GitHub, for pictures and
  links. The main process finds the nearest folder with a `.git` (folder or file) and sends its
  top-level names with each opened file (`RepoInfo`). `fromRepoRoot()` turns `/docs/a.png` into a
  path relative to the document, but only if `docs` is one of those names: MDwrite itself writes
  absolute paths such as `/home/me/a.png` for pictures in unsaved documents on macOS and Linux.
  The names are read when the file is opened or saved under a new name, so a top-level folder
  added later counts after reopening. Outside a repository nothing changes. Print, PDF and HTML
  export rewrite picture paths the same way; the Markdown file itself is never changed.

## Checkboxes in table cells

- GFM has checkboxes only in list items, and a table cell holds inline content only, so on
  GitHub `| [x] |` is text. It's still the usual way to write a test matrix, so MDwrite shows
  `[ ]` / `[x]` at the very start of a cell as a clickable checkbox (`cellCheckbox`, an inline
  atom) and writes it back the same way. Everything else stays text: `\[x]`, `[x]` later in
  the cell, `[x]y`, or a `[x]` that is a reference link.
- A markdown-it core rule (`markdown/cell-checkbox.ts`) recognises it, so the editor and
  HTML/PDF export agree; export draws a disabled checkbox. It also accepts `- [x]`, which 0.4.0
  and earlier wrote after TipTap turned `[x] ` in a cell into a task list. Untouched tables are
  still written verbatim.
- Typing in a cell (`editor/cell-checkbox.ts`, priority 1000 so it runs before the list rules):
  `[ ] ` / `[x] ` at the start of the cell makes a checkbox; the other block shortcuts (`- `,
  `1. `, `# `, `> `, `---`, ```` ``` ````, `[!NOTE] `) are typed as text, because a list,
  heading or quote in a cell is saved as text and reopens as text. Checklist (ribbon,
  Ctrl+Shift+9) in a cell adds or removes the cell checkbox.
- A cell starting with `- ` is still written `\- ` (as before), which also keeps a typed
  `- [x]` as text.

## GitHub alerts

- One markdown-it plugin (`markdown/alerts.ts`) recognises alerts exactly as GitHub does: a
  **top-level** blockquote whose first line is only `[!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`
  (case-insensitive) followed by a line break. Inside lists or other quotes they stay plain
  quotes, as on GitHub. The parser turns them into an `alert` node; export renders GitHub's
  `markdown-alert` markup. Unknown types (`[!EXAMPLE]`, Obsidian-style) stay quotes.
- The editor draws the title (icon + word) with CSS `::before`, so it can't be edited or deleted.
- Written back as `> [!TYPE]` in upper case on its own line. A normal quote can't turn into an
  alert by accident: `[!` at the start of a line is always escaped (`\[!NOTE]`).
- Typing shortcut uses a trailing space (`[!NOTE] `) rather than Enter, like the other input rules.

## Footnotes

- GitHub's syntax via `markdown-it-footnote`, with its inline `^[text]` form turned off (GitHub
  doesn't have it). References become an inline atom, definitions a block node.
- The editor keeps definitions **where they are in the file** (the plugin's `footnote_tail`
  rule, which moves them to the end, is disabled for parsing; export keeps it, so exported
  HTML/PDF have GitHub's footnotes section). The plugin's definition token has no source line
  map, so MDwrite wraps the rule to add one; without it source preservation would treat the
  definition's lines as link definitions.
- Insert > Footnote follows Word: a numbered reference at the cursor and the note at the end of
  the document, caret in the note. Labels show as written (`[^note]` shows "note"), not
  renumbered as GitHub does.
- Ctrl+Alt+F only on Windows/Linux; Cmd+Option+F is Replace on macOS.

## Math

- GitHub's three syntaxes (`markdown/math.ts`, written by a Sonnet subagent, 41 tests):
  inline `$…$` and `` $`…`$ ``, block `$$ … $$`, and ```` ```math ```` fences. Inline `$` must
  hug its content on both sides and the closing `$` can't be followed by a digit (Pandoc's
  rule), so "$5 and $10" stays text.
- Display math is a **code block with language `math`** in the editor (`$$` blocks remember
  that with a `mathDelimiter` attribute and are written back as `$$`). One node type, so the
  same live-preview node view (`editor/code-block-view.ts`) serves math and diagrams: the source
  is hidden unless the caret is in the block; clicking the preview edits it.
- Inline math is an atom node rendered with KaTeX; double-click opens an editor dialog. Typing
  the closing `$` of `$x^2$` converts it (same hugging rule).
- Literal `$` in edited text is escaped (`\$`) so it can't turn into math.
- Editor uses KaTeX's HTML output (bundled CSS/fonts). Export uses KaTeX's **MathML** output,
  which needs no fonts or scripts, so exported HTML stays a single standalone file and the
  JavaScript-disabled print window renders it.

## Mermaid diagrams

- ```` ```mermaid ```` code blocks get the same live preview as math (`editor/mermaid.ts`,
  `editor/code-block-view.ts`), re-rendered 300 ms after typing pauses.
- Mermaid is ~MBs of JavaScript, so it is **loaded on first use** (a separate chunk); documents
  without diagrams never load it. `securityLevel: 'strict'`; Mermaid's own error graphic is
  suppressed and syntax errors show as text in the preview.
- Diagrams are drawn for a light background, so the preview stays white in dark mode.
- Export and print windows run no JavaScript, so the app renders each diagram to SVG first
  and passes them to `renderDocumentHtml` (`diagrams` option). A diagram that fails to render
  is exported as its code.
- A global `svg { width: 16px }` rule meant for toolbar icons also shrank document SVGs
  (diagrams, KaTeX's square roots). Icons now carry `class="icon"` and the rule is scoped to it.

## Picture editing (crop, rotate 90°, resize)

- **Non-destructive, recipe-based.** An edited picture is described by a recipe (rotate, then crop
  in the rotated image, then resample to width × height) stored as
  `<folder>/.mdwrite/<edited name>.json`, pointing at the original by file name. Every edit
  re-renders from the *original* with the updated recipe, so JPEG quality doesn't degrade with
  repeated edits. (`editor/image-recipe.ts`, `editor/image-render.ts`, `main/image-edit.ts`)
- **Every edit writes a new file** (`photo-edit-1.png`, `-edit-2`…) and never overwrites. That is
  what makes Ctrl+Z work: undo restores the previous `src`, whose file still exists. It also keeps
  other references to the same picture unchanged. Cost: leftover files in `images/` (no cleanup yet).
- Each picture edit is its own undo step (`closeHistory`), even if edits follow within 500 ms.
- **Resize sets a display size; it doesn't touch the file.** (Changed after testing; resampling
  was the first choice.) A sized picture is written as `<img src="…" alt="…" width="600">`, which
  GitHub honours and many READMEs use for screenshots; unsized pictures stay `![alt](src)`.
  Resampling made smaller pictures blurry: a 2560 px screenshot dragged to 600 px kept a quarter
  of its pixels, and Windows display scaling (125–150%) then enlarged those again. Keeping the
  full-resolution file lets the browser (and GitHub) scale it sharply. Resizing writes no file,
  works for any picture (web, unsaved document) and is an ordinary undo step.
  - Corner drag sets the width it was dragged to (at 100% zoom); as wide as the file or wider
    means actual size (no width). The Size dialog's scale is relative to actual size.
  - Rotate keeps the picture's size on the page (new width = old shown height); crop shrinks
    the width by the part kept; Reset Picture also resets the size.
  - When parsing, only `<img>` tags with just `src`/`alt`/`title` and pixel `width`/`height`
    become pictures; anything else (`width="50%"`, `style`, no size at all) stays raw HTML,
    written back as is. Sizes on pictures pasted from web pages are dropped.
  - The recipe's resample step remains (crop/rotate output size), but the UI no longer uses it
    to resize.
- Originals must live in the document's folder tree; one from elsewhere is first copied into
  `images/`. Crop and rotate require a saved document (same reason as pasting screenshots).
- Format is kept for PNG/JPEG/WebP; other raster formats become PNG. GIF (animation) and SVG
  (vector) are not editable. JPEG output is flattened on white. EXIF orientation is applied on load.
- Ctrl+Home/Ctrl+End always move the caret to the document start/end. Without this, Chromium
  kept a selected picture selected, and the next Enter replaced the picture.

## Keyboard shortcuts

- All shortcuts are handled in the renderer. The native menu shows accelerators with
  `registerAccelerator: false` so keys aren't handled twice (on macOS Electron still registers
  them; the menu then forwards the command over IPC and the result is the same).
- TipTap's strikethrough shortcut (Mod-Shift-S) collides with Save As; it's remapped to
  Ctrl+Shift+X. App shortcuts are caught in a capture-phase listener before ProseMirror.

## Export, print, PDF

- One function (`export/document-html.ts`) renders the saved Markdown to a standalone HTML page
  with Word-like print CSS. HTML export writes it; print and PDF load it in a hidden window
  (JavaScript disabled) with `<base href>` set to the document's folder for relative images.
- **Print page with preview** (`ui/print-page.ts`): the Windows 11 print dialog shows "This app
  doesn't support print preview" for Electron apps (Chromium doesn't implement the Windows
  print-preview interface; Chrome uses its own preview UI, which Electron lacks). So File > Print
  shows the preview itself, like Word: the main process makes the same PDF printing would
  (`printToPDF` of the print HTML, margins from its `@page` rule) and pdf.js draws its pages.
  pdf.js is loaded on first use. Paper size (Letter/A4/Legal) and orientation are chosen there,
  remembered, used for the preview, passed to the system dialog as its starting values, and used
  by PDF export. Choices made later in the system dialog aren't reflected in the preview.
- Default paper: Letter in the US/Canada/Mexico/Philippines and a few others, A4 elsewhere.
- Ctrl+P opens File > Print (as in Word) rather than the system dialog directly.
- `.docx` export is deliberately not implemented yet (requested scope).

## Performance (1 MB+ files)

- Parse + fresh serialize of 1 MB of Markdown takes ~0.9 s in Node; preserved serialize ~0.6 s.
- Documents over 200 KB get `content-visibility: auto` on top-level blocks so Chromium skips
  layout/paint of off-screen content.
- Word count is debounced (300 ms); recovery snapshots are debounced (3 s); dirty tracking uses
  `doc.eq()`, which short-circuits on shared nodes.
- Find caps highlighted matches at 10,000.

## About box and third-party licenses

- File > Info has an About MDwrite section (version, copyright) with buttons for the About
  dialog and the licenses list, since the Help menu is hidden until Alt on Windows/Linux
  (`autoHideMenuBar`). Dialogs open over the File tab; Esc closes the dialog first.
- Help > About MDwrite shows the version, copyright and MDwrite's MIT license (`LICENSE`,
  imported with `?raw`), and opens **Third-party licenses**: every package in the build with its
  version, license, project link and full license text (plus NOTICE where there is one), with
  a filter box.
- Why: the renderer bundles ~120 packages into `out/`, and bundling drops their LICENSE files,
  while MIT/BSD/ISC/Apache require the notices to travel with copies. electron-builder adds
  Electron's and Chromium's own files (`LICENSE.electron.txt`, `LICENSES.chromium.html`) next
  to the executable; the dialog points to the latter.
- `scripts/third-party-licenses.ts` is a Vite plugin on the renderer build. In `generateBundle`
  it maps Rollup's module ids to their `node_modules` package and writes
  `out/renderer/third-party-licenses.js` (an ES module, loaded with `import()` on first use,
  because `fetch` doesn't work on `file://`). The main process and preload bundle no
  third-party code; Electron is added explicitly.
- The build fails if a bundled package has no license, a license outside `ACCEPTED_LICENSES`,
  or no license text. Corrections go in `OVERRIDES` after checking by hand (khroma has no
  `license` field but an MIT license file). EPL-2.0 (elkjs, via Mermaid) asks for the source
  location, so its entry carries a note linking to the elkjs repository.
- The dev server can't know the bundle in advance, so it serves all production dependencies
  and skips ones it can't account for.
- The installer ships only `out/`, not `node_modules`, except that electron-builder used to
  unpack pdf.js's optional Node canvas (`@napi-rs/canvas-*`, 38 MB of native Skia). The
  browser build of pdf.js never loads it, so `electron-builder.yml` excludes it.
