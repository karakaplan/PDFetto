import { $, $$, el, esc, go, back, guard, onLeave, toast, busy, busyText, ask, confirmDlg, dialog, openLayer, clamp } from './ui.js';
import { DB, loadPdfjs, loadPdfLib, PL, saveEdited, pdfjsLib, canvasBytes, closePdf } from './core.js';
import { icon } from './icons.js';

const COLORS = { pen: ['#111111', '#1a56db', '#d62828', '#1f8a3a'], hl: ['#ffe14d', '#8df07a', '#ff9ec7', '#7fd6ff'] };
const WIDTHS = { pen: [0.0025, 0.005, 0.009], hl: [0.014, 0.024, 0.038] };
const A = {
  meta: null, bytes: null, doc: null, n: 0, i: 0, st: new Map(), undo: [], dirty: false,
  tool: 'pen', color: { pen: COLORS.pen[1], hl: COLORS.hl[0] }, wi: { pen: 1, hl: 1 },
  W: 0, H: 0, z: 1, page: null, task: null, sel: null, gen: 0,
};
const stage = () => $('#a-stage');
const pageEl = () => $('#a-page');
let hlCanvas;

export async function openAnnotate(id, startPage = 1) {
  const meta = await DB.get(id);
  if (!meta) return;
  Object.assign(A, { meta, st: new Map(), undo: [], dirty: false, sel: null, z: 1 });
  $('#a-title').textContent = meta.name;
  go('annotate');
  busy('Açılıyor…');
  try {
    A.bytes = await DB.bytes(id);
    A.doc = await loadPdfjs(A.bytes, id);
    A.n = A.doc.numPages;
    A.i = clamp(startPage, 1, A.n) - 1;
    setTool(A.tool === 'sig' || A.tool === 'text' ? 'pen' : A.tool);
    await showPage();
  } catch (e) {
    toast('Açılamadı: ' + (e.message || e), 4000);
    back();
  } finally { busy(false); }
}
onLeave('annotate', () => { A.gen++; if (A.doc) { closePdf(A.doc); A.doc = null; } A.bytes = null; });
guard('annotate', async () => !A.dirty || confirmDlg('Kaydedilmedi', 'Eklediğin notlar ve imzalar silinsin mi?', 'Sil', true));

function ps(i = A.i) {
  if (!A.st.has(i)) A.st.set(i, { strokes: [], objs: [] });
  return A.st.get(i);
}
function snapshot() {
  const s = ps();
  A.undo.push({ i: A.i, data: JSON.stringify(s) });
  if (A.undo.length > 80) A.undo.shift();
  A.dirty = true;
}

/* ---------- sayfa gösterimi ---------- */
async function showPage() {
  const gen = ++A.gen;
  A.sel = null;
  const page = await A.doc.getPage(A.i + 1);
  if (gen !== A.gen) return;
  A.page = page;
  const vp1 = page.getViewport({ scale: 1 });
  const sw = stage().clientWidth - 20, sh = stage().clientHeight - 20;
  const fit = Math.min(sw / vp1.width, sh / vp1.height);
  A.W = Math.round(vp1.width * fit * A.z);
  A.H = Math.round(vp1.height * fit * A.z);
  const pe = pageEl();
  pe.style.width = A.W + 'px'; pe.style.height = A.H + 'px';
  stage().style.alignItems = A.z > 1 ? 'flex-start' : 'center';
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const c = $('#a-pdf');
  let k = A.W / vp1.width * dpr;
  if (vp1.width * vp1.height * k * k > 14e6) k = Math.sqrt(14e6 / (vp1.width * vp1.height));
  const vp = page.getViewport({ scale: k });
  if (A.task) A.task.cancel();
  const tmp = document.createElement('canvas');
  tmp.width = Math.floor(vp.width); tmp.height = Math.floor(vp.height);
  A.task = page.render({ canvasContext: tmp.getContext('2d'), viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE });
  // mürekkep katmanları
  const ink = $('#a-ink');
  if (!hlCanvas) {
    hlCanvas = document.createElement('canvas');
    hlCanvas.style.mixBlendMode = 'multiply';
    hlCanvas.style.pointerEvents = 'none';
    pe.insertBefore(hlCanvas, ink);
  }
  for (const cv of [ink, hlCanvas]) { cv.width = Math.round(A.W * dpr); cv.height = Math.round(A.H * dpr); }
  $('#a-pnum').textContent = (A.i + 1) + ' / ' + A.n;
  $('#a-prev').disabled = A.i === 0;
  $('#a-next').disabled = A.i >= A.n - 1;
  $('#a-sub').textContent = A.dirty ? 'değişiklik var' : 'sayfa ' + (A.i + 1);
  redrawInk();
  drawObjs();
  try {
    await A.task.promise;
    if (gen !== A.gen) return;
    c.width = tmp.width; c.height = tmp.height;
    c.getContext('2d').drawImage(tmp, 0, 0);
  } catch (e) { }
}

function strokePath(ctx, s, W, H) {
  const p = s.pts;
  ctx.beginPath();
  ctx.lineWidth = s.w * W;
  ctx.strokeStyle = s.color;
  ctx.lineCap = s.tool === 'hl' ? 'butt' : 'round';
  ctx.lineJoin = 'round';
  if (p.length === 1) {
    ctx.fillStyle = s.color;
    ctx.arc(p[0][0] * W, p[0][1] * H, s.w * W / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.moveTo(p[0][0] * W, p[0][1] * H);
  for (let k = 1; k < p.length - 1; k++) {
    const mx = (p[k][0] + p[k + 1][0]) / 2, my = (p[k][1] + p[k + 1][1]) / 2;
    ctx.quadraticCurveTo(p[k][0] * W, p[k][1] * H, mx * W, my * H);
  }
  const l = p[p.length - 1];
  ctx.lineTo(l[0] * W, l[1] * H);
  ctx.stroke();
}
export function paintStrokes(ctxPen, ctxHl, strokes, W, H) {
  for (const s of strokes) strokePath(s.tool === 'hl' ? ctxHl : ctxPen, s, W, H);
}
function redrawInk(extra) {
  const ink = $('#a-ink');
  const a = ink.getContext('2d'), b = hlCanvas.getContext('2d');
  a.setTransform(1, 0, 0, 1, 0, 0); b.setTransform(1, 0, 0, 1, 0, 0);
  a.clearRect(0, 0, ink.width, ink.height); b.clearRect(0, 0, ink.width, ink.height);
  const list = extra ? ps().strokes.concat([extra]) : ps().strokes;
  paintStrokes(a, b, list, ink.width, ink.height);
}

/* ---------- nesneler (metin, imza) ---------- */
function drawObjs() {
  const box = $('#a-objs');
  box.innerHTML = '';
  ps().objs.forEach(o => box.appendChild(objEl(o)));
}
function objEl(o) {
  const d = el(`<div class="obj ${o.type === 'text' ? 'txt' : 'img'} ${A.sel === o ? 'sel' : ''}">
    <button class="h del">✕</button>${o.type === 'text' ? '<button class="h ed">✎</button>' : ''}<button class="h rs">⤡</button></div>`);
  place(d, o);
  if (o.type === 'text') {
    const t = document.createElement('span');
    t.textContent = o.text;
    d.prepend(t);
  } else {
    const im = document.createElement('img');
    im.src = o.src;
    d.prepend(im);
  }
  d.addEventListener('pointerdown', e => startDrag(e, o, d, e.target.classList.contains('rs') ? 'resize' : 'move'));
  d.querySelector('.del').addEventListener('pointerdown', e => e.stopPropagation());
  d.querySelector('.del').onclick = e => {
    e.stopPropagation();
    snapshot();
    const s = ps(); s.objs.splice(s.objs.indexOf(o), 1);
    A.sel = null; drawObjs();
  };
  const ed = d.querySelector('.ed');
  if (ed) {
    ed.addEventListener('pointerdown', e => e.stopPropagation());
    ed.onclick = async e => {
      e.stopPropagation();
      const v = await ask('Metni düzenle', o.text, { multiline: true });
      if (v == null || !v.trim()) return;
      snapshot(); o.text = v; drawObjs();
    };
  }
  return d;
}
function place(d, o) {
  d.style.left = o.x * A.W + 'px';
  d.style.top = o.y * A.H + 'px';
  if (o.type === 'text') {
    d.style.fontSize = o.fs * A.W + 'px';
    d.style.color = o.color;
  } else {
    d.style.width = o.w * A.W + 'px';
    d.style.height = o.w * A.W / o.ar + 'px';
  }
}
function startDrag(e, o, d, mode) {
  if (A.tool === 'erase') return;
  e.preventDefault(); e.stopPropagation();
  if (A.sel !== o) { A.sel = o; $$('#a-objs .obj').forEach(n => n.classList.remove('sel')); d.classList.add('sel'); }
  const sx = e.clientX, sy = e.clientY;
  const o0 = { ...o };
  let moved = false;
  d.setPointerCapture(e.pointerId);
  const mv = ev => {
    const dx = (ev.clientX - sx) / A.W, dy = (ev.clientY - sy) / A.H;
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
    if (!moved) { moved = true; A.undo.push({ i: A.i, data: JSON.stringify({ ...ps(), objs: ps().objs.map(x => x === o ? o0 : x) }) }); A.dirty = true; }
    if (mode === 'move') { o.x = o0.x + dx; o.y = o0.y + dy; }
    else if (o.type === 'text') o.fs = clamp(o0.fs * (1 + dx * A.W / Math.max(40, d.offsetWidth)), 0.008, 0.3);
    else o.w = clamp(o0.w + dx, 0.04, 1);
    place(d, o);
  };
  const up = () => { d.removeEventListener('pointermove', mv); d.removeEventListener('pointerup', up); d.removeEventListener('pointercancel', up); };
  d.addEventListener('pointermove', mv);
  d.addEventListener('pointerup', up);
  d.addEventListener('pointercancel', up);
}
function addObj(o) {
  snapshot();
  ps().objs.push(o);
  A.sel = o;
  drawObjs();
}
function visibleCenter() {
  const s = stage(), pe = pageEl();
  const cx = (s.scrollLeft + s.clientWidth / 2 - pe.offsetLeft) / A.W;
  const cy = (s.scrollTop + s.clientHeight / 2 - pe.offsetTop) / A.H;
  return [clamp(cx, 0.1, 0.9), clamp(cy, 0.1, 0.9)];
}

/* ---------- çizim ---------- */
(() => {
  const ink = $('#a-ink');
  let cur = null;
  const pts = new Map();
  let pan = null;
  const pos = e => { const r = ink.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  ink.addEventListener('pointerdown', async e => {
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) {
      // iki parmak: kaydırma
      cur = null; redrawInk();
      const v = [...pts.values()];
      pan = { x: (v[0][0] + v[1][0]) / 2, y: (v[0][1] + v[1][1]) / 2, sl: stage().scrollLeft, st: stage().scrollTop };
      return;
    }
    if (pts.size > 2) return;
    ink.setPointerCapture(e.pointerId);
    if (A.sel) { A.sel = null; $$('#a-objs .obj').forEach(n => n.classList.remove('sel')); }
    const p = pos(e);
    if (A.tool === 'pen' || A.tool === 'hl') {
      cur = { tool: A.tool, color: A.color[A.tool], w: WIDTHS[A.tool][A.wi[A.tool]], pts: [p], id: e.pointerId };
      redrawInk(cur);
    } else if (A.tool === 'erase') {
      cur = { erase: true, id: e.pointerId, snap: false };
      eraseAt(p, cur);
    } else if (A.tool === 'text') {
      pts.clear();
      const v = await ask('Metin ekle', '', { multiline: true, placeholder: 'Yazılacak metin…', ok: 'Ekle' });
      if (v && v.trim()) {
        addObj({ type: 'text', x: p[0], y: p[1], text: v, color: A.color.pen, fs: 0.028 });
        setTool('hand');
      }
    }
  });
  ink.addEventListener('pointermove', e => {
    if (pts.has(e.pointerId)) pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pan && pts.size >= 2) {
      const v = [...pts.values()];
      const mx = (v[0][0] + v[1][0]) / 2, my = (v[0][1] + v[1][1]) / 2;
      stage().scrollLeft = pan.sl - (mx - pan.x);
      stage().scrollTop = pan.st - (my - pan.y);
      return;
    }
    if (!cur || cur.id !== e.pointerId) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    if (cur.erase) { for (const ev of evs) eraseAt(pos(ev), cur); return; }
    for (const ev of evs) {
      const p = pos(ev), l = cur.pts[cur.pts.length - 1];
      if (Math.hypot((p[0] - l[0]) * A.W, (p[1] - l[1]) * A.H) > 1.2) cur.pts.push(p);
    }
    redrawInk(cur);
  });
  const end = e => {
    pts.delete(e.pointerId);
    if (pts.size < 2) pan = null;
    if (!cur || cur.id !== e.pointerId) return;
    const s = cur; cur = null;
    if (s.erase) return;
    if (s.tool === 'hl' && s.pts.length > 1) {
      // fosforlu kalem: yatay çizgilerde düzleştir
      const a = s.pts[0], b = s.pts[s.pts.length - 1];
      const dy = Math.abs(b[1] - a[1]) * A.H, dx = Math.abs(b[0] - a[0]) * A.W;
      if (dx > 30 && dy < dx * 0.12) {
        const y = s.pts.reduce((t, p) => t + p[1], 0) / s.pts.length;
        s.pts = [[a[0], y], [b[0], y]];
      }
    }
    snapshot();
    delete s.id;
    ps().strokes.push(s);
    redrawInk();
    $('#a-sub').textContent = 'değişiklik var';
  };
  ink.addEventListener('pointerup', end);
  ink.addEventListener('pointercancel', end);

  function eraseAt(p, c) {
    const s = ps();
    const r = 14;
    const hit = s.strokes.findIndex(st => st.pts.some(q => Math.hypot((q[0] - p[0]) * A.W, (q[1] - p[1]) * A.H) < r + st.w * A.W / 2));
    if (hit < 0) return;
    if (!c.snap) { snapshot(); c.snap = true; }
    s.strokes.splice(hit, 1);
    redrawInk();
  }
})();

// boş alana dokunma (gezin modunda) seçimi kaldırır
$('#a-stage').addEventListener('pointerdown', e => {
  if (!e.target.closest('.obj') && A.sel) { A.sel = null; $$('#a-objs .obj').forEach(n => n.classList.remove('sel')); }
});

/* ---------- araçlar ---------- */
function setTool(t) {
  A.tool = t;
  $$('#a-tools button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  pageEl().classList.toggle('hand', t === 'hand');
  const kind = t === 'hl' ? 'hl' : 'pen';
  const showOpts = t === 'pen' || t === 'hl' || t === 'text';
  $('#a-opts').classList.toggle('hidden', !showOpts);
  const cs = $('#a-colors');
  cs.innerHTML = '';
  COLORS[kind].forEach(c => {
    const b = el(`<button class="sw ${A.color[kind] === c ? 'on' : ''}" style="background:${c}"></button>`);
    b.onclick = () => {
      A.color[kind] = c; setTool(A.tool);
      if (A.sel && A.sel.type === 'text') { snapshot(); A.sel.color = c; drawObjs(); }
    };
    cs.appendChild(b);
  });
  const ws = $('#a-widths');
  ws.innerHTML = '';
  if (t !== 'text') {
    WIDTHS[kind].forEach((w, k) => {
      const b = el(`<button class="wd ${A.wi[kind] === k ? 'on' : ''}"><span style="height:${[2, 4, 7][k]}px"></span></button>`);
      b.onclick = () => { A.wi[kind] = k; setTool(A.tool); };
      ws.appendChild(b);
    });
  } else ws.innerHTML = '<span class="muted" style="font-size:12px">Sayfada yazmak istediğin yere dokun</span>';
}
$('#a-tools').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.t === 'sig') {
    const sig = await pickSignature();
    if (!sig) return;
    const [cx, cy] = visibleCenter();
    const w = 0.34;
    const ar = sig.ar;
    addObj({ type: 'sig', src: sig.src, ar, w, x: cx - w / 2, y: cy - (w * A.W / ar) / A.H / 2 });
    setTool('hand');
    toast('İmzayı sürükleyerek yerleştir, köşeden büyüt');
    return;
  }
  setTool(b.dataset.t);
});
$('#a-undo').onclick = async () => {
  const u = A.undo.pop();
  if (!u) return toast('Geri alınacak bir şey yok');
  A.st.set(u.i, JSON.parse(u.data));
  if (!A.undo.length) A.dirty = false;
  if (u.i !== A.i) { A.i = u.i; await showPage(); } else { A.sel = null; redrawInk(); drawObjs(); }
};
$('#a-prev').onclick = () => { if (A.i > 0) { A.i--; A.z = 1; showPage(); } };
$('#a-next').onclick = () => { if (A.i < A.n - 1) { A.i++; A.z = 1; showPage(); } };
$('#a-pnum').onclick = () => { A.z = A.z >= 2.4 ? 1 : A.z >= 1.6 ? 2.5 : 1.7; showPage(); toast(A.z > 1 ? 'Yakınlaştırıldı · iki parmakla kaydır' : 'Sayfaya sığdırıldı', 1600); };
window.addEventListener('resize', () => { if (A.doc && $('#s-annotate').classList.contains('active')) showPage(); });

/* ---------- imza ---------- */
const SIG_KEY = 'pdfetto.sigs';
const loadSigs = () => { try { return JSON.parse(localStorage.getItem(SIG_KEY)) || []; } catch (e) { return []; } };
const storeSigs = s => { try { localStorage.setItem(SIG_KEY, JSON.stringify(s)); } catch (e) { toast('İmza saklanamadı'); } };

function pickSignature() {
  return new Promise(res => {
    const d = el(`<div class="dlg"><h3>İmza</h3><p>Kayıtlı bir imzayı seç ya da yenisini çiz.</p><div class="sigs"></div>
      <div class="btns"><button class="btn" data-x>Vazgeç</button><button class="btn primary" data-n>+ Yeni imza</button></div></div>`);
    const L = openLayer(d, { onClose: v => res(v) });
    const list = d.querySelector('.sigs');
    const draw = () => {
      const sigs = loadSigs();
      list.innerHTML = sigs.length ? '' : '<p class="muted">Henüz kayıtlı imza yok.</p>';
      sigs.forEach((s, k) => {
        const it = el(`<div class="sg"><img src="${s.src}"><button class="x">✕</button></div>`);
        it.onclick = () => L.close(s);
        it.querySelector('.x').onclick = async ev => {
          ev.stopPropagation();
          const a = loadSigs(); a.splice(k, 1); storeSigs(a); draw();
        };
        list.appendChild(it);
      });
    };
    draw();
    d.querySelector('[data-x]').onclick = () => L.close(null);
    d.querySelector('[data-n]').onclick = async () => {
      const s = await drawSignature();
      if (!s) return;
      const a = loadSigs(); a.unshift(s); storeSigs(a.slice(0, 6));
      L.close(s);
    };
  });
}

function drawSignature() {
  return new Promise(res => {
    const d = el(`<div class="dlg"><h3>İmzanı çiz</h3><canvas class="sigpad"></canvas>
      <div class="row gap" style="align-items:center;margin-bottom:8px"><span class="muted" style="font-size:13px">Renk:</span>
      <button class="sw on" data-c="#111111" style="background:#111"></button><button class="sw" data-c="#1a3fae" style="background:#1a3fae"></button></div>
      <div class="btns"><button class="btn" data-clr>Temizle</button><button class="btn" data-x>Vazgeç</button><button class="btn primary" data-ok>Kaydet</button></div></div>`);
    const L = openLayer(d, { center: true, onClose: v => res(v) });
    const c = d.querySelector('canvas');
    const dpr = window.devicePixelRatio || 1;
    let color = '#111111';
    const strokes = [];
    let cur = null;
    requestAnimationFrame(() => {
      c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr;
    });
    const redraw = () => {
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      for (const s of strokes.concat(cur ? [cur] : [])) strokePath(ctx, { ...s, color }, c.width, c.height);
    };
    const pos = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); cur = { tool: 'pen', w: 0.009, pts: [pos(e)] }; redraw(); });
    c.addEventListener('pointermove', e => {
      if (!cur) return;
      for (const ev of (e.getCoalescedEvents ? e.getCoalescedEvents() : [e])) cur.pts.push(pos(ev));
      redraw();
    });
    const up = () => { if (cur) { strokes.push(cur); cur = null; redraw(); } };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    d.querySelectorAll('.sw').forEach(b => b.onclick = () => {
      color = b.dataset.c; d.querySelectorAll('.sw').forEach(x => x.classList.toggle('on', x === b)); redraw();
    });
    d.querySelector('[data-clr]').onclick = () => { strokes.length = 0; redraw(); };
    d.querySelector('[data-x]').onclick = () => L.close(null);
    d.querySelector('[data-ok]').onclick = () => {
      if (!strokes.length) return toast('Önce imzanı çiz');
      // yüksek çözünürlükte yeniden çiz ve kenarları kırp
      const W = 1200, H = Math.round(W * c.height / c.width);
      const big = document.createElement('canvas'); big.width = W; big.height = H;
      const ctx = big.getContext('2d');
      for (const s of strokes) strokePath(ctx, { ...s, color }, W, H);
      const data = ctx.getImageData(0, 0, W, H).data;
      let x0 = W, y0 = H, x1 = 0, y1 = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (data[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      const pad = 8;
      x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
      const out = document.createElement('canvas');
      out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
      out.getContext('2d').drawImage(big, -x0, -y0);
      L.close({ src: out.toDataURL('image/png'), ar: out.width / out.height });
    };
  });
}

/* ---------- kaydetme ---------- */
function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
/** Ekrandaki (döndürülmüş) görüntüyü sayfanın döndürülmemiş koordinatlarına çevir */
function unrotate(src, rot, uw, uh) {
  if (!rot) return src;
  const c = document.createElement('canvas');
  c.width = uw; c.height = uh;
  const ctx = c.getContext('2d');
  if (rot === 90) ctx.setTransform(0, -1, 1, 0, 0, uh);
  else if (rot === 180) ctx.setTransform(-1, 0, 0, -1, uw, uh);
  else if (rot === 270) ctx.setTransform(0, 1, -1, 0, uw, 0);
  ctx.drawImage(src, 0, 0);
  return c;
}
export async function renderLayers(state, dispW, dispH) {
  // dispW/dispH: sayfanın ekranda görünen (döndürülmüş) boyutu, piksel
  const pen = document.createElement('canvas'), hl = document.createElement('canvas');
  pen.width = hl.width = dispW; pen.height = hl.height = dispH;
  const a = pen.getContext('2d'), b = hl.getContext('2d');
  paintStrokes(a, b, state.strokes, dispW, dispH);
  for (const o of state.objs) {
    if (o.type === 'text') {
      const fs = o.fs * dispW;
      a.font = `${fs}px system-ui, Roboto, sans-serif`;
      a.fillStyle = o.color;
      a.textBaseline = 'top';
      o.text.split('\n').forEach((ln, k) => a.fillText(ln, o.x * dispW + 1, o.y * dispH + 1 + k * fs * 1.2 + fs * 0.08));
    } else {
      const im = await loadImg(o.src);
      a.drawImage(im, o.x * dispW, o.y * dispH, o.w * dispW, o.w * dispW / o.ar);
    }
  }
  return { pen, hl, hasHl: state.strokes.some(s => s.tool === 'hl'), hasPen: state.strokes.some(s => s.tool !== 'hl') || state.objs.length > 0 };
}
export async function applyAnnotations(pdfDoc, stMap) {
  const pages = pdfDoc.getPages();
  for (const [i, st] of stMap) {
    if (!st.strokes.length && !st.objs.length) continue;
    busyText(`Sayfa ${i + 1} işleniyor…`);
    const page = pages[i];
    const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const box = page.getCropBox();
    const k = 2200 / Math.max(box.width, box.height);
    const uw = Math.round(box.width * k), uh = Math.round(box.height * k);
    const dw = rot % 180 ? uh : uw, dh = rot % 180 ? uw : uh;
    const L = await renderLayers(st, dw, dh);
    if (L.hasHl) {
      const img = await pdfDoc.embedPng(await canvasBytes(unrotate(L.hl, rot, uw, uh)));
      page.drawImage(img, { x: box.x, y: box.y, width: box.width, height: box.height, blendMode: PL.BlendMode.Multiply });
    }
    if (L.hasPen) {
      const img = await pdfDoc.embedPng(await canvasBytes(unrotate(L.pen, rot, uw, uh)));
      page.drawImage(img, { x: box.x, y: box.y, width: box.width, height: box.height });
    }
  }
}

$('#a-save').onclick = async () => {
  if (!A.dirty) return toast('Henüz bir şey eklemedin');
  let bytes;
  busy('Hazırlanıyor…');
  try {
    const doc = await loadPdfLib(A.bytes);
    await applyAnnotations(doc, A.st);
    busyText('Kaydediliyor…');
    bytes = await doc.save();
  } catch (e) { busy(false); return toast(e.message, 4500); }
  busy(false);
  const m = await saveEdited(bytes, A.meta, '(imzalı)');
  if (!m) return;
  A.dirty = false;
  toast('Kaydedildi');
  back();
};
