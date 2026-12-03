# Handoff: state of the work

For a new session picking this up. Read this, then `docs/DECISIONS.md`. `README.md` has build
steps. Last updated 2026-12-03.

## Environment notes

- Windows dev machine. Node 24 LTS is installed at `C:\Program Files\nodejs` but may not be on
  PATH in agent shells: in Git Bash run `export PATH="/c/Program Files/nodejs:$PATH"` first.
- In Git Bash, avoid writing TypeScript through `cat <<'EOF'` heredocs: backslashes (`'\\'`,
  `/[\\/]/`) got mangled. Use the Write/Edit tools for source files.
- Electron downloads its binary on first `require('electron')` / launch.
- Smoke test leaves no processes behind now (tree kill). If a run is interrupted on Windows,
  stray `electron.exe` helpers can hold the single-instance lock; kill them.

## Status: what's done and verified

| Area | State | Verified by |
| --- | --- | --- |
| Markdown parse/serialize with source preservation | Done | `tests/roundtrip.test.ts`, `tests/commonmark.test.ts` (all 652 spec examples) |
| Main process: files, dialogs, recent, recovery, export, print, `md-asset://`, menu, spell-check menu, single instance | Done | Smoke test covers open-from-argv, save, recovery; print/PDF/HTML export **not exercised end to end** (need a save dialog) |
| Ribbon, styles gallery, contextual Table tab, backstage, tabs, status bar, find bar, notice bar | Done | Smoke test + screenshots |
| Word shortcuts, Markdown input rules | Done | Smoke test (partial: headings, checklist, bold, Ctrl+S/F/N) |
| Paste cleaner (Word/Google Docs/web) | Done | `tests/paste-clean.test.ts`; not tried with a real Word clipboard |
| Export HTML renderer | Done | `tests/export.test.ts` |
| Find & replace (current match centred in the window) | Done | `tests/find-replace.test.ts` + smoke; centring checked by hand in the built app |
| CI (typecheck, tests, build, xvfb smoke, installers) and release workflow | Running on GitHub | Releases up to v0.5.0. Actions on v7 (Node 24) since 2026-12-03; not yet run with them. The v0.5.0 macOS build was never picked up by a GitHub runner, so that release is still a draft (Windows and Linux installers attached): re-run the failed job or publish the draft |
| Picture editing (crop, rotate 90°, resize, reset, alt text) | Done | `tests/image-recipe.test.ts`, `tests/image-edit-main.test.ts`, smoke test |
| GitHub alerts | Done | `tests/alerts.test.ts`, smoke test |
| GitHub extras: raw HTML shown like GitHub, sub/sup/kbd, footnotes, math (KaTeX), Mermaid | Done | `tests/html-preview.test.ts`, `footnotes`, `math`, `math-editor`, `export` tests; smoke test opens an extras file |
| Minimal escaping of edited paragraphs | Done | `tests/escaping.test.ts`, CommonMark suite |
| Paste from code editors (VS, VS Code); ribbon Paste button | Done | `tests/paste-clean.test.ts`, smoke test (VS-style clipboard) |
| About box, third-party licenses (generated at build time) | Done | `tests/third-party-licenses.test.ts`, smoke test |
| Checkboxes in table cells; block shortcuts stay text in cells | Done | `tests/cell-checkbox.test.ts`, checked in the built app |
| README, DECISIONS, DEVLOG | Done | |

Run everything:
```
npm test            # ~420 unit tests
npm run typecheck
npm run build
npm run smoke       # launches the built app; xvfb-run -a on headless Linux
```

## Known gaps / next steps (in rough priority order)

1. **Check CI on all three OSes with the v7 actions** (checkout, setup-node, upload-artifact), which
   replaced v4 to get off the deprecated Node 20 runtime. The release workflow first runs with them
   at the next tag.
2. **Exercise print / PDF / HTML export in the real app.** They need a save dialog; the smoke test
   could stub `dialog.showSaveDialog` via `app.evaluate` in the main process.
3. **Images when "Save As" moves a document to another folder**: relative image paths are not
   rewritten or copied. Word users may expect pictures to follow.
4. **Paste from a real Word/Google Docs clipboard**: the cleaner is tested with synthetic fixtures.
   Note that it reports "fonts" lost on nearly every Word paste (Calibri/Aptos), so the notice
   shows often; consider ignoring the default body font.
5. **macOS**: menu accelerators are registered by the OS even with `registerAccelerator: false`,
   so shortcuts arrive via the menu IPC path. Untested on a Mac; check Cmd+B/I aren't swallowed.
6. **Large-file UX**: 1 MB parses/serializes in ~1 s; initial DOM render of very large files and
   typing latency in them haven't been measured in the app.
7. **Picture edit leftovers**: every edit writes a new `-edit-N` file; nothing cleans up files no
   longer referenced. A "Clean up unused pictures" command could do it (careful: undo history).
8. `.docx` export (explicitly out of scope for now).
9. Nice-to-haves: headings navigation pane (Word's Navigation pane), page breaks in Print
   Layout, format painter, editing raw HTML / front matter blocks in place, footnote renumbering like GitHub, an optional Markdown flavour setting (Azure DevOps, Obsidian), link hover tooltip with
   Ctrl+click to open, session restore of open tabs, a LICENSE file.

## Map of the code

- `src/shared/ipc.ts` — the IPC contract; start here for anything crossing main/renderer.
- `src/main/` — `index.ts` (lifecycle, close flow), `menu.ts`, `files.ts`, `recovery.ts`,
  `export.ts`, `protocol.ts`, `context-menu.ts`, `recent.ts`, `window-state.ts`.
- `src/renderer/src/app.ts` — controller: tabs, commands, shortcuts, autosave, recovery.
- `src/renderer/src/document-tab.ts` — one document: editor, path, dirty state, image resolution.
- `src/renderer/src/editor/` — `schema.ts` (the model), `create-editor.ts` (paste/drop/keys,
  `loadMarkdown` keeps node identity), `find-replace.ts`, `paste-clean.ts`.
- `src/renderer/src/markdown/` — `parse.ts`, `serialize.ts` (read DECISIONS "Round-trip").
- `src/renderer/src/ui/` — `ribbon.ts` (buttons declared as data), `panels.ts`, `dom.ts`.
- `scripts/smoke-electron.mjs` — end-to-end test driving the real app with playwright-core.
