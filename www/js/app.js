import { $, el, esc, back, goHome, current, toast, busy, ask, confirmDlg, sheet, dialog, openLayer, pickFiles, fmtSize, fmtDate } from './ui.js';
import { hydrateIcons } from './icons.js';
import { DB, importFiles, saveDoc, shareDoc, downloadDoc, APP, isNative, readExternalUri, autoScan } from './core.js';
import { openViewer, setViewerActions } from './viewer.js';
import { openOrganize } from './organize.js';
import { openMerge } from './merge.js';
import { openAnnotate } from './annotate.js';
import { openForm } from './form.js';
import { openScan } from './scan.js';

hydrateIcons();

const tools = {
  organize: id => openOrganize(id),
  annotate: (id, p) => openAnnotate(id, p),
  form: async id => { const r = await openForm(id); if (r === 'annotate') openAnnotate(id); },
  merge: id => openMerge(id),
};
setViewerActions(tools);

/* ---------- belge listesi ---------- */
async function renderList() {
  const docs = await DB.list();
  const list = $('#doc-list');
  list.innerHTML = '';
  $('#doc-empty').classList.toggle('hidden', docs.length > 0);
  $('#doc-count').textContent = docs.length ? docs.length + ' belge' : '';
  for (const m of docs) {
    const r = el(`<div class="doc">
      <div class="th" style="${m.thumb ? `background-image:url(${m.thumb})` : ''}">${m.thumb ? '' : (m.locked ? '🔒' : 'PDF')}</div>
      <div class="meta"><div class="nm">${esc(m.name)}</div>
      <div class="inf">${m.pages ? m.pages + ' sayfa · ' : ''}${fmtSize(m.size)}${m.locked ? ' · şifreli' : ''}<br>${fmtDate(m.updated)}</div></div>
      <button class="ib" data-more><i data-ic="more"></i></button></div>`);
    r.onclick = e => { if (e.target.closest('[data-more]')) docMenu(m); else openViewer(m.id); };
    list.appendChild(r);
  }
}
window.addEventListener('docs-changed', () => { if (current() === 'home') renderList(); });
window.addEventListener('screen', e => { if (e.detail === 'home') renderList(); });
window.addEventListener('open-doc', e => openViewer(e.detail));

async function docMenu(m) {
  const v = await sheet(m.name, [
    { label: 'Aç', icon: 'file', value: 'open' },
    { label: 'Paylaş', icon: 'share', value: 'share' },
    { label: 'İndirilenler’e kaydet', icon: 'download', value: 'dl' },
    { label: 'Sayfaları düzenle', icon: 'pages', value: 'organize' },
    { label: 'Not / İmza ekle', icon: 'pen', value: 'annotate' },
    { label: 'Form doldur', icon: 'form', value: 'form' },
    { label: 'Başka PDF ile birleştir', icon: 'merge', value: 'merge' },
    { label: 'Yeniden adlandır', icon: 'edit', value: 'ren' },
    { label: 'Kopyala', icon: 'copy', value: 'dup' },
    { label: 'Sil', icon: 'trash', value: 'del', danger: true },
  ]);
  if (!v) return;
  if (v === 'open') openViewer(m.id);
  else if (v === 'share') shareDoc(m);
  else if (v === 'dl') downloadDoc(m);
  else if (v === 'ren') {
    const n = await ask('Yeniden adlandır', m.name, { ok: 'Kaydet' });
    if (n && n.trim()) { m.name = n.trim().replace(/\.pdf$/i, ''); await DB.put(m); renderList(); }
  } else if (v === 'dup') {
    busy();
    try { await saveDoc(await DB.bytes(m.id), m.name + ' (kopya)'); } finally { busy(false); }
  } else if (v === 'del') {
    if (await confirmDlg('Silinsin mi?', `“${m.name}” uygulamadan silinecek.`, 'Sil', true)) { await DB.del(m.id); renderList(); toast('Silindi'); }
  } else if (m.locked && v !== 'merge') toast('Şifreli PDF düzenlenemez');
  else tools[v](m.id, 1);
}

/** Bir araç için belge seç (veya telefondan yeni ekle) */
async function chooseDoc(title) {
  const docs = (await DB.list()).filter(d => !d.locked);
  return new Promise(res => {
    const d = el(`<div class="dlg"><h3>${esc(title)}</h3><p>Hangi belge?</p>
      <button class="btn primary" style="width:100%;margin-bottom:12px" data-imp>+ Telefondan PDF seç</button><div class="doc-list compact"></div></div>`);
    const L = openLayer(d, { onClose: v => res(v) });
    const list = d.querySelector('.doc-list');
    if (!docs.length) list.innerHTML = '<p class="muted">Belgelerim boş.</p>';
    for (const m of docs) {
      const r = el(`<div class="doc"><div class="th" style="${m.thumb ? `background-image:url(${m.thumb})` : ''}"></div>
        <div class="meta"><div class="nm">${esc(m.name)}</div><div class="inf">${m.pages} sayfa · ${fmtSize(m.size)}</div></div></div>`);
      r.onclick = () => L.close(m.id);
      list.appendChild(r);
    }
    d.querySelector('[data-imp]').onclick = async () => {
      const files = await pickFiles('in-pdf');
      if (!files.length) return;
      busy('Ekleniyor…');
      try { const a = await importFiles(files.slice(0, 1)); L.close(a[0] && a[0].id); }
      finally { busy(false); }
    };
  });
}

$('.actions').addEventListener('click', async e => {
  const b = e.target.closest('.act');
  if (!b) return;
  const a = b.dataset.act;
  if (a === 'open') {
    const files = await pickFiles('in-pdf');
    if (!files.length) return;
    busy('Ekleniyor…');
    let added;
    try { added = await importFiles(files); } finally { busy(false); }
    renderList();
    if (added.length === 1) openViewer(added[0].id);
    else if (added.length) toast(added.length + ' belge eklendi');
  } else if (a === 'scan') {
    const m = await autoScan();
    if (m === false) openScan();
    else if (m) { renderList(); openViewer(m.id); toast(m.pages + ' sayfa tarandı · adını ⋮ menüsünden değiştirebilirsin', 3500); }
  }
  else if (a === 'merge') openMerge();
  else {
    const titles = { organize: 'Sayfaları düzenle', annotate: 'Not / İmza', form: 'Form doldur' };
    const id = await chooseDoc(titles[a]);
    if (id) tools[a](id, 1);
  }
});
document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => back());

/* ---------- Android: geri tuşu & "Birlikte aç" ---------- */
async function openExternal(url) {
  if (!url || !/^(content|file):/i.test(url)) return;
  busy('Belge açılıyor…');
  try {
    const bytes = await readExternalUri(url);
    let name = 'Belge';
    try { name = decodeURIComponent(url.split('/').pop().split('?')[0]).replace(/^.*[:/]/, '') || name; } catch (e) { }
    if (/^\d+$/.test(name) || /^document$/i.test(name)) name = 'Açılan belge ' + new Date().toLocaleDateString('tr-TR');
    const m = await saveDoc(bytes, name);
    goHome();
    renderList();
    openViewer(m.id);
  } catch (e) {
    toast('Dosya açılamadı: ' + e.message, 4500);
  } finally { busy(false); }
}
if (isNative && APP) {
  APP.addListener('backButton', async () => { if (!(await back())) APP.exitApp(); });
  APP.addListener('appUrlOpen', ev => openExternal(ev.url));
  APP.getLaunchUrl().then(r => r && r.url && openExternal(r.url)).catch(() => { });
} else {
  // tarayıcıda: geri tuşunu simüle etmek için Escape
  document.addEventListener('keydown', e => { if (e.key === 'Escape') back(); });
}

renderList();
