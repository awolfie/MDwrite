# MDwrite development log

A running record of what was built, in what order, and why. Newest entries at the bottom.
See `docs/DECISIONS.md` for the design decisions and `docs/HANDOFF.md` for the state of the
work and next steps for a new session.

## 2026-10-28 — Project start

**Request:** a cross-platform WYSIWYG Markdown editor that feels like Microsoft Word.
Files on disk are always plain Markdown. Stack chosen by the user: **Electron** (instead of the
originally proposed Tauri). `.docx` export is out of scope for now.

### Environment
- Windows 11 dev machine had no Node.js; installed Node 24 LTS (v24.22.1) via
  `winget install OpenJS.NodeJS.LTS`.
- Electron 45 no longer downloads its binary at `npm install` time; it downloads on first
  launch (`node_modules/electron/index.js`), or with `npx install-electron`.

### Scaffold
- `electron-vite` 6 builds three targets: `src/main` (ESM), `src/preload` (CommonJS, because
  sandboxed preloads must be CJS), and `src/renderer` (Vite app, vanilla TypeScript).
- TipTap 3 (ProseMirror) for the editor, `markdown-it` for parsing, `prosemirror-markdown`'s
  serializer state for writing Markdown.
- Vitest for unit tests (node environment by default; DOM tests opt in with
  `// @vitest-environment jsdom`).
- `src/shared/ipc.ts` is the single contract between main and renderer. The preload exposes
  it as `window.mdwrite`.

### Work split
To parallelise and save cost, self-contained modules are delegated to subagents running on a
cheaper model, each owning disjoint files:

| Module | Files | Owner |
| --- | --- | --- |
| Main process (windows, menu, files, recovery, export, protocol) | `src/main/**` | subagent (Sonnet) |
| Find & replace extension | `src/renderer/src/editor/find-replace.ts`, `tests/find-replace.test.ts` | subagent (Sonnet) |
| Word/Google Docs/HTML paste cleaner | `src/renderer/src/editor/paste-clean.ts`, `tests/paste-clean.test.ts` | subagent (Sonnet) |
| CI, packaging config, app icon | `.github/workflows/**`, `electron-builder.yml`, `build/**` | subagent (Sonnet) |
| Markdown round-trip core, editor, ribbon UI, integration | everything else | lead session (Opus) |

## 2026-10-28 — Markdown core

- Wrote `markdown/parse.ts` (markdown-it tokens -> ProseMirror via a stack machine) and
  `markdown/serialize.ts` (prosemirror-markdown's serializer state with MDwrite's node writers).
- Added **source preservation**: untouched top-level blocks are written back verbatim, keyed by
  node identity. An unedited kitchen-sink file round-trips byte-identical.
- Ran all 652 CommonMark spec examples through the fresh serializer. Fixes this drove:
  list items starting with a heading/code block, multi-block items in tight lists, `&#10;`
  inside text, trailing `#` in headings, empty code blocks, nested same-mark emphasis closing
  the outer mark too early. 23 remaining differences are documented normalisations (see
  DECISIONS). 1 MB of Markdown round-trips in ~0.9 s.
- Removed `@types/markdown-it`: markdown-it 15 ships its own types and they conflicted.

## 2026-10-28 — Subagent modules landed

Main process, find & replace (20 tests), paste cleaner (36 tests), CI/packaging config and icon,
stylesheets, export renderer (23 tests) — all by Sonnet subagents, reviewed and integrated.
Main-process deviations: PDF margins are explicit 0.75 in (Electron 45 has no `marginType`);
image file names have spaces replaced by `-`.

## 2026-10-28 — Renderer and end-to-end verification

- Built the renderer: `app.ts` controller, `document-tab.ts`, `ui/ribbon.ts`, `ui/panels.ts`.
- Added `scripts/smoke-electron.mjs` (playwright-core `_electron`): opens a file from argv,
  types with Markdown shortcuts, uses the ribbon, saves and checks the file, find, table picker,
  dark mode, new tab, backstage, then **kills the app and verifies crash recovery** on relaunch.
  17/17 checks pass on Windows. Added to CI under xvfb.
- Bugs found by driving the real app: `- [ ] ` didn't create a checklist (bullet list came first;
  added an input rule), heredoc-mangled backslashes in path helpers (full path in tab titles),
  inserting a table replaced selected text, trailing-node plugin marked opened files dirty.
- Windows packaging verified locally: NSIS installers (x64, arm64) and zip build without errors.
- README written by a Sonnet subagent; DECISIONS and HANDOFF written.

## 2026-10-28 — Picture editing (crop, rotate 90°, resize)

- User request: crop/resize/rotate pictures, keep the original and the steps so edits can be
  undone. Resize resamples the file (user's choice over a display-width HTML attribute).
- Design: recipe-based, non-destructive (see DECISIONS "Picture editing"). Main-process storage
  (`main/image-edit.ts`, 12 tests) and the recipe geometry (`editor/image-recipe.ts`, 25 tests)
  were built by Sonnet subagents; rendering, the Picture Format tab, crop/size dialogs, corner
  resize handles and wiring by the lead session.
- Smoke test extended: rotate, crop (drag handle), size dialog, corner drag, Ctrl+Z, Reset
  Picture, original untouched, saved Markdown points at the original. All checks pass.
- Bugs found while driving it: CSP blocked `fetch()` of `md-asset:`; then CORS blocked it
  (scheme now CORS-enabled); crop handles were clipped at the picture edge; fast edits merged
  into one undo step; a selected picture was replaced by Enter after Ctrl+End; checklist
  checkboxes rendered on their own line (TipTap's task item `<li>` lacks `data-type`).

## 2026-10-28 — GitHub alerts

- User request: support GitHub alerts (`> [!NOTE]` etc., discussion #16925; GA since Dec 2023).
- `markdown/alerts.ts` markdown-it plugin shared by the parser, the HTML export and the test
  oracle; `alert` node with `setAlert`/`unsetAlert` commands and a `[!TYPE] ` input rule;
  Insert > Alert dropdown. Styling (editor + export, light/dark, icons) by a Sonnet subagent.
- 24 new unit tests (`tests/alerts.test.ts`); CommonMark spec still passes; smoke test covers an
  existing alert, typing one, changing its type from the menu, and saving.

## 2026-10-28 — Paste from Visual Studio; ribbon Paste button

- Report (a coworker): Markdown copied from Visual Studio pasted as one big code block with the
  raw `#`/`**` syntax. VS puts syntax-coloured HTML (`<pre>` + coloured spans) on the clipboard,
  and HTML always won over the plain text. Now code-editor-only HTML is detected
  (`isCodeEditorHtml`, 2 tests covering VS, VS Code and JetBrains markup) and the plain text is
  parsed as Markdown when it looks like Markdown.
- The ribbon Paste button did nothing: `execCommand('paste')` is blocked in Electron. Cut, Copy
  and Paste now use `webContents` commands over IPC. Driving it in the smoke test showed the
  paste landed on the focused ribbon tab (TipTap's `focus()` is deferred), so the view is
  focused synchronously first.
- Smoke test: puts VS-style HTML + Markdown text on the clipboard, clicks Paste, and checks for a
  heading, bold, a list and exactly one code block.

## 2026-10-28 — GitHub extras, part 1: raw HTML shown like GitHub; sub/sup/kbd

- From a coworker's feedback: a `<br>` on its own line looked like a grey code chip. Raw HTML is
  valid CommonMark/GFM; GitHub renders an allowlisted subset. MDwrite now does the same
  (sanitizer `editor/html-preview.ts` + 26 tests by a Sonnet subagent; node views by the lead).
- `<sub>`/`<sup>`/`<kbd>` pairs become marks; ribbon Subscript/Superscript; paste keeps them.
- Smoke test: a third launch opens `extras.md` (br, sub/sup/kbd, details, img width, comment),
  edits and saves it.

## 2026-10-28 — GitHub extras, part 2: footnotes

- `[^1]` references and `[^1]: …` definitions (see DECISIONS "Footnotes"); Insert > Footnote,
  Ctrl+Alt+F, double-click to jump; 7 tests in `tests/footnotes.test.ts`; smoke test checks
  display, Insert > Footnote and the saved syntax.
- Found while driving it: clicking a ribbon tab took keyboard focus from the document (the
  first keystrokes after Insert > Footnote were lost). Ribbon tabs now keep the caret where it
  is, like Word. Also hardened two timing-sensitive smoke checks (crop dialog measured before
  its picture loaded; recovery snapshot wait).

## 2026-10-28 — GitHub extras, part 3: math

- KaTeX-based math (see DECISIONS "Math"). The markdown-it plugin and its tests were written by
  a Sonnet subagent; editor nodes, the preview code block, equation dialog and Insert >
  Equation by the lead. 16 editor round-trip tests (`tests/math-editor.test.ts`), 2 export
  tests; smoke test checks inline and display rendering, click-to-edit, typing `$x^2$`, and the
  saved syntax.

## 2026-10-28 — GitHub extras, part 4: Mermaid diagrams

- ```mermaid preview (lazy-loaded Mermaid), Insert > Diagram, SVG pre-rendering for export
  (see DECISIONS "Mermaid diagrams"). Export test for the SVG substitution; smoke test checks
  the diagram renders at full size.
- Bug found by looking at the screenshot: the diagram was 16 px wide because of the global icon
  `svg` rule; scoped it to `svg.icon`.

## 2026-10-28 — GitHub extras, part 5: escape only where needed

- Edited paragraphs are written with minimal escaping when that provably reads back the same,
  else with full escaping (see DECISIONS "Round-trip guarantees" 6). 19 tests in
  `tests/escaping.test.ts`; the CommonMark suite still passes.
- Found by the new tests: an escaped `\[ ]` at the start of a list item was read back as a task
  checkbox (the decision used unescaped text). The parser now decides on the source text.

## 2026-10-28 — Corner-drag resize of wide pictures

- Reported while testing 0.2.0: a pasted screenshot (wider than the page, so shown shrunk to
  fit) snapped back to full width after dragging its corner. The file was scaled by the drag
  ratio relative to its own width, which could leave it wider than the page. It is now resampled
  to the width it was dragged to. Smoke test covers it with the 1024px test picture.

## 2026-10-28 — Resize sets a display size instead of resampling

- Testing showed resized screenshots turning blurry and unreadable: resampling a 2560 px
  screenshot to its 600 px page width drops most of its pixels, and Windows scaling (this
  machine: 125% and 150%) enlarges what's left. With the user's agreement, resizing now stores a
  display width (`<img src width>`) and keeps the file (see DECISIONS "Picture editing").
- Size dialog scale is relative to actual size; rotate/crop/reset keep or reset the size
  sensibly. 11 tests in `tests/image-size.test.ts`; smoke test checks no files are written by
  resizing, undo, the saved `<img width>`, and the wide-screenshot case.

## 2026-10-28 — Installing and updating notes

- The user's upgrade test (0.1.0 installer, then 0.2.0 over it) worked: settings and pins kept.
- Release notes (release workflow) and the README now say to install over the old version,
  per platform. The app shows "MDwrite was updated to version X" once after an update, with a
  What's new link to that release (version via a new `app:version` IPC; the last version is
  kept in settings; saved settings without one count as an older version). Smoke test fakes an
  older version and checks the notice; a first run shows none.

## 2026-10-28 — Ctrl+click follows links

- User request: links couldn't be opened. Ctrl+click (Cmd+click) now follows them, with a
  Word-style hover hint (see DECISIONS "Word behaviours mirrored"). Smoke test stubs
  `shell.openExternal`/`showItemInFolder` in the main process and checks a web link, `#heading`,
  a file link, and `other.md#part-two`.

## 2026-10-28 — Navigation pane

- User request (Word's View > Navigation Pane): `ui/navigation-pane.ts`, toggled from View > Show,
  remembered in settings. Lists headings indented by level, highlights the one the caret is
  under, updates 150 ms after edits; clicking jumps and puts the heading at the top.
- Smoke test: open the pane, click a heading, add a heading and check the pane follows.
- While testing: pane buttons now don't take keyboard focus (typing after a click goes to the
  document), the jump focuses synchronously, and scrolling is limited to the editor/list
  containers. The flaky smoke step itself was the test typing within 3 ms of a click, before
  ProseMirror reads the new caret position; the test now pauses briefly.

## 2026-11-06 — Changes by other programs

- User request: notice when an open file changes outside MDwrite, offer a reload, and handle
  unsaved changes. Design and rationale in DECISIONS "Changes by other programs".
- Main: `main/watch.ts` (folder watchers, 300 ms debounce, re-check on window focus). Renderer:
  `DocumentTab.diskText`/`pendingDisk`/`reloadFrom`, message-bar choices, save guard, File >
  Reload from Disk, `ui/compare-dialog.ts` (jsdiff). Tests: `tests/compare.test.ts`; smoke
  test covers reload, own saves ignored, compare + save a copy, the save guard, and deletion.
- Also made the crop smoke step wait until the crop frame is fitted (an intermittent failure).

## 2026-11-06 — Print preview; 0.3.0 not tagged yet

- User: the Windows 11 print dialog says "This app doesn't support print preview". That can't
  be fixed from Electron, so File > Print now has its own preview (see DECISIONS "Export, print,
  PDF"): pdf.js draws the PDF that printing produces; paper size and orientation are chosen
  there and used for printing and PDF export. Ctrl+P opens that page. Smoke test checks the
  preview, the page count and that Landscape re-renders it.
- Found in the preview: display equations printed with scroll arrows (`overflow-x: auto`).
- The local v0.3.0 tag was removed at the user's request: 0.3.0 is the version in progress and
  local installers are pre-release builds (`0.3.0-beta.N` via `-c.extraMetadata.version`).
  Nothing was pushed at this point.

## 2026-11-19 — Find centres the current match (0.3.1)

- User report: Find highlighted matches but didn't scroll to them. ProseMirror's
  `scrollToSelection` returns early when the DOM selection isn't inside the editor, and while
  finding, focus is in the Find box, so `tr.scrollIntoView()` was a no-op.
- `find-replace.ts`: commands mark their transaction with `scroll`; the plugin state keeps a
  `scrollSeq` counter, and the plugin view centres the current match in the nearest scrollable
  ancestor when it changes. Plain edits don't scroll. The browser clamps `scrollTop`, so matches
  near the ends of the document go as far as they can.
- Verified in the built app with a 200-paragraph file: matches land 0 px from centre, the last
  one is shown with the document scrolled to the bottom. Typecheck, unit tests and smoke pass.

## 2026-11-25 — About box and third-party licenses (0.4.0)

- User question: should MDwrite have an About section with its license and its dependencies'
  licenses? Yes: bundling strips the packages' LICENSE files from what ships. Details and
  reasoning in DECISIONS "About box and third-party licenses".
- `scripts/third-party-licenses.ts` (Vite plugin), `ui/about-dialog.ts`, styles in `app.css`.
  122 entries (121 bundled packages + Electron): MIT, ISC, BSD, Apache-2.0, one each of
  Unlicense, EPL-2.0 (elkjs) and MPL-2.0/Apache-2.0 (DOMPurify). argparse, a markdown-it CLI
  dependency, isn't bundled.
- Found while checking the installer: `app.asar.unpacked` carried pdf.js's optional
  `@napi-rs/canvas` native module (38 MB), unused in the renderer. Excluded in
  `electron-builder.yml`; a `--dir` build confirms it's gone and the licenses file is in the asar.
- Tests: `tests/third-party-licenses.test.ts`; smoke test opens Help > About, the licenses list,
  filters it and opens an entry. Across six runs, two failed in unrelated steps (picture crop;
  sub/sup, Ctrl+click and navigation pane), all timing flakiness that passed on rerun.
- User couldn't find Help (the menu bar is hidden until Alt on Windows), so File > Info got an
  About MDwrite section with buttons for both dialogs. Found while testing: the window-level
  Esc shortcut closed the File tab even with a dialog on top; it now leaves that to the dialog,
  and dialogs give focus back when they close. File-page buttons got an outline.
- Released as 0.4.0 (a new feature). Full unit and smoke runs pass.

## 2026-12-02 — Checkboxes in table cells (0.5.0)

- User report: `[ ]` in a table cell showed as brackets until a space was typed, then became a
  checkbox. That was TipTap's TaskItem input rule making a task list inside the cell, which
  MDwrite saved as `| - [x] |` and which reopened as text. The user wants checkboxes in a
  test-matrix table, so they are now a feature (DECISIONS "Checkboxes in table cells").
- `markdown/cell-checkbox.ts` (markdown-it rule, shared with export), `editor/cell-checkbox.ts`
  (node, typing guard, `toggleCellCheckbox`); the ribbon's Checklist uses it in a cell.
- Verified: `tests/cell-checkbox.test.ts` (12 tests: reading, writing, legacy `- [x]`, escapes,
  export HTML, typing in cells, Checklist), all 420 unit tests, and a run of the built app that
  opens a table with both forms, clicks a box, types `[x] ` and `- ` in cells and saves.

## 2026-12-03 — GitHub Actions on Node 24

- The v0.5.0 release run warned that actions/checkout, setup-node and upload-artifact @v4 run on
  the deprecated Node 20. Moved both workflows to @v7 (all three declare `node24`). The breaking
  changes since v4 don't apply: setup-node already sets `cache: npm`, and no step pushes with the
  git credentials checkout stores (now in a separate file).
- The same run's macOS build failed only because no GitHub runner picked it up (capacity), so
  v0.5.0 stayed a draft with the Windows and Linux installers attached.
- Not released: it goes out with the next fix.

## 2026-12-22 — Pictures and links from the top of the repository (0.5.1)

- User report: `![Logo](/resources/logo.png)` in a repository showed as a broken picture.
  Not the subfolder: the leading `/` was taken as an absolute path (`C:\resources\…`). Links and
  print/PDF had the same problem. See DECISIONS "Images".
- `repoInfo()` in `main/fs-utils.ts`, `fromRepoRoot()` in `util/path.ts`, used by `imagePath()`,
  `openLink()` and `export/document-html.ts`.
- Verified: `tests/repo-paths.test.ts`, a new smoke-test check, and the reported document in the
  built app, where the logo shows in the editor and in the print preview.
