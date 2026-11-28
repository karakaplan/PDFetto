import { $, el, esc, go, back, toast, busy, busyText, ask, pickFiles, fmtSize } from './ui.js';
import { DB, loadPdfLib, PL, saveDoc, importFiles } from './core.js';
import { icon } from './icons.js';

let order = [];   // seçilen meta'lar (sıralı)
let docs = [];

export async function openMerge(preselect) {
  order = [];
  docs = await DB.list();
  if (preselect) { const m = docs.find(d => d.id === preselect); if (m) order.push(m); }
  go('merge');
  draw();
}
function draw() {
  const ol = $('#m-order');
  ol.innerHTML = '';
  order.forEach((m, i) => {
    const r = el(`<div class="ord"><span class="n">${i + 1}</span><span class="nm">${esc(m.name)}</span>
      <button class="ib sm" data-a="up">${icon('up')}</button><button class="ib sm" data-a="down">${icon('down')}</button><button class="ib sm" data-a="x">${icon('close')}</button></div>`);
    r.onclick = e => {
      const a = e.target.closest('button') && e.target.closest('button').dataset.a;
      if (a === 'up' && i > 0) [order[i - 1], order[i]] = [order[i], order[i - 1]];
      else if (a === 'down' && i < order.length - 1) [order[i + 1], order[i]] = [order[i], order[i + 1]];
      else if (a === 'x') order.splice(i, 1);
      else return;
      draw();
    };
    ol.appendChild(r);
  });
  const list = $('#m-list');
  list.innerHTML = '';
  if (!docs.length) list.innerHTML = '<p class="hint">Belgelerim boş. “Telefondan ekle” ile PDF seç.</p>';
  docs.forEach(m => {
    const k = order.indexOf(m);
    const r = el(`<div class="doc ${k >= 0 ? 'sel' : ''}">
      <div class="th" style="${m.thumb ? `background-image:url(${m.thumb})` : ''}"></div>
      <div class="meta"><div class="nm">${esc(m.name)}</div><div class="inf">${m.pages || '?'} sayfa · ${fmtSize(m.size)}${m.locked ? ' · şifreli' : ''}</div></div>
      ${k >= 0 ? `<span class="badge">${k + 1}</span>` : ''}</div>`);
    r.onclick = () => {
      if (m.locked) return toast('Şifreli PDF birleştirilemez');
      const j = order.indexOf(m);
      if (j >= 0) order.splice(j, 1); else order.push(m);
      draw();
    };
    list.appendChild(r);
  });
  $('#m-go').disabled = order.length < 2;
}

$('#m-import').onclick = async () => {
  const files = await pickFiles('in-pdf');
  if (!files.length) return;
  busy('Ekleniyor…');
  try {
    const added = await importFiles(files);
    docs = await DB.list();
    for (const a of added) { const m = docs.find(d => d.id === a.id); if (m && !m.locked) order.push(m); }
  } finally { busy(false); }
  draw();
};

$('#m-go').onclick = async () => {
  if (order.length < 2) return;
  const name = await ask('Yeni PDF adı', order[0].name + ' (birleşik)', { ok: 'Birleştir' });
  if (name == null) return;
  busy('Birleştiriliyor…');
  try {
    const out = await PL.PDFDocument.create();
    for (let i = 0; i < order.length; i++) {
      busyText(`Birleştiriliyor… ${i + 1}/${order.length}`);
      const src = await loadPdfLib(await DB.bytes(order[i].id));
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach(p => out.addPage(p));
    }
    busyText('Kaydediliyor…');
    const bytes = await out.save();
    await saveDoc(bytes, name);
    toast('Birleştirildi: Belgelerim');
    back();
  } catch (e) {
    toast(e.message, 4500);
  } finally { busy(false); }
};
