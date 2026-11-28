import { $, $$, el, go, back, guard, onLeave, toast, busy, busyText, ask, confirmDlg, dialog, openLayer, pickFiles, clamp, sheet } from './ui.js';
import { PL, saveDoc, canvasBytes } from './core.js';
import { icon } from './icons.js';

const S = { items: [], size: 'a4' };
const MAX = 2400;

export function openScan(mode) {
  S.items = [];
  go('scan');
  draw();
  if (mode === 'cam') $('#sc-cam').click();
}
onLeave('scan', () => { S.items = []; $('#sc-grid').innerHTML = ''; });
guard('scan', async () => !S.items.length || confirmDlg('PDF yapılmadı', 'Çektiğin sayfalar silinsin mi?', 'Sil', true));

async function loadImage(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) {
    const url = URL.createObjectURL(file);
    bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Görsel açılamadı')); i.src = url; });
  }
  const w = bmp.width, h = bmp.height;
  const k = Math.min(1, MAX / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close && bmp.close();
  return c;
}
async function add(files) {
  if (!files.length) return;
  busy('Görseller hazırlanıyor…');
  try {
    for (let i = 0; i < files.length; i++) {
      busyText(`Görseller hazırlanıyor… ${i + 1}/${files.length}`);
      try {
        const src = await loadImage(files[i]);
        const it = { src, rot: 0, filter: 'auto', crop: null, out: null, thumb: null };
        process(it);
        S.items.push(it);
      } catch (e) { toast(e.message); }
    }
  } finally { busy(false); }
  draw();
  const last = $('#sc-grid .cell:last-child');
  last && last.scrollIntoView({ block: 'nearest' });
}
$('#sc-cam').onclick = async () => add(await pickFiles('in-cam'));
$('#sc-gal').onclick = async () => add(await pickFiles('in-gal'));
$('#sc-size').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  S.size = b.dataset.v;
  $$('#sc-size button').forEach(x => x.classList.toggle('on', x === b));
});

/* ---------- görüntü işleme ---------- */
function process(it) {
  const s = it.src;
  const cr = it.crop || { x: 0, y: 0, w: 1, h: 1 };
  const sx = Math.round(cr.x * s.width), sy = Math.round(cr.y * s.height);
  const sw = Math.max(1, Math.round(cr.w * s.width)), sh = Math.max(1, Math.round(cr.h * s.height));
  const rot = it.rot;
  const c = document.createElement('canvas');
  c.width = rot % 180 ? sh : sw; c.height = rot % 180 ? sw : sh;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(rot * Math.PI / 180);
  ctx.drawImage(s, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (it.filter !== 'color') applyFilter(c, it.filter);
  it.out = c;
  const t = document.createElement('canvas');
  const k = 260 / Math.max(c.width, c.height);
  t.width = Math.round(c.width * k); t.height = Math.round(c.height * k);
  t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
  it.thumb = t.toDataURL('image/jpeg', 0.8);
}
/** auto: belge görünümü (beyaz arka plan, koyu yazı) · gray: gri tonlama · bw: siyah-beyaz */
function applyFilter(c, mode) {
  const ctx = c.getContext('2d');
  const im = ctx.getImageData(0, 0, c.width, c.height);
  const d = im.data, n = d.length / 4;
  const g = new Uint8ClampedArray(n);
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    const v = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0;
    g[j] = v; hist[v]++;
  }
  if (mode === 'gray') {
    for (let i = 0, j = 0; j < n; i += 4, j++) d[i] = d[i + 1] = d[i + 2] = g[j];
    ctx.putImageData(im, 0, 0); return;
  }
  // otomatik seviyeler: koyu %2, kağıt rengi %60 yüzdelik (kanal başına -> renk kayması giderilir)
  const pctOf = (h, p) => { let a = 0, t = n * p; for (let v = 0; v < 256; v++) { a += h[v]; if (a >= t) return v; } return 255; };
  const lo = pctOf(hist, 0.02);
  if (mode === 'bw') {
    const hi = Math.max(lo + 20, pctOf(hist, 0.5));
    const th = (lo + hi) / 2 + (hi - lo) * 0.15;
    for (let i = 0, j = 0; j < n; i += 4, j++) d[i] = d[i + 1] = d[i + 2] = g[j] > th ? 255 : 0;
  } else {
    const hs = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    for (let i = 0; i < d.length; i += 4) { hs[0][d[i]]++; hs[1][d[i + 1]]++; hs[2][d[i + 2]]++; }
    const his = hs.map(h => Math.max(lo + 20, pctOf(h, 0.6)));
    const lut = his.map(hi => {
      const t = new Uint8ClampedArray(256);
      for (let v = 0; v < 256; v++) { const x = Math.min(1, Math.max(0, (v - lo) / (hi - lo))); t[v] = 255 * Math.pow(x, 1.25); }
      return t;
    });
    for (let i = 0; i < d.length; i += 4) { d[i] = lut[0][d[i]]; d[i + 1] = lut[1][d[i + 1]]; d[i + 2] = lut[2][d[i + 2]]; }
  }
  ctx.putImageData(im, 0, 0);
}

const FNAMES = { auto: 'Belge', color: 'Renkli', gray: 'Gri', bw: 'Siyah-beyaz' };
function draw() {
  const g = $('#sc-grid');
  g.innerHTML = '';
  $('#sc-empty').classList.toggle('hidden', S.items.length > 0);
  $('#sc-sub').textContent = S.items.length ? S.items.length + ' sayfa' : '';
  $('#sc-make').disabled = !S.items.length;
  S.items.forEach((it, i) => {
    const c = el(`<div class="cell"><div class="tw"><img src="${it.thumb}"></div><div class="no">${i + 1} · ${FNAMES[it.filter]}</div>
      <div class="cbtns"><button class="ib" data-a="l">${icon('left')}</button><button class="ib" data-a="m">${icon('more')}</button><button class="ib" data-a="r">${icon('right')}</button></div></div>`);
    c.onclick = async e => {
      const b = e.target.closest('button');
      const a = b ? b.dataset.a : 'm';
      if (a === 'l' && i > 0) { [S.items[i - 1], S.items[i]] = [S.items[i], S.items[i - 1]]; draw(); }
      else if (a === 'r' && i < S.items.length - 1) { [S.items[i + 1], S.items[i]] = [S.items[i], S.items[i + 1]]; draw(); }
      else if (a === 'm') itemMenu(it, i);
    };
    g.appendChild(c);
  });
}
async function itemMenu(it, i) {
  const v = await sheet('Sayfa ' + (i + 1), [
    { label: 'Kırp', icon: 'crop', value: 'crop' },
    { label: 'Sağa döndür', icon: 'rotate', value: 'rot' },
    { label: 'Görünüm: Belge (önerilen)', icon: 'filter', value: 'f:auto' },
    { label: 'Görünüm: Renkli (orijinal)', icon: 'filter', value: 'f:color' },
    { label: 'Görünüm: Gri', icon: 'filter', value: 'f:gray' },
    { label: 'Görünüm: Siyah-beyaz', icon: 'filter', value: 'f:bw' },
    { label: 'Sil', icon: 'trash', value: 'del', danger: true },
  ]);
  if (!v) return;
  if (v === 'rot') { it.rot = (it.rot + 90) % 360; process(it); }
  else if (v.startsWith('f:')) { it.filter = v.slice(2); process(it); }
  else if (v === 'del') S.items.splice(i, 1);
  else if (v === 'crop') { const c = await cropDialog(it); if (!c) return; it.crop = c; process(it); }
  draw();
}

/* ---------- kırpma ---------- */
function cropDialog(it) {
  return new Promise(res => {
    // kaynak görüntüyü döndürülmüş hâliyle göster, kırpma kaynağa göre saklanır
    const rot = it.rot;
    const s = it.src;
    const pv = document.createElement('canvas');
    const k = 1000 / Math.max(s.width, s.height);
    const pw = Math.round(s.width * k), ph = Math.round(s.height * k);
    pv.width = rot % 180 ? ph : pw; pv.height = rot % 180 ? pw : ph;
    const ctx = pv.getContext('2d');
    ctx.translate(pv.width / 2, pv.height / 2); ctx.rotate(rot * Math.PI / 180);
    ctx.drawImage(s, -pw / 2, -ph / 2, pw, ph);
    const d = el(`<div class="dlg"><h3>Kırp</h3><p>Köşeleri sürükle.</p>
      <div class="crop-wrap"><img><div class="crop-box"></div><div class="crop-h" data-c="0"></div><div class="crop-h" data-c="1"></div><div class="crop-h" data-c="2"></div><div class="crop-h" data-c="3"></div></div>
      <div class="btns"><button class="btn" data-r>Sıfırla</button><button class="btn" data-x>Vazgeç</button><button class="btn primary" data-ok>Uygula</button></div></div>`);
    const L = openLayer(d, { center: true, onClose: v => res(v) });
    const img = d.querySelector('img');
    img.src = pv.toDataURL('image/jpeg', 0.85);
    // kaynak kırpmayı görüntü (döndürülmüş) koordinatlarına çevir
    const toView = c => {
      const { x, y, w, h } = c;
      if (rot === 0) return { x, y, w, h };
      if (rot === 90) return { x: 1 - y - h, y: x, w: h, h: w };
      if (rot === 180) return { x: 1 - x - w, y: 1 - y - h, w, h };
      return { x: y, y: 1 - x - w, w: h, h: w };
    };
    const toSrc = v => {
      const { x, y, w, h } = v;
      if (rot === 0) return { x, y, w, h };
      if (rot === 90) return { x: y, y: 1 - x - w, w: h, h: w };
      if (rot === 180) return { x: 1 - x - w, y: 1 - y - h, w, h };
      return { x: 1 - y - h, y: x, w: h, h: w };
    };
    let r = toView(it.crop || { x: 0.04, y: 0.04, w: 0.92, h: 0.92 });
    let p = [r.x, r.y, r.x + r.w, r.y + r.h]; // x0,y0,x1,y1
    const box = d.querySelector('.crop-box');
    const hs = [...d.querySelectorAll('.crop-h')];
    const layout = () => {
      const W = img.clientWidth, H = img.clientHeight;
      Object.assign(box.style, { left: p[0] * W + 'px', top: p[1] * H + 'px', width: (p[2] - p[0]) * W + 'px', height: (p[3] - p[1]) * H + 'px' });
      const cs = [[p[0], p[1]], [p[2], p[1]], [p[2], p[3]], [p[0], p[3]]];
      hs.forEach((h, i) => { h.style.left = cs[i][0] * W + 'px'; h.style.top = cs[i][1] * H + 'px'; });
    };
    img.onload = layout;
    hs.forEach(h => {
      h.addEventListener('pointerdown', e => {
        e.preventDefault();
        h.setPointerCapture(e.pointerId);
        const ci = +h.dataset.c;
        const mv = ev => {
          const rc = img.getBoundingClientRect();
          const x = clamp((ev.clientX - rc.left) / rc.width, 0, 1), y = clamp((ev.clientY - rc.top) / rc.height, 0, 1);
          const m = 0.05;
          if (ci === 0 || ci === 3) p[0] = Math.min(x, p[2] - m); else p[2] = Math.max(x, p[0] + m);
          if (ci === 0 || ci === 1) p[1] = Math.min(y, p[3] - m); else p[3] = Math.max(y, p[1] + m);
          layout();
        };
        const up = () => { h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); };
        h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up);
      });
    });
    d.querySelector('[data-r]').onclick = () => { p = [0, 0, 1, 1]; layout(); };
    d.querySelector('[data-x]').onclick = () => L.close(null);
    d.querySelector('[data-ok]').onclick = () => {
      const v = { x: p[0], y: p[1], w: p[2] - p[0], h: p[3] - p[1] };
      L.close(v.w > 0.995 && v.h > 0.995 ? null : toSrc(v));
      if (v.w > 0.995 && v.h > 0.995) { it.crop = null; process(it); draw(); }
    };
  });
}

/* ---------- PDF oluştur ---------- */
$('#sc-make').onclick = async () => {
  if (!S.items.length) return;
  const d = new Date();
  const def = 'Tarama ' + d.toLocaleDateString('tr-TR') + ' ' + d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }).replace(':', '.');
  const name = await ask('PDF adı', def, { ok: 'Oluştur' });
  if (name == null) return;
  busy('PDF oluşturuluyor…');
  try {
    const pdf = await PL.PDFDocument.create();
    const A4 = [595.28, 841.89];
    for (let i = 0; i < S.items.length; i++) {
      busyText(`PDF oluşturuluyor… ${i + 1}/${S.items.length}`);
      const c = S.items[i].out;
      const bw = S.items[i].filter === 'bw' || S.items[i].filter === 'gray';
      const img = await pdf.embedJpg(await canvasBytes(c, 'image/jpeg', bw ? 0.8 : 0.85));
      let pw, ph;
      if (S.size === 'a4') {
        const land = c.width > c.height;
        [pw, ph] = land ? [A4[1], A4[0]] : A4;
        const k = Math.min(pw / c.width, ph / c.height);
        const w = c.width * k, h = c.height * k;
        const page = pdf.addPage([pw, ph]);
        page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
      } else {
        // ~200 dpi kabul ederek gerçek boyut
        const k = 72 / 200;
        pw = c.width * k; ph = c.height * k;
        const page = pdf.addPage([pw, ph]);
        page.drawImage(img, { x: 0, y: 0, width: pw, height: ph });
      }
    }
    pdf.setTitle(name);
    pdf.setCreator('PDFetto');
    busyText('Kaydediliyor…');
    const bytes = await pdf.save();
    const meta = await saveDoc(bytes, name);
    S.items = [];
    busy(false);
    toast('PDF oluşturuldu');
    back();
    window.dispatchEvent(new CustomEvent('open-doc', { detail: meta.id }));
  } catch (e) {
    toast('Oluşturulamadı: ' + e.message, 4500);
  } finally { busy(false); }
};
