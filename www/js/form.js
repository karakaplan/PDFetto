import { $, el, go, back, guard, onLeave, toast, busy, busyText, confirmDlg, dialog } from './ui.js';
import { DB, loadPdfjs, loadPdfLib, PL, saveEdited, pdfjsLib, canvasBytes, closePdf, vpRect } from './core.js';

const F = { meta: null, bytes: null, pdf: null, doc: null, fields: [], changed: new Set(), gen: 0 };

export async function openForm(id) {
  const meta = await DB.get(id);
  if (!meta) return;
  Object.assign(F, { meta, changed: new Set(), fields: [] });
  $('#f-title').textContent = meta.name;
  $('#f-pages').innerHTML = '';
  busy('Form okunuyor…');
  const gen = ++F.gen;
  try {
    F.bytes = await DB.bytes(id);
    F.pdf = await loadPdfLib(F.bytes);
    const form = F.pdf.getForm();
    const all = form.getFields();
    const supported = all.filter(f => kind(f));
    if (!supported.length) {
      busy(false);
      const v = await dialog({
        title: 'Doldurulabilir alan yok',
        text: 'Bu PDF’de form alanı bulunmuyor. Bunun yerine “Not / İmza” ile istediğin yere yazabilirsin.',
        buttons: [{ label: 'Kapat', value: null }, { label: 'Not / İmza aç', value: 'a', primary: true }],
      });
      F.pdf = null;
      return v === 'a' ? 'annotate' : null;
    }
    go('form');
    $('#f-sub').textContent = supported.length + ' alan · doldurup Kaydet’e bas';
    // widget -> sayfa eşlemesi
    const pages = F.pdf.getPages();
    const dict2page = new Map();
    pages.forEach((p, i) => {
      const annots = p.node.Annots();
      if (!annots) return;
      for (let k = 0; k < annots.size(); k++) {
        const d = F.pdf.context.lookup(annots.get(k));
        if (d) dict2page.set(d, i);
      }
    });
    const byPage = new Map();
    for (const f of supported) {
      const ws = f.acroField.getWidgets();
      ws.forEach((w, wi) => {
        const pi = dict2page.get(w.dict);
        if (pi == null) return;
        if (!byPage.has(pi)) byPage.set(pi, []);
        byPage.get(pi).push({ f, w, wi });
      });
      F.fields.push(f);
    }
    F.doc = await loadPdfjs(F.bytes, id);
    const W = $('#f-scroll').clientWidth - 16;
    for (let i = 0; i < F.doc.numPages; i++) {
      if (gen !== F.gen) return;
      const pg = await F.doc.getPage(i + 1);
      const vp1 = pg.getViewport({ scale: 1 });
      const s = W / vp1.width;
      const vp = pg.getViewport({ scale: s });
      const div = el(`<div class="page" style="width:${Math.round(vp.width)}px;height:${Math.round(vp.height)}px"></div>`);
      $('#f-pages').appendChild(div);
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const rvp = pg.getViewport({ scale: s * dpr });
      const c = document.createElement('canvas');
      c.width = Math.floor(rvp.width); c.height = Math.floor(rvp.height);
      // form alanları HTML olarak üstte; tuvalde form görünümlerini gizle
      await pg.render({ canvasContext: c.getContext('2d'), viewport: rvp, annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS }).promise;
      div.appendChild(c);
      for (const it of byPage.get(i) || []) div.appendChild(input(it, vp));
      if (i === 0) busy(false);
    }
  } catch (e) {
    toast(e.message || String(e), 4500);
    if ($('#s-form').classList.contains('active')) back();
  } finally { busy(false); }
  return null;
}
onLeave('form', () => { F.gen++; if (F.doc) { closePdf(F.doc); F.doc = null; } F.pdf = null; F.bytes = null; $('#f-pages').innerHTML = ''; });
guard('form', async () => !F.changed.size || confirmDlg('Kaydedilmedi', 'Girdiğin bilgiler silinsin mi?', 'Sil', true));

function kind(f) {
  const n = f.constructor.name;
  if (f instanceof PL.PDFTextField) return 'text';
  if (f instanceof PL.PDFCheckBox) return 'check';
  if (f instanceof PL.PDFRadioGroup) return 'radio';
  if (f instanceof PL.PDFDropdown) return 'drop';
  if (f instanceof PL.PDFOptionList) return 'list';
  return null;
}
function label(f) {
  try {
    const tu = f.acroField.dict.get(PL.PDFName.of('TU'));
    if (tu && tu.decodeText) return tu.decodeText();
  } catch (e) { }
  return f.getName().split('.').pop();
}
function onValue(w) {
  try { const v = w.getOnValue(); return v ? v.decodeText() : null; } catch (e) { return null; }
}

function input({ f, w, wi }, vp) {
  const r = w.getRectangle();
  const q = vpRect(vp, [r.x, r.y, r.x + r.width, r.y + r.height]);
  const left = Math.min(q[0], q[2]), top = Math.min(q[1], q[3]);
  const wd = Math.abs(q[2] - q[0]), ht = Math.abs(q[3] - q[1]);
  const k = kind(f);
  const ro = f.isReadOnly();
  let n;
  const mark = () => { F.changed.add(f); $('#f-sub').textContent = F.changed.size + ' alan değişti'; };
  if (k === 'text') {
    const multi = f.isMultiline() || ht > 40;
    n = document.createElement(multi ? 'textarea' : 'input');
    n.value = f.getText() || '';
    const ml = f.getMaxLength();
    if (ml) n.maxLength = ml;
    n.style.fontSize = Math.max(9, Math.min(multi ? 14 : ht * 0.68, 22)) + 'px';
    n.oninput = () => {
      // aynı alanın diğer görünümlerini eşitle
      document.querySelectorAll(`[data-fid="${CSS.escape(f.getName())}"]`).forEach(x => { if (x !== n) x.value = n.value; });
      mark();
    };
  } else if (k === 'check') {
    n = document.createElement('div');
    n.className = 'cb';
    const upd = () => { n.textContent = f.isChecked() ? '✓' : ''; };
    n.style.fontSize = Math.max(10, ht * 0.85) + 'px';
    upd();
    n.onclick = () => { if (ro) return; f.isChecked() ? f.uncheck() : f.check(); mark(); refreshAll(f); };
    n._upd = upd;
  } else if (k === 'radio') {
    const opts = f.getOptions(), ov = onValue(w);
    const val = ov && opts.includes(ov) ? ov : opts[wi];
    n = document.createElement('div');
    n.className = 'cb rd';
    n.style.fontSize = Math.max(10, ht * 0.7) + 'px';
    const upd = () => { n.textContent = f.getSelected() === val ? '●' : ''; };
    upd();
    n.onclick = () => { if (ro || !val) return; try { f.select(val); } catch (e) { return toast('Seçilemedi'); } mark(); refreshAll(f); };
    n._upd = upd;
  } else {
    n = document.createElement('select');
    if (k === 'list' && f.isMultiselect && f.isMultiselect()) n.multiple = true;
    const sel = f.getSelected();
    if (k === 'drop') n.appendChild(new Option('', ''));
    for (const o of f.getOptions()) n.appendChild(new Option(o, o, false, sel.includes(o)));
    n.style.fontSize = Math.max(9, Math.min(ht * 0.62, 18)) + 'px';
    n.onchange = () => { mark(); };
  }
  n.classList.add('fld');
  n.dataset.fid = f.getName();
  n._f = f; n._k = k;
  n.title = label(f);
  if (k === 'text' || k === 'drop' || k === 'list') n.setAttribute('aria-label', label(f));
  if (ro) { n.disabled = true; n.style.opacity = .6; }
  Object.assign(n.style, { left: left + 'px', top: top + 'px', width: wd + 'px', height: ht + 'px' });
  return n;
}
function refreshAll(f) {
  document.querySelectorAll(`#f-pages [data-fid="${CSS.escape(f.getName())}"]`).forEach(x => x._upd && x._upd());
}

/* Türkçe karakterler (ş, ğ, ı, İ…) PDF'in standart yazı tipinde yok.
   Böyle alanlar için görünümü resim olarak oluşturuyoruz; değer yine alanda saklanır. */
async function imageAppearance(pdf, w, text, multiline, align) {
  const r = w.getRectangle();
  const k = 4;
  const W = Math.max(4, Math.round(r.width * k)), H = Math.max(4, Math.round(r.height * k));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  const pad = 2 * k;
  let fs = multiline ? Math.min(11 * k, H - pad * 2) : Math.min(H * 0.7, 14 * k);
  const font = s => `${s}px Helvetica, Arial, sans-serif`;
  ctx.font = font(fs);
  if (!multiline) {
    while (fs > 4 * k && ctx.measureText(text).width > W - pad * 2) { fs -= k / 2; ctx.font = font(fs); }
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width;
    const x = align === 1 ? (W - tw) / 2 : align === 2 ? W - pad - tw : pad;
    ctx.fillText(text, x, H / 2);
  } else {
    ctx.textBaseline = 'top';
    const lines = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const t = line ? line + ' ' + word : word;
        if (ctx.measureText(t).width > W - pad * 2 && line) { lines.push(line); line = word; } else line = t;
      }
      lines.push(line);
    }
    lines.forEach((ln, i) => ctx.fillText(ln, pad, pad + i * fs * 1.15));
  }
  const img = await pdf.embedPng(await canvasBytes(c));
  const ops = [
    PL.pushGraphicsState(),
    PL.concatTransformationMatrix(r.width, 0, 0, r.height, 0, 0),
    PL.drawObject(PL.PDFName.of('Im0')),
    PL.popGraphicsState(),
  ];
  const stream = pdf.context.formXObject(ops, {
    BBox: pdf.context.obj([0, 0, r.width, r.height]),
    Resources: { XObject: { Im0: img.ref } },
  });
  w.setNormalAppearance(pdf.context.register(stream));
}

$('#f-save').onclick = async () => {
  // değerleri uygula
  for (const n of document.querySelectorAll('#f-pages .fld')) {
    const f = n._f;
    if (!F.changed.has(f)) continue;
    if (n._k === 'text') f.setText(n.value || undefined);
    else if (n._k === 'drop') { if (n.value) f.select(n.value); else f.clear(); }
    else if (n._k === 'list') { const v = [...n.selectedOptions].map(o => o.value); v.length ? f.select(v) : f.clear(); }
  }
  if (!F.changed.size) return toast('Değişiklik yok');
  busy('Kaydediliyor…');
  let bytes;
  try {
    const pdf = F.pdf;
    const helv = await pdf.embedFont(PL.StandardFonts.Helvetica);
    for (const f of F.changed) {
      const k = kind(f);
      try {
        if (k === 'check' || k === 'radio') f.defaultUpdateAppearances();
        else f.updateAppearances(helv);
      } catch (e) {
        // standart yazı tipine sığmayan karakterler -> resim görünüm
        const txt = k === 'text' ? (f.getText() || '') : (f.getSelected() || []).join(', ');
        const multi = k === 'text' && f.isMultiline();
        const al = k === 'text' ? (f.getAlignment ? f.getAlignment() : 0) : 0;
        for (const w of f.acroField.getWidgets()) await imageAppearance(pdf, w, txt, multi, al);
      }
    }
    bytes = await pdf.save({ updateFieldAppearances: false });
  } catch (e) { busy(false); return toast('Kaydedilemedi: ' + e.message, 4500); }
  busy(false);
  const m = await saveEdited(bytes, F.meta, '(dolduruldu)');
  if (!m) return;
  F.changed.clear();
  toast('Kaydedildi');
  back();
};
