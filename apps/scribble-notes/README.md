# Scribble Notes

Notepad with drawing for Windows. Each note can be a normal window, a sticky note, or a panel docked to the side of the screen. The app keeps running in the system tray.

## Run

Double-click the **Scribble Notes** shortcut on the Desktop (or `Scribble Notes.lnk` in this folder).

If the folder moves, recreate the shortcut: target `node_modules\electron\dist\electron.exe`, argument = this folder's path in quotes, icon `icon.ico`.

First-time setup on a new PC (needs Node.js):

```
npm install
node node_modules/electron/install.js
```

The second command downloads the Electron runtime if npm skipped it.

## Use

- Title bar buttons: new note, Window / Sticky / Side-dock mode, keep on top, show/hide toolbar, minimize, close.
- Toolbar: Type, Pen, Highlighter, Eraser, pen colors (first dot is auto black/white ink), custom color, size, undo, redo, clear drawing.
- Palette button: background color (18 presets + custom), paper (Blank, Lined, Striped, Grid, Dots, Notebook), dock side, delete note.
- Drag a side-docked note to the other half of the screen to dock it there. Drag its inner edge to change width.
- Closing a note keeps it. Reopen it from the tray icon menu > Notes.
- Tray menu: new notes, show/hide all, Start with Windows, Quit.

## Shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+Alt+N | New sticky note (works anywhere) |
| Ctrl+Alt+M | Show/hide all notes (works anywhere) |
| Ctrl+N / Ctrl+Shift+N | New note / new sticky note |
| P, H, E, T | Pen, highlighter, eraser, type (when not typing) |
| Esc | Back to typing |
| Ctrl+Z / Ctrl+Y | Undo / redo drawing |

Notes are saved automatically to `%APPDATA%\scribble-notes\notes.json`.
