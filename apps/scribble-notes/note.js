// Scribble Notes - one note window: text on paper plus a drawing layer.
// Drawings are stored as vector strokes in "paper" coordinates (y includes the
// scroll offset), so they scroll with the text and survive window resizes.

const api = window.noteAPI;
const id = new URLSearchParams(location.search).get('id');
const $ = (s) => document.querySelector(s);

const ta = $('#text');
const wrap = $('#wrap');
const base = $('#base');
const live = $('#live');
const bctx = base.getContext('2d');
const lctx = live.getContext('2d');

const BG_SWATCHES = [
  '#fff3a3', '#ffd6a5', '#ffc6d9', '#e4c1f9', '#c7d2fe', '#a5d8ff',
  '#b9fbc0', '#d8f3dc', '#fefae0', '#ffffff', '#e5e7eb', '#9ca3af',
  '#1f2937', '#0f172a', '#1e3a5f', '#14532d', '#4c1d95', '#7f1d1d',
];
// 'ink' = automatic: dark on light paper, light on dark paper.
const PEN_SWATCHES = ['ink', '#2563eb', '#dc2626', '#16a34a', '#f59e0b', '#9333ea', '#ffffff'];
const PAPERS = [
  ['blank', 'Blank'], ['lined', 'Lined'], ['striped', 'Striped'],
  ['grid', 'Grid'], ['dots', 'Dots'], ['notebook', 'Notebook'],
];

let note = null;
let tool = 'type';
let pen = { color: 'ink', size: 3 };
let inkColor = '#1f2937';
let redoStack = [];
let current = null;
let dpr = window.devicePixelRatio || 1;
let state = { mode: 'window', pinned: false, dockSide: 'right', toolbar: true };

// ---------- helpers ----------
function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(t); fn(...a); };
  return d;
}

function update(patch) {
  Object.assign(note, patch);
  api.update(id, patch);
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

// ---------- background + paper ----------
function applyBg(hex) {
  const root = document.documentElement.style;
  const dark = luminance(hex) < 0.22;
  root.setProperty('--bg', hex);
  inkColor = dark ? '#f1f5f9' : '#1f2937';
  root.setProperty('--ink', inkColor);
  const inkBtn = document.querySelector('#penColors .dotbtn[data-c="ink"]');
  if (inkBtn) inkBtn.style.background = inkColor;
  renderBase();
  root.setProperty('--line', dark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.13)');
  root.setProperty('--stripe', dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)');
  root.setProperty('--dot', dark ? 'rgba(255,255,255,0.32)' : 'rgba(0,0,0,0.28)');
  root.setProperty('--margin', dark ? 'rgba(248,113,113,0.5)' : 'rgba(220,38,38,0.38)');
  $('#bgCustom').value = hex;
  document.querySelectorAll('#bgSwatches .dotbtn').forEach((b) => b.classList.toggle('on', b.dataset.c === hex));
}

function applyPaper(p) {
  PAPERS.forEach(([k]) => ta.classList.remove('paper-' + k));
  ta.classList.add('paper-' + p);
  document.querySelectorAll('.paper-opt').forEach((b) => b.classList.toggle('on', b.dataset.p === p));
}

function buildPopover() {
  const sw = $('#bgSwatches');
  for (const c of BG_SWATCHES) {
    const b = document.createElement('button');
    b.className = 'dotbtn';
    b.style.background = c;
    b.dataset.c = c;
    b.title = c;
    b.onclick = () => { applyBg(c); update({ bg: c }); };
    sw.appendChild(b);
  }
  $('#bgCustom').addEventListener('input', (e) => { applyBg(e.target.value); saveBg(e.target.value); });

  const papers = $('#papers');
  for (const [k, label] of PAPERS) {
    const b = document.createElement('button');
    b.className = 'paper-opt';
    b.dataset.p = k;
    b.innerHTML = `<span class="sw paper-${k}"></span><span class="lbl">${label}</span>`;
    b.onclick = () => { applyPaper(k); update({ paper: k }); };
    papers.appendChild(b);
  }

  document.querySelectorAll('[data-dock]').forEach((b) => {
    b.onclick = () => api.setMode(id, 'side', b.dataset.dock);
  });
  $('#btnNewSticky').onclick = () => { closePopover(); api.newNote('sticky'); };
  $('#btnDelete').onclick = async () => { closePopover(); await api.remove(id); };
}
const saveBg = debounce((c) => update({ bg: c }), 200);

function openPopover() {
  const pop = $('#paperPop');
  const r = $('#btnPaper').getBoundingClientRect();
  pop.hidden = false;
  pop.style.top = (r.bottom + 6) + 'px';
  pop.style.right = Math.max(6, window.innerWidth - r.right) + 'px';
  $('#btnPaper').classList.add('on');
}
function closePopover() {
  $('#paperPop').hidden = true;
  $('#btnPaper').classList.remove('on');
}

// ---------- pen ----------
function buildPenColors() {
  const box = $('#penColors');
  for (const c of PEN_SWATCHES) {
    const b = document.createElement('button');
    b.className = 'dotbtn';
    b.style.background = c === 'ink' ? inkColor : c;
    b.dataset.c = c;
    b.title = c === 'ink' ? 'Ink (auto black/white)' : c;
    b.onclick = () => setPenColor(c);
    box.appendChild(b);
  }
  $('#penCustom').addEventListener('input', (e) => setPenColor(e.target.value));
  $('#size').addEventListener('input', (e) => {
    pen.size = +e.target.value;
    savePen();
  });
}
const savePen = debounce(() => update({ pen: { ...pen } }), 300);

function setPenColor(c) {
  pen.color = c;
  if (c !== 'ink') $('#penCustom').value = c;
  document.querySelectorAll('#penColors .dotbtn').forEach((b) => b.classList.toggle('on', b.dataset.c === c));
  if (tool === 'type' || tool === 'eraser') setTool('pen');
  savePen();
}

function setTool(t) {
  tool = t;
  document.body.classList.remove('tool-type', 'tool-pen', 'tool-hl', 'tool-eraser');
  document.body.classList.add('tool-' + t);
  document.querySelectorAll('#toolSeg .ib').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  if (t === 'type') ta.focus();
  fitHeight();
}

// ---------- drawing ----------
function strokes() { return note.strokes; }

function resizeCanvas() {
  dpr = window.devicePixelRatio || 1;
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  for (const c of [base, live]) {
    c.width = Math.max(1, Math.round(w * dpr));
    c.height = Math.max(1, Math.round(h * dpr));
    c.style.width = w + 'px';
    c.style.height = h + 'px';
  }
  renderBase();
}

function drawStroke(ctx, s) {
  const p = s.p;
  if (!p || p.length < 2) return;
  ctx.save();
  ctx.globalCompositeOperation = s.t === 'eraser' ? 'destination-out' : 'source-over';
  ctx.globalAlpha = s.t === 'hl' ? 0.35 : 1;
  const color = s.c === 'ink' ? inkColor : s.c;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = s.w;
  ctx.lineCap = s.t === 'hl' ? 'butt' : 'round';
  ctx.lineJoin = 'round';
  if (p.length === 2) {
    ctx.beginPath();
    if (s.t === 'hl') ctx.rect(p[0] - s.w / 4, p[1] - s.w / 2, s.w / 2, s.w);
    else ctx.arc(p[0], p[1], s.w / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length - 2; i += 2) {
      const mx = (p[i] + p[i + 2]) / 2;
      const my = (p[i + 1] + p[i + 3]) / 2;
      ctx.quadraticCurveTo(p[i], p[i + 1], mx, my);
    }
    ctx.lineTo(p[p.length - 2], p[p.length - 1]);
    ctx.stroke();
  }
  ctx.restore();
}

function setView(ctx) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, -ta.scrollTop * dpr);
}

function renderBase(extra) {
  if (!note) return;
  setView(bctx);
  for (const s of strokes()) drawStroke(bctx, s);
  if (extra) drawStroke(bctx, extra);
}

let frameQueued = false;
function frame() {
  if (frameQueued) return;
  frameQueued = true;
  requestAnimationFrame(() => {
    frameQueued = false;
    if (!current) return;
    if (current.t === 'eraser') {
      renderBase(current);
    } else {
      setView(lctx);
      drawStroke(lctx, current);
    }
  });
}

const r1 = (v) => Math.round(v * 10) / 10;

live.addEventListener('pointerdown', (e) => {
  if (tool === 'type' || e.button !== 0) return;
  closePopover();
  live.setPointerCapture(e.pointerId);
  const big = tool === 'hl' || tool === 'eraser';
  current = {
    t: tool,
    c: tool === 'eraser' ? '#000000' : pen.color,
    w: big ? Math.max(8, pen.size * 4) : pen.size,
    p: [r1(e.offsetX), r1(e.offsetY + ta.scrollTop)],
  };
  frame();
});

live.addEventListener('pointermove', (e) => {
  if (!current) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of evs.length ? evs : [e]) {
    current.p.push(r1(ev.offsetX), r1(ev.offsetY + ta.scrollTop));
  }
  frame();
});

function endStroke() {
  if (!current) return;
  note.strokes.push(current);
  current = null;
  redoStack = [];
  lctx.setTransform(1, 0, 0, 1, 0, 0);
  lctx.clearRect(0, 0, live.width, live.height);
  renderBase();
  update({ strokes: note.strokes });
  fitHeight();
}
live.addEventListener('pointerup', endStroke);
live.addEventListener('pointercancel', endStroke);
live.addEventListener('lostpointercapture', endStroke);

live.addEventListener('wheel', (e) => { ta.scrollTop += e.deltaY; }, { passive: true });

let scrollQueued = false;
ta.addEventListener('scroll', () => {
  if (scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => { scrollQueued = false; renderBase(); });
});

function undo() {
  if (!note.strokes.length) return;
  redoStack.push(note.strokes.pop());
  renderBase();
  update({ strokes: note.strokes });
}
function redo() {
  if (!redoStack.length) return;
  note.strokes.push(redoStack.pop());
  renderBase();
  update({ strokes: note.strokes });
}
function clearDrawing() {
  if (!note.strokes.length) return;
  if (!confirm('Clear all drawing in this note? The text stays.')) return;
  note.strokes = [];
  redoStack = [];
  renderBase();
  update({ strokes: [] });
  fitHeight();
}

// Grow the scrollable paper so drawings below the text stay reachable,
// and give extra room below while a drawing tool is active.
function fitHeight() {
  if (!note) return;
  const st = ta.scrollTop;
  ta.style.paddingBottom = '16px';
  const textH = ta.scrollHeight;
  let maxY = 0;
  for (const s of note.strokes) {
    for (let i = 1; i < s.p.length; i += 2) if (s.p[i] > maxY) maxY = s.p[i];
  }
  const extra = tool === 'type' ? 40 : Math.round(ta.clientHeight * 0.6);
  const need = Math.max(maxY + extra, tool === 'type' ? 0 : ta.clientHeight + extra);
  const pad = Math.max(16, Math.ceil(need - textH + 16));
  ta.style.paddingBottom = pad + 'px';
  ta.scrollTop = st;
}

// ---------- window state ----------
function applyState(s) {
  state = { ...state, ...s };
  document.body.classList.remove('mode-window', 'mode-sticky', 'mode-side');
  document.body.classList.add('mode-' + state.mode);
  document.body.classList.toggle('no-toolbar', !state.toolbar);
  document.querySelectorAll('#modeSeg .ib').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
  document.querySelectorAll('[data-dock]').forEach((b) => b.classList.toggle('on', b.dataset.dock === state.dockSide));
  $('#btnPin').classList.toggle('on', !!state.pinned);
  $('#btnPin').title = state.pinned ? 'Keep on top: on' : 'Keep on top: off';
  $('#btnTools').classList.toggle('on', !!state.toolbar);
  if (!state.toolbar) closePopover();
  requestAnimationFrame(resizeCanvas);
}

// ---------- wiring ----------
function wire() {
  const saveText = debounce(() => update({ text: ta.value }), 250);
  ta.addEventListener('input', () => { saveText(); fitHeight(); });
  const saveTitle = debounce(() => update({ title: $('#title').value }), 300);
  $('#title').addEventListener('input', saveTitle);
  $('#title').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ta.focus(); } });
  window.addEventListener('beforeunload', () => { saveText.flush(); saveTitle.flush(); });

  document.querySelectorAll('#toolSeg .ib').forEach((b) => { b.onclick = () => setTool(b.dataset.tool); });
  document.querySelectorAll('#modeSeg .ib').forEach((b) => { b.onclick = () => api.setMode(id, b.dataset.mode); });
  $('#btnPin').onclick = () => api.togglePin(id);
  $('#btnTools').onclick = () => api.toggleToolbar(id);
  $('#btnNew').onclick = () => api.newNote('window');
  $('#btnMin').onclick = () => api.minimize();
  $('#btnClose').onclick = () => { saveText.flush(); saveTitle.flush(); api.close(); };
  $('#btnUndo').onclick = undo;
  $('#btnRedo').onclick = redo;
  $('#btnClear').onclick = clearDrawing;
  $('#btnPaper').onclick = (e) => { e.stopPropagation(); $('#paperPop').hidden ? openPopover() : closePopover(); };
  $('#paperPop').addEventListener('pointerdown', (e) => e.stopPropagation());
  document.addEventListener('pointerdown', closePopover);

  document.addEventListener('keydown', (e) => {
    const inText = e.target === ta || e.target === $('#title');
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'n') { e.preventDefault(); api.newNote(e.shiftKey ? 'sticky' : 'window'); return; }
    if (e.key === 'Escape') { closePopover(); if (tool !== 'type') setTool('type'); return; }
    if (tool !== 'type' && e.ctrlKey && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (tool !== 'type' && e.ctrlKey && k === 'y') { e.preventDefault(); redo(); return; }
    if (!inText && !e.ctrlKey && !e.altKey) {
      if (k === 'p') setTool('pen');
      else if (k === 'h') setTool('hl');
      else if (k === 'e') setTool('eraser');
      else if (k === 't') setTool('type');
    }
  });

  new ResizeObserver(() => { resizeCanvas(); fitHeight(); }).observe(wrap);
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', resizeCanvas);

  api.onState(applyState);
}

async function init() {
  note = await api.get(id);
  if (!note) { document.body.textContent = 'Note not found.'; return; }
  note.strokes = Array.isArray(note.strokes) ? note.strokes : [];
  if (note.pen && typeof note.pen.color === 'string') pen = { ...pen, ...note.pen };

  buildPopover();
  buildPenColors();
  wire();

  ta.value = note.text || '';
  $('#title').value = note.title || '';
  $('#size').value = pen.size;
  setPenColorSilently(pen.color);
  applyBg(note.bg || '#fff3a3');
  applyPaper(note.paper || 'lined');
  applyState({ mode: note.mode, pinned: note.pinned, dockSide: note.dockSide, toolbar: note.toolbar !== false });
  setTool('type');
  resizeCanvas();
  fitHeight();
}

function setPenColorSilently(c) {
  pen.color = c;
  if (c !== 'ink') $('#penCustom').value = c;
  document.querySelectorAll('#penColors .dotbtn').forEach((b) => b.classList.toggle('on', b.dataset.c === c));
}

init();
