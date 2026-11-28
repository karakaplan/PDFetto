import { $, el, go, back, onLeave, toast, ask, clamp, sheet, busy } from './ui.js';
import { DB, loadPdfjs, pdfjsLib, shareDoc, downloadDoc, closePdf, vpRect } from './core.js';

const V = { meta: null, doc: null, pages: [], zoom: 1, fit: 1, maxW: 1, io: null, gen: 0, q: '', hits: [], hi: -1 };
const scroller = () => $('#v-scroll');
const wrap = () => $('#v-pages');
let actions = {}; // app.js tarafından doldurulur
export function setViewerActions(a) { actions = a; }

export async function openViewer(id, { page = 1 } = {}) {
  const meta = await DB.get(id);
  if (!meta) return toast('Belge bulunamadı');
  closeDoc();
  V.meta = meta;
  $('#v-title').textContent = meta.name;
  go('viewer');
  busy('Açılıyor…');
  try {
    const bytes = await DB.bytes(id);
    V.doc = await loadPdfjs(bytes, id);
  } catch (e) {
    busy(false);
    toast(e && e.name === 'PasswordException' ? 'Şifre girilmedi' : 'Açılamadı: ' + (e.message || e), 4000);
    back();
    return;
  }
  const gen = ++V.gen;
  try {
    const n = V.doc.numPages;
    V.pages = [];
    const pr = [];
    for (let i = 1; i <= n; i++) pr.push(V.doc.getPage(i));
    const pgs = await Promise.all(pr);
    if (gen !== V.gen) return;
    V.maxW = 1;
    for (const p of pgs) {
      const vp = p.getViewport({ scale: 1 });
      V.maxW = Math.max(V.maxW, vp.width);
      V.pages.push({ p, w: vp.width, h: vp.height, el: null, canvas: null, task: null, rs: 0, text: null });
    }
    V.zoom = 1;
    build();
    if (page > 1) jump(page);
  } finally { busy(false); }
}

function closeDoc() {
  V.gen++;
  if (V.io) V.io.disconnect();
  for (const pg of V.pages) { if (pg.task) pg.task.cancel(); }
  V.pages = [];
  wrap().innerHTML = '';
  if (V.doc) { closePdf(V.doc); V.doc = null; }
  closeSearch();
}
onLeave('viewer', closeDoc);

function scaleOf() { return V.fit * V.zoom; }
function computeFit() {
  const cw = scroller().clientWidth - 16;
  V.fit = cw / V.maxW;
}

function build() {
  computeFit();
  const s = scaleOf();
  const w = wrap();
  w.innerHTML = '';
  if (V.io) V.io.disconnect();
  V.io = new IntersectionObserver(onIntersect, { root: scroller(), rootMargin: '120% 60%' });
  V.pages.forEach((pg, i) => {
    const d = el(`<div class="page" data-i="${i}"><span class="pn">${i + 1}</span></div>`);
    d.style.width = Math.round(pg.w * s) + 'px';
    d.style.height = Math.round(pg.h * s) + 'px';
    pg.el = d; pg.canvas = null; pg.rs = 0;
    w.appendChild(d);
    V.io.observe(d);
  });
  updateInd();
}

function relayout() {
  const s = scaleOf();
  V.pages.forEach(pg => {
    pg.el.style.width = Math.round(pg.w * s) + 'px';
    pg.el.style.height = Math.round(pg.h * s) + 'px';
    drawHl(pg);
  });
  // görünür sayfaları yeni ölçekte yeniden çiz
  requestAnimationFrame(() => {
    const sc = scroller();
    const top = sc.scrollTop - sc.clientHeight, bot = sc.scrollTop + sc.clientHeight * 2;
    V.pages.forEach(pg => {
      const t = pg.el.offsetTop;
      if (t + pg.el.offsetHeight > top && t < bot) render(pg); else unrender(pg);
    });
  });
}

function onIntersect(entries) {
  for (const e of entries) {
    const pg = V.pages[+e.target.dataset.i];
    if (!pg) continue;
    if (e.isIntersecting) render(pg); else unrender(pg);
  }
}
function unrender(pg) {
  if (pg.task) { pg.task.cancel(); pg.task = null; }
  if (pg.canvas) { pg.canvas.width = pg.canvas.height = 0; pg.canvas.remove(); pg.canvas = null; }
  pg.rs = 0;
}
async function render(pg) {
  const s = scaleOf();
  if (pg.rs === s && pg.canvas) return;
  if (pg.task) { pg.task.cancel(); pg.task = null; }
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  let k = s * dpr;
  const maxPx = 14e6;
  if (pg.w * pg.h * k * k > maxPx) k = Math.sqrt(maxPx / (pg.w * pg.h));
  const vp = pg.p.getViewport({ scale: k });
  const c = document.createElement('canvas');
  c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
  const task = pg.p.render({ canvasContext: c.getContext('2d'), viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE });
  pg.task = task;
  pg.rs = s;
  try {
    await task.promise;
  } catch (e) { if (pg.task === task) { pg.task = null; pg.rs = 0; } return; }
  if (pg.task !== task) return;
  pg.task = null;
  if (pg.canvas) { pg.canvas.width = pg.canvas.height = 0; pg.canvas.remove(); }
  pg.canvas = c;
  pg.el.insertBefore(c, pg.el.firstChild);
}

/* ---------- yakınlaştırma ---------- */
function setZoom(z, ax, ay) {
  const sc = scroller();
  const old = V.zoom;
  z = clamp(z, 0.5, 6);
  if (Math.abs(z - old) < 0.001) return;
  // ekran üzerindeki çapa noktası (varsayılan: orta)
  if (ax == null) { ax = sc.clientWidth / 2; ay = sc.clientHeight / 2; }
  const cx = sc.scrollLeft + ax, cy = sc.scrollTop + ay;
  V.zoom = z;
  relayout();
  const r = z / old;
  sc.scrollLeft = cx * r - ax;
  sc.scrollTop = cy * r - ay;
}
$('#v-zin').onclick = () => setZoom(V.zoom * 1.35);
$('#v-zout').onclick = () => setZoom(V.zoom / 1.35);

(() => {
  const sc = scroller();
  let pinch = null, lastTap = 0;
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  sc.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      const r = sc.getBoundingClientRect();
      const t = e.touches;
      pinch = {
        d0: dist(t), z0: V.zoom, ratio: 1,
        ax: (t[0].clientX + t[1].clientX) / 2 - r.left,
        ay: (t[0].clientY + t[1].clientY) / 2 - r.top,
      };
      wrap().style.transformOrigin = `${sc.scrollLeft + pinch.ax}px ${sc.scrollTop + pinch.ay}px`;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTap < 280) {
        const r = sc.getBoundingClientRect();
        const t = e.touches[0];
        setZoom(V.zoom > 1.2 ? 1 : 2.2, t.clientX - r.left, t.clientY - r.top);
        lastTap = 0;
      } else lastTap = now;
    }
  }, { passive: true });
  sc.addEventListener('touchmove', e => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const z = clamp(pinch.z0 * dist(e.touches) / pinch.d0, 0.5, 6);
    pinch.ratio = z / pinch.z0;
    wrap().style.transform = `scale(${pinch.ratio})`;
  }, { passive: false });
  const end = e => {
    if (!pinch || e.touches.length >= 2) return;
    const p = pinch; pinch = null;
    wrap().style.transform = '';
    setZoom(p.z0 * p.ratio, p.ax, p.ay);
  };
  sc.addEventListener('touchend', end);
  sc.addEventListener('touchcancel', end);
  // masaüstü: ctrl + tekerlek
  sc.addEventListener('wheel', e => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const r = sc.getBoundingClientRect();
    setZoom(V.zoom * (e.deltaY < 0 ? 1.1 : 0.9), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  sc.addEventListener('scroll', () => requestAnimationFrame(updateInd), { passive: true });
  window.addEventListener('resize', () => {
    if (!V.pages.length) return;
    computeFit(); relayout();
  });
})();

/* ---------- sayfa göstergesi ---------- */
function currentPage() {
  const sc = scroller();
  const y = sc.scrollTop + sc.clientHeight / 3;
  let cur = 0;
  for (let i = 0; i < V.pages.length; i++) {
    if (V.pages[i].el.offsetTop <= y) cur = i; else break;
  }
  return cur + 1;
}
function updateInd() {
  if (!V.pages.length) return;
  $('#v-ind').textContent = currentPage() + ' / ' + V.pages.length;
}
function jump(n) {
  const pg = V.pages[clamp(n, 1, V.pages.length) - 1];
  if (pg) scroller().scrollTop = pg.el.offsetTop - 8;
}
$('#v-ind').onclick = async () => {
  const v = await ask('Sayfaya git', '', { text: '1 – ' + V.pages.length, ok: 'Git' });
  const n = parseInt(v, 10);
  if (n) jump(n);
};

/* ---------- arama ---------- */
const norm = s => s.toLocaleLowerCase('tr');
async function pageText(pg) {
  if (pg.text) return pg.text;
  const tc = await pg.p.getTextContent();
  let str = '';
  const items = [];
  for (const it of tc.items) {
    if (typeof it.str !== 'string') continue;
    items.push({ start: str.length, it });
    str += it.str;
    str += it.hasEOL ? '\n' : (it.str.endsWith(' ') ? '' : ' ');
  }
  pg.text = { str: norm(str), raw: str, items };
  return pg.text;
}
function boxes(pg, a, b) {
  const vp = pg.p.getViewport({ scale: 1 });
  const out = [];
  for (const { start, it } of pg.text.items) {
    const len = it.str.length;
    const s = Math.max(a, start), e = Math.min(b, start + len);
    if (e <= s) continue;
    const tx = it.transform;
    const fh = Math.hypot(tx[2], tx[3]) || 10;
    const x = tx[4], y = tx[5];
    const w = it.width || fh * len * 0.5;
    const f0 = (s - start) / len, f1 = (e - start) / len;
    const r = vpRect(vp, [x + w * f0, y - fh * 0.22, x + w * f1, y + fh * 0.9]);
    const l = Math.min(r[0], r[2]), t = Math.min(r[1], r[3]);
    out.push({ l: l / vp.width, t: t / vp.height, w: Math.abs(r[2] - r[0]) / vp.width, h: Math.abs(r[3] - r[1]) / vp.height });
  }
  return out;
}
function drawHl(pg) {
  if (!pg.el) return;
  pg.el.querySelectorAll('.hl').forEach(n => n.remove());
  const i = V.pages.indexOf(pg);
  V.hits.forEach((h, k) => {
    if (h.page !== i) return;
    for (const b of h.boxes) {
      const d = document.createElement('div');
      d.className = 'hl' + (k === V.hi ? ' cur' : '');
      Object.assign(d.style, { left: b.l * 100 + '%', top: b.t * 100 + '%', width: b.w * 100 + '%', height: b.h * 100 + '%' });
      pg.el.appendChild(d);
    }
  });
}
let searchGen = 0;
async function runSearch(q) {
  const g = ++searchGen;
  V.q = q; V.hits = []; V.hi = -1;
  V.pages.forEach(drawHl);
  if (!q.trim()) { $('#v-hits').textContent = ''; return; }
  const nq = norm(q);
  $('#v-hits').textContent = '…';
  for (let i = 0; i < V.pages.length; i++) {
    const pg = V.pages[i];
    const t = await pageText(pg);
    if (g !== searchGen) return;
    let p = 0;
    while ((p = t.str.indexOf(nq, p)) >= 0) {
      V.hits.push({ page: i, boxes: boxes(pg, p, p + nq.length) });
      p += nq.length;
    }
    if (V.hits.length && V.hi < 0) { V.hi = 0; focusHit(); }
    $('#v-hits').textContent = (V.hi + 1) + '/' + V.hits.length + (i < V.pages.length - 1 ? '…' : '');
  }
  if (!V.hits.length) { $('#v-hits').textContent = '0'; toast('Bulunamadı. (Taranmış belgelerde metin olmayabilir.)'); }
  else $('#v-hits').textContent = (V.hi + 1) + '/' + V.hits.length;
  V.pages.forEach(drawHl);
}
function focusHit() {
  const h = V.hits[V.hi];
  if (!h) return;
  V.pages.forEach(drawHl);
  const pg = V.pages[h.page];
  const b = h.boxes[0];
  const sc = scroller();
  const y = pg.el.offsetTop + (b ? b.t * pg.el.offsetHeight : 0);
  const x = pg.el.offsetLeft + (b ? b.l * pg.el.offsetWidth : 0);
  sc.scrollTop = y - sc.clientHeight / 3;
  if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = x - 40;
  $('#v-hits').textContent = (V.hi + 1) + '/' + V.hits.length;
}
function step(d) {
  if (!V.hits.length) return;
  V.hi = (V.hi + d + V.hits.length) % V.hits.length;
  focusHit();
}
function closeSearch() {
  const bar = $('#v-searchbar');
  if (bar.classList.contains('hidden')) return false;
  bar.classList.add('hidden');
  searchGen++;
  V.hits = []; V.hi = -1;
  V.pages.forEach(drawHl);
  $('#v-q').value = '';
  return true;
}
window.__closeSearch = closeSearch;
$('#v-search-btn').onclick = () => {
  $('#v-searchbar').classList.remove('hidden');
  setTimeout(() => $('#v-q').focus(), 50);
};
$('#v-sclose').onclick = closeSearch;
$('#v-q').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    if ($('#v-q').value === V.q && V.hits.length) step(1); else runSearch($('#v-q').value);
    $('#v-q').blur();
  }
});
$('#v-next').onclick = () => { if ($('#v-q').value !== V.q) runSearch($('#v-q').value); else step(1); };
$('#v-prev').onclick = () => step(-1);

/* ---------- menü ---------- */
$('#v-more').onclick = async () => {
  const m = V.meta;
  if (!m) return;
  const v = await sheet(m.name, [
    { label: 'Paylaş', icon: 'share', value: 'share' },
    { label: 'İndirilenler’e kaydet', icon: 'download', value: 'dl' },
    { label: 'Sayfaları düzenle', icon: 'pages', value: 'organize' },
    { label: 'Not / İmza ekle', icon: 'pen', value: 'annotate' },
    { label: 'Form doldur', icon: 'form', value: 'form' },
    { label: 'Sayfaya git', icon: 'down', value: 'goto' },
  ]);
  if (v === 'share') shareDoc(m);
  else if (v === 'dl') downloadDoc(m);
  else if (v === 'goto') $('#v-ind').click();
  else if (v && actions[v]) actions[v](m.id, currentPage());
};
