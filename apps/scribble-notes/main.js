// Scribble Notes - main process.
// Each note is its own frameless window. A note can be shown in three modes:
//   window : normal resizable window with a taskbar button
//   sticky : small note, no taskbar button, optionally always on top
//   side   : docked to the left/right edge of the screen, full height, always on top
// The app keeps running in the system tray when all notes are closed.

const {
  app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen, globalShortcut, dialog,
} = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

app.setAppUserModelId('local.scribble-notes');

const windows = new Map(); // noteId -> BrowserWindow
const store = { notes: {}, settings: {} };
let tray = null;
let appIcon = null;
let quitting = false;

// ---------- storage ----------
const storeFile = () => path.join(app.getPath('userData'), 'notes.json');

function loadStore() {
  try {
    const data = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
    store.notes = data.notes && typeof data.notes === 'object' ? data.notes : {};
    store.settings = data.settings && typeof data.settings === 'object' ? data.settings : {};
  } catch {
    // First run or unreadable file: start empty.
  }
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
function saveNow() {
  clearTimeout(saveTimer);
  try {
    fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
    const tmp = storeFile() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store));
    fs.renameSync(tmp, storeFile());
  } catch (err) {
    console.error('Could not save notes:', err);
  }
}

// ---------- icon (drawn in code so no image files are needed) ----------
function makeIcon(s) {
  const buf = Buffer.alloc(s * s * 4, 0); // BGRA
  const set = (x, y, r, g, b) => {
    if (x < 0 || y < 0 || x >= s || y >= s) return;
    const i = (y * s + x) * 4;
    buf[i] = b; buf[i + 1] = g; buf[i + 2] = r; buf[i + 3] = 255;
  };
  const k = s / 32;
  const fold = Math.round(9 * k);
  const x0 = Math.round(3 * k), x1 = Math.round(28 * k), y0 = Math.round(3 * k), y1 = Math.round(28 * k);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - (x1 - fold), dy = y - (y1 - fold);
      if (dx >= 0 && dy >= 0) {
        if (dx + dy > fold) continue; // cut-off corner
        if (dx + dy === fold) { set(x, y, 160, 120, 10); continue; }
        set(x, y, 230, 175, 40); // folded flap
        continue;
      }
      const edge = x === x0 || x === x1 || y === y0 || y === y1;
      if (edge) set(x, y, 196, 150, 20);
      else set(x, y, 255, 216, 77);
    }
  }
  const t = Math.max(1, Math.round(1.6 * k));
  for (let x = Math.round(7 * k); x <= Math.round(22 * k); x++) {
    const y = Math.round((11 + Math.sin(x / k / 2.2) * 2.2) * k);
    for (let i = 0; i < t; i++) set(x, y + i, 37, 99, 235);
  }
  for (const [ly, end] of [[17, 21], [21, 15]]) {
    for (let x = Math.round(7 * k); x <= Math.round(end * k); x++) {
      for (let i = 0; i < Math.max(1, Math.round(1.2 * k)); i++) set(x, Math.round(ly * k) + i, 120, 90, 20);
    }
  }
  return nativeImage.createFromBitmap(buf, { width: s, height: s });
}

// ---------- geometry helpers ----------
function isVisible(b) {
  if (!b || typeof b.x !== 'number') return false;
  return screen.getAllDisplays().some((d) => {
    const w = d.workArea;
    return b.x < w.x + w.width - 40 && b.x + b.width > w.x + 40 && b.y >= w.y - 10 && b.y < w.y + w.height - 40;
  });
}

function defaultBounds(mode) {
  const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const c = (windows.size % 8) * 28;
  if (mode === 'sticky') {
    const w = 300, h = 300;
    return { x: wa.x + wa.width - w - 60 - c, y: wa.y + 60 + c, width: w, height: h };
  }
  const w = 560, h = 640;
  return {
    x: Math.round(wa.x + (wa.width - w) / 2 + c),
    y: Math.round(wa.y + (wa.height - h) / 2 + c),
    width: w,
    height: h,
  };
}

function sideBounds(win, n) {
  const display = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
  const wa = display.workArea;
  const width = Math.min(Math.max(n.sideWidth || 380, 240), Math.round(wa.width * 0.6));
  const x = n.dockSide === 'left' ? wa.x : wa.x + wa.width - width;
  return { x, y: wa.y, width, height: wa.height };
}

// ---------- notes ----------
function noteLabel(n) {
  const t = (n.title || '').trim() || (n.text || '').split('\n').find((l) => l.trim()) || 'Untitled note';
  return t.length > 40 ? t.slice(0, 40) + '…' : t;
}

function createNote(mode = 'window', fromWin = null) {
  const id = crypto.randomUUID();
  let last = null;
  if (fromWin) {
    for (const [nid, w] of windows) if (w === fromWin) last = store.notes[nid];
  }
  store.notes[id] = {
    id,
    title: '',
    text: '',
    strokes: [],
    bg: last ? last.bg : '#fff3a3',
    paper: last ? last.paper : 'lined',
    mode,
    dockSide: 'right',
    pinned: mode !== 'window',
    toolbar: mode !== 'sticky',
    open: true,
    bounds: {},
    created: Date.now(),
    updated: Date.now(),
  };
  save();
  openNote(id);
  refreshTray();
  return id;
}

function sendState(win, n) {
  if (!win || win.isDestroyed()) return;
  win.webContents.send('note:state', {
    mode: n.mode, pinned: n.pinned, dockSide: n.dockSide, toolbar: n.toolbar,
  });
}

let snapping = false;
let snapTimer = null;
function applyMode(win, n) {
  snapping = true;
  if (n.mode === 'side') {
    win.setSkipTaskbar(true);
    win.setMaximizable(false);
    win.setBounds(sideBounds(win, n));
    win.setAlwaysOnTop(true, 'floating');
  } else {
    win.setSkipTaskbar(n.mode === 'sticky');
    win.setMaximizable(n.mode === 'window');
    const saved = n.bounds && n.bounds[n.mode];
    win.setBounds(isVisible(saved) ? saved : defaultBounds(n.mode));
    win.setAlwaysOnTop(!!n.pinned, 'floating');
  }
  clearTimeout(snapTimer);
  snapTimer = setTimeout(() => { snapping = false; }, 200);
  sendState(win, n);
}

function rememberBounds(win, n) {
  if (snapping || win.isDestroyed() || win.isMaximized() || win.isMinimized()) return;
  if (n.mode === 'window' || n.mode === 'sticky') {
    n.bounds = n.bounds || {};
    n.bounds[n.mode] = win.getBounds();
    save();
  }
}

function openNote(id) {
  const n = store.notes[id];
  if (!n) return null;
  let win = windows.get(id);
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return win;
  }
  n.open = true;
  const saved = n.bounds && n.bounds[n.mode];
  const b = n.mode === 'side' ? sideBounds(null, n) : (isVisible(saved) ? saved : defaultBounds(n.mode));
  win = new BrowserWindow({
    ...b,
    show: false,
    frame: false,
    minWidth: 220,
    minHeight: 160,
    backgroundColor: n.bg || '#fff3a3',
    icon: appIcon,
    title: noteLabel(n),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  windows.set(id, win);
  win.loadFile(path.join(__dirname, 'note.html'), { query: { id } });
  win.once('ready-to-show', () => {
    applyMode(win, n);
    win.show();
  });

  win.on('moved', () => {
    if (n.mode === 'side' && !snapping) {
      // Dragging a docked note re-docks it to the nearest edge of the screen it is on.
      const wb = win.getBounds();
      const wa = screen.getDisplayMatching(wb).workArea;
      n.dockSide = wb.x + wb.width / 2 < wa.x + wa.width / 2 ? 'left' : 'right';
      applyMode(win, n);
      save();
    } else {
      rememberBounds(win, n);
    }
  });
  win.on('resized', () => {
    if (n.mode === 'side' && !snapping) {
      n.sideWidth = win.getBounds().width;
      applyMode(win, n);
      save();
    } else {
      rememberBounds(win, n);
    }
  });
  win.on('close', () => {
    if (!quitting && store.notes[id]) {
      store.notes[id].open = false;
      save();
    }
  });
  win.on('closed', () => {
    windows.delete(id);
    refreshTray();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  return win;
}

function noteForSender(e, id) {
  const n = store.notes[id];
  const win = windows.get(id);
  if (!n || !win || win.isDestroyed() || win.webContents !== e.sender) return null;
  return { n, win };
}

// ---------- tray ----------
function showAll() {
  const open = Object.values(store.notes).filter((n) => n.open);
  if (open.length === 0) {
    const recent = Object.values(store.notes).sort((a, b) => b.updated - a.updated)[0];
    if (recent) openNote(recent.id);
    else createNote('window');
    return;
  }
  for (const n of open) openNote(n.id);
}

function hideAll() {
  for (const w of windows.values()) if (!w.isDestroyed()) w.hide();
}

function toggleAll() {
  const anyVisible = [...windows.values()].some((w) => !w.isDestroyed() && w.isVisible());
  if (anyVisible) hideAll();
  else showAll();
}

function loginSettingsArgs() {
  return app.isPackaged ? {} : { path: process.execPath, args: [path.resolve(app.getAppPath())] };
}

let trayTimer = null;
function refreshTray() {
  clearTimeout(trayTimer);
  trayTimer = setTimeout(buildTrayMenu, 150);
}

function buildTrayMenu() {
  if (!tray) return;
  const notes = Object.values(store.notes).sort((a, b) => b.updated - a.updated);
  const noteItems = notes.length
    ? notes.slice(0, 30).map((n) => ({
      label: noteLabel(n),
      type: 'checkbox',
      checked: windows.has(n.id),
      click: () => {
        if (windows.has(n.id)) windows.get(n.id).close();
        else openNote(n.id);
      },
    }))
    : [{ label: '(no notes yet)', enabled: false }];
  const login = app.getLoginItemSettings(loginSettingsArgs());
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'New note (window)', click: () => createNote('window') },
    { label: 'New sticky note   Ctrl+Alt+N', click: () => createNote('sticky') },
    { label: 'New side-docked note', click: () => createNote('side') },
    { type: 'separator' },
    { label: 'Notes', submenu: noteItems },
    { label: 'Show all notes', click: showAll },
    { label: 'Hide all notes   Ctrl+Alt+M', click: hideAll },
    { type: 'separator' },
    {
      label: 'Start with Windows',
      type: 'checkbox',
      checked: login.openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, ...loginSettingsArgs() }),
    },
    { type: 'separator' },
    { label: 'Quit Scribble Notes', click: () => { quitting = true; app.quit(); } },
  ]));
}

// ---------- IPC ----------
const ALLOWED = {
  title: (v) => typeof v === 'string' && v.length < 500,
  text: (v) => typeof v === 'string' && v.length < 5_000_000,
  strokes: (v) => Array.isArray(v),
  bg: (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v),
  paper: (v) => ['blank', 'lined', 'striped', 'grid', 'dots', 'notebook'].includes(v),
  pen: (v) => typeof v === 'object' && v !== null,
};

ipcMain.handle('note:get', (e, id) => {
  const r = noteForSender(e, id);
  return r ? r.n : null;
});

ipcMain.on('note:update', (e, id, patch) => {
  const r = noteForSender(e, id);
  if (!r || !patch || typeof patch !== 'object') return;
  for (const [k, v] of Object.entries(patch)) {
    if (ALLOWED[k] && ALLOWED[k](v)) r.n[k] = v;
  }
  r.n.updated = Date.now();
  if (patch.bg && ALLOWED.bg(patch.bg)) r.win.setBackgroundColor(r.n.bg);
  if ('title' in patch || 'text' in patch) {
    r.win.setTitle(noteLabel(r.n));
    refreshTray();
  }
  save();
});

ipcMain.on('note:setMode', (e, id, mode, dockSide) => {
  const r = noteForSender(e, id);
  if (!r || !['window', 'sticky', 'side'].includes(mode)) return;
  if (r.win.isMaximized()) r.win.unmaximize();
  rememberBounds(r.win, r.n);
  if (mode === 'side') {
    r.n.pinned = true;
    if (dockSide === 'left' || dockSide === 'right') r.n.dockSide = dockSide;
  }
  if (mode === 'sticky' && r.n.mode !== 'sticky') r.n.toolbar = false;
  if (mode !== 'sticky' && r.n.mode === 'sticky') r.n.toolbar = true;
  r.n.mode = mode;
  applyMode(r.win, r.n);
  save();
});

ipcMain.on('note:togglePin', (e, id) => {
  const r = noteForSender(e, id);
  if (!r) return;
  r.n.pinned = !r.n.pinned;
  r.win.setAlwaysOnTop(r.n.pinned, 'floating');
  sendState(r.win, r.n);
  save();
});

ipcMain.on('note:toggleToolbar', (e, id) => {
  const r = noteForSender(e, id);
  if (!r) return;
  r.n.toolbar = !r.n.toolbar;
  sendState(r.win, r.n);
  save();
});

ipcMain.on('note:new', (e, mode) => {
  const from = BrowserWindow.fromWebContents(e.sender);
  createNote(['window', 'sticky', 'side'].includes(mode) ? mode : 'window', from);
});

ipcMain.on('win:minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
ipcMain.on('win:close', (e) => BrowserWindow.fromWebContents(e.sender)?.close());

ipcMain.handle('note:delete', async (e, id) => {
  const r = noteForSender(e, id);
  if (!r) return false;
  const { response } = await dialog.showMessageBox(r.win, {
    type: 'warning',
    buttons: ['Delete', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Delete note',
    message: `Delete "${noteLabel(r.n)}"?`,
    detail: 'The text and drawing in this note will be removed. This cannot be undone.',
  });
  if (response !== 0) return false;
  delete store.notes[id];
  saveNow();
  r.win.destroy();
  refreshTray();
  return true;
});

// ---------- app lifecycle ----------
app.on('second-instance', showAll);
app.on('window-all-closed', () => { /* keep running in the tray */ });
app.on('before-quit', () => { quitting = true; saveNow(); });
app.on('will-quit', () => globalShortcut.unregisterAll());

app.whenReady().then(() => {
  loadStore();
  // icon.ico holds 16-256px images; fall back to the code-drawn icon if it is missing.
  const icoPath = path.join(__dirname, 'icon.ico');
  const ico = fs.existsSync(icoPath) ? nativeImage.createFromPath(icoPath) : null;
  appIcon = ico && !ico.isEmpty() ? ico : makeIcon(32);
  tray = new Tray(ico && !ico.isEmpty() ? icoPath : makeIcon(32));
  tray.setToolTip('Scribble Notes');
  tray.on('click', toggleAll);
  buildTrayMenu();

  globalShortcut.register('Control+Alt+N', () => createNote('sticky'));
  globalShortcut.register('Control+Alt+M', toggleAll);

  const all = Object.values(store.notes);
  const open = all.filter((n) => n.open);
  if (all.length === 0) createNote('window');
  else if (open.length === 0) showAll();
  else open.forEach((n) => openNote(n.id));

  screen.on('display-metrics-changed', () => {
    for (const [id, w] of windows) {
      const n = store.notes[id];
      if (n && n.mode === 'side' && !w.isDestroyed()) applyMode(w, n);
    }
  });
});
