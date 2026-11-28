import { $, $$, el, go, back, guard, onLeave, toast, busy, busyText, confirmDlg, dialog, sheet } from './ui.js';
import { DB, loadPdfjs, loadPdfLib, PL, saveEdited, saveDoc, rangeText, pdfjsLib, closePdf } from './core.js';
import { icon } from './icons.js';

const O = { meta: null, bytes: null, pages: [], sel: new Set(), dirty: false, gen: 0 };

export async function openOrganize(id) {
  const meta = await DB.get(id);
  if (!meta) return;
  O.meta = meta; O.sel = new Set(); O.dirty = false; O.pages = [];
  $('#o-title').textContent = meta.name;
  $('#o-grid').innerHTML = '';
  go('organize');
  busy('Sayfalar hazırlanıyor…');
  const gen = ++O.gen;
  let doc;
  try {
    O.bytes = await DB.bytes(id);
    doc = await loadPdfjs(O.bytes, id);
    const n = doc.numPages;
    for (let i = 0; i < n; i++) O.pages.push({ src: i, rot: 0, thumb: null, w: 1, h: 1.4 });
    draw();
    busy(false);
    for (let i = 0; i < n; i++) {
      if (gen !== O.gen) break;
      const p = await doc.getPage(i + 1);
      const vp1 = p.getViewport({ scale: 1 });
      const vp = p.getViewport({ scale: 220 / Math.max(vp1.width, vp1.height) });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      await p.render({ canvasContext: c.getContext('2d'), viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE }).promise;
      const url = c.toDataURL('image/jpeg', 0.75);
      O.pages.filter(pp => pp.src === i).forEach(pp => { pp.thumb = url; });
      $$(`#o-grid .cell[data-src="${i}"] img`).forEach(img => { img.src = url; });
    }
  } catch (e) {
    busy(false);
    toast('Açılamadı: ' + (e.message || e), 4000);
    back();
  } finally {
    if (doc) closePdf(doc);
  }
}
onLeave('organize', () => { O.gen++; O.bytes = null; O.pages = []; });
guard('organize', async () => !O.dirty || confirmDlg('Kaydedilmedi', 'Yaptığın değişiklikler silinsin mi?', 'Sil', true));

const blank = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
function draw() {
  const g = $('#o-grid');
  g.innerHTML = '';
  O.pages.forEach((pg, i) => {
    const c = el(`<div class="cell ${O.sel.has(pg) ? 'sel' : ''}" data-src="${pg.src}">
      <span class="ck"></span>
      <div class="tw"><img src="${pg.thumb || blank}" style="transform:rotate(${pg.rot}deg)${pg.rot % 180 ? ' scale(.75)' : ''}"></div>
      <div class="no">${i + 1}</div></div>`);
    c.onclick = () => { O.sel.has(pg) ? O.sel.delete(pg) : O.sel.add(pg); c.classList.toggle('sel'); info(); };
    g.appendChild(c);
  });
  info();
}
function info() {
  const n = O.sel.size;
  $('#o-sub').textContent = O.pages.length + ' sayfa' + (n ? ` · ${n} seçili` : ' · sayfalara dokunarak seç');
  $$('#o-tools button').forEach(b => { if (b.dataset.o !== 'all') b.disabled = !n; });
}
function selIdx() { return O.pages.map((p, i) => O.sel.has(p) ? i : -1).filter(i => i >= 0); }

function move(dir) {
  const idx = selIdx();
  if (!idx.length) return;
  if (dir < 0 && idx[0] === 0) return;
  if (dir > 0 && idx[idx.length - 1] === O.pages.length - 1) return;
  const order = dir < 0 ? idx : idx.slice().reverse();
  for (const i of order) {
    const j = i + dir;
    [O.pages[i], O.pages[j]] = [O.pages[j], O.pages[i]];
  }
  O.dirty = true;
  draw();
  const first = $$('#o-grid .cell.sel')[0];
  first && first.scrollIntoView({ block: 'nearest' });
}

async function build(pages) {
  const src = await loadPdfLib(O.bytes);
  const out = await PL.PDFDocument.create();
  const copied = await out.copyPages(src, pages.map(p => p.src));
  copied.forEach((p, k) => {
    const r = pages[k].rot;
    if (r) p.setRotation(PL.degrees(((p.getRotation().angle + r) % 360 + 360) % 360));
    out.addPage(p);
  });
  return out.save();
}

$('#o-tools').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const op = b.dataset.o;
  if (op === 'all') {
    if (O.sel.size === O.pages.length) O.sel.clear(); else O.sel = new Set(O.pages);
    draw();
  } else if (op === 'left') move(-1);
  else if (op === 'right') move(1);
  else if (op === 'rotate') {
    const v = await sheet('Döndür', [
      { label: 'Sağa 90°', icon: 'rotate', value: 90 },
      { label: 'Sola 90°', icon: 'rotl', value: 270 },
      { label: '180°', icon: 'rotate', value: 180 },
    ]);
    if (!v) return;
    O.sel.forEach(p => { p.rot = (p.rot + v) % 360; });
    O.dirty = true; draw();
  } else if (op === 'delete') {
    if (O.sel.size === O.pages.length) return toast('Tüm sayfalar silinemez');
    O.pages = O.pages.filter(p => !O.sel.has(p));
    O.sel.clear(); O.dirty = true; draw();
  } else if (op === 'extract') {
    const idx = selIdx();
    const v = await sheet(`Seçili ${idx.length} sayfa`, [
      { label: 'Yeni PDF olarak kaydet', icon: 'copy', value: 'one' },
      { label: 'Her sayfayı ayrı PDF yap', icon: 'split', value: 'each' },
    ]);
    if (!v) return;
    busy('Oluşturuluyor…');
    try {
      const pages = idx.map(i => O.pages[i]);
      if (v === 'one') {
        const bytes = await build(pages);
        await saveDoc(bytes, `${O.meta.name} (s. ${rangeText(idx)})`);
        toast('Yeni PDF kaydedildi: Belgelerim');
      } else {
        for (let k = 0; k < pages.length; k++) {
          busyText(`Oluşturuluyor… ${k + 1}/${pages.length}`);
          const bytes = await build([pages[k]]);
          await saveDoc(bytes, `${O.meta.name} - s${idx[k] + 1}`);
        }
        toast(pages.length + ' PDF kaydedildi: Belgelerim');
      }
    } catch (err) { toast(err.message, 4000); }
    finally { busy(false); }
  }
});

$('#o-save').onclick = async () => {
  if (!O.dirty) return toast('Değişiklik yok');
  let bytes;
  busy('Hazırlanıyor…');
  try { bytes = await build(O.pages); }
  catch (e) { busy(false); return toast(e.message, 4000); }
  busy(false);
  const m = await saveEdited(bytes, O.meta, '(düzenlendi)');
  if (!m) return;
  O.dirty = false;
  toast('Kaydedildi');
  back();
};
