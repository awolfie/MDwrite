# Changelog

The release workflow copies the section for each version to the top of its GitHub release notes, which is
the page MDwrite's "What's new" button opens after an update.

## 0.5.1

- **Pictures and links that start with `/`** (such as `![Logo](/resources/logo.png)`) now work in documents inside a git repository: they start from the repository's top folder, as on GitHub. Before, MDwrite looked for them at the top of the disk. This covers printing, PDF and HTML export too.

## 0.5.0

- **Checkboxes in tables:** a table cell that starts with `[ ]` or `[x]` shows a checkbox you can click. Type `[ ] ` or `[x] ` at the start of a cell, or use **Checklist** there. It is saved as `[ ]` / `[x]` (GitHub shows that as text), and exported HTML and PDF show checkboxes.
- Cells that earlier versions saved as `- [x]` show as checkboxes too, and are saved as `[x]` once the table is edited.
- Typing `- `, `1. `, `# `, `> ` or `---` in a table cell no longer makes a list, heading or quote that turned back into plain text after saving.

## 0.4.0

- **About MDwrite**, on **File > Info** and in the Help menu (press Alt to show the menu bar), shows the version and MDwrite's license, and lists the open-source packages MDwrite is built with, each with its license.
- MDwrite takes about 38 MB less disk space once installed: it no longer includes a graphics library that the app never uses.

## 0.3.1

- **Find** now scrolls to each match and shows it in the middle of the window, as far as the start and end of the document allow. Before, matches were highlighted but the window stayed where it was.

## 0.3.0

- **Changes by other programs:** when an open file is changed on disk (by another editor, git, a sync tool…), MDwrite offers to reload it. If you also have unsaved changes, you can compare the two versions line by line, keep yours, load theirs, or save yours as a copy first. Saving never silently overwrites someone else's change, and AutoSave waits. Reloading can be undone with Ctrl+Z.
- **File > Reload from Disk** reloads a document on demand.
- If a file you have open is deleted or moved, your text stays open and is marked unsaved.
- **Print preview:** File > Print (Ctrl+P) now shows your pages as they'll print, like Word, with paper size (Letter, A4, Legal) and orientation. PDF export uses the same settings.
- Display equations no longer print with scroll arrows beside them.

## 0.2.0

**GitHub features**
- **Alerts:** `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` and `[!CAUTION]` show as coloured callouts. Add one from Insert > Alert, or type `[!NOTE]` and a space.
- **Footnotes:** `[^1]` with the note at the end. Insert > Footnote (Ctrl+Alt+F) adds one, and double-clicking a reference jumps to its note.
- **Math:** `$x^2$` inline and `$$ … $$` or ```` ```math ```` blocks, drawn as equations. Insert > Equation, or type `$x^2$`.
- **Mermaid diagrams:** ```` ```mermaid ```` blocks are drawn as diagrams. Insert > Diagram adds a starter flowchart.
- **HTML shown the way GitHub shows it:** a `<br>` on its own line is an empty line, and `<details>`, `<img width>` and centred paragraphs display properly. Subscript, superscript and `<kbd>` keys are formatting with buttons on the Home tab.
- Exported HTML and PDF include all of the above.

**Pictures**
- Crop, rotate 90°, resize (drag a corner or use Size), Reset Picture and alt text, on the new Picture Format tab. The original file is never changed.
- Resizing keeps the full-resolution picture, so screenshots stay sharp. A resized picture is saved as `<img src="…" width="…">`, as on GitHub.

**Working with documents**
- **Navigation Pane** (View > Navigation Pane): click a heading to jump to it.
- **Ctrl+click a link** to follow it: web links open in your browser, `#heading` links jump to the heading, and links to other Markdown files open them.
- **Pasting Markdown from Visual Studio, VS Code and other code editors** now pastes formatted text instead of one big code block.
- The **Paste** button on the ribbon works.
- Saving no longer adds unnecessary backslashes to text you edit: "2 * 3", `snake_case`, `[[links]]` and "$5" stay as typed.

**Updating:** run the new installer over the old one. Your settings, recent files and pinned icons are kept. After an update, MDwrite shows a one-time note linking to these release notes.

## 0.1.0

First release: Word-style WYSIWYG Markdown editing with a ribbon, tabs, find and replace, tables, checklists, pictures, spell check, dark mode, autosave and crash recovery, paste from Word and web pages, and export to PDF and HTML.
