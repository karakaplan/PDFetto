import * as pdfjsLib from '../lib/pdfjs/pdf.min.mjs';
import { ask, dialog, toast, busy } from './ui.js';

export { pdfjsLib };
export const PL = window.PDFLib;

const base = u => new URL(u, import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = base('../lib/pdfjs/pdf.worker.min.mjs');
const PDFJS_OPTS = {
  cMapUrl: base('../lib/pdfjs/cmaps/'),
  cMapPacked: true,
  standardFontDataUrl: base('../lib/pdfjs/standard_fonts/'),
  wasmUrl: base('../lib/pdfjs/wasm/'),
  iccUrl: base('../lib/pdfjs/iccs/'),
  isEvalSupported: false,
};

/* ---------- yerel (Capacitor) ---------- */
const Cap = window.Capacitor;
export const isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
const Pl = isNative ? Cap.Plugins : {};
export const FS = Pl.Filesystem, APP = Pl.App, SHARE = Pl.Share;

/* ---------- veritabanı (IndexedDB) ---------- */
let dbp;
function openDB() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('pdfetto', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('meta', { keyPath: 'id' });
      d.createObjectStore('blobs');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const rq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function tx(stores, mode, fn) {
  const d = await openDB();
  return new Promise((res, rej) => {
    const t = d.transaction(stores, mode);
    let out;
    Promise.resolve(fn(t)).then(v => out = v);
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('İşlem iptal edildi'));
  });
}
export const DB = {
  async list() {
    const all = await tx(['meta'], 'readonly', t => rq(t.objectStore('meta').getAll()));
    return all.sort((a, b) => b.updated - a.updated);
  },
  get: id => tx(['meta'], 'readonly', t => rq(t.objectStore('meta').get(id))),
  bytes: id => tx(['blobs'], 'readonly', t => rq(t.objectStore('blobs').get(id))),
  put: (meta, bytes) => tx(['meta', 'blobs'], 'readwrite', t => {
    t.objectStore('meta').put(meta);
    if (bytes) t.objectStore('blobs').put(bytes, meta.id);
  }),
  del: id => tx(['meta', 'blobs'], 'readwrite', t => { t.objectStore('meta').delete(id); t.objectStore('blobs').delete(id); }),
};
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { }

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const toAB = u8 => (u8 instanceof ArrayBuffer ? u8 : u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));

/* ---------- pdf.js ---------- */
const pwCache = {}; // belge kimliği -> şifre (oturum içinde)
export function loadPdfjs(bytes, key) {
  const task = pdfjsLib.getDocument({ ...PDFJS_OPTS, data: new Uint8Array(bytes.slice(0)), password: key && pwCache[key] });
  task.onPassword = (update, reason) => {
    ask(reason === 2 ? 'Şifre yanlış' : 'Şifreli PDF', '', { text: 'Bu belgeyi açmak için şifreyi gir.', password: true, ok: 'Aç' })
      .then(pw => {
        if (pw == null) { task.destroy(); return; }
        if (key) pwCache[key] = pw;
        update(pw);
      });
  };
  return task.promise;
}
/** Sessiz inceleme: sayfa sayısı + küçük önizleme */
export async function inspect(bytes) {
  let doc, locked = false;
  try {
    const task = pdfjsLib.getDocument({ ...PDFJS_OPTS, data: new Uint8Array(bytes.slice(0)) });
    task.onPassword = () => { locked = true; task.destroy(); };
    doc = await task.promise;
  } catch (e) {
    if (!locked) throw new Error('Bu dosya geçerli bir PDF değil veya bozuk.');
    return { pages: 0, thumb: null, locked: true };
  }
  try {
    const page = await doc.getPage(1);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 140 / vp1.width });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE }).promise;
    return { pages: doc.numPages, thumb: c.toDataURL('image/jpeg', 0.7) };
  } catch (e) {
    return { pages: doc.numPages, thumb: null };
  } finally { closePdf(doc); }
}

/** pdf-lib ile düzenlemek için yükle (şifreli belgeleri reddeder) */
export async function loadPdfLib(bytes) {
  try {
    return await PL.PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test(e.message)) throw new Error('Bu PDF şifreli/korumalı olduğu için düzenlenemiyor.');
    throw new Error('PDF okunamadı: ' + e.message);
  }
}

export function cleanName(n) {
  return (n || 'Belge').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Belge';
}

/** Kütüphaneye yeni belge ekle veya mevcut belgeyi güncelle */
export async function saveDoc(bytes, name, id) {
  const ab = toAB(bytes);
  const info = await inspect(ab);
  const old = id ? await DB.get(id) : null;
  const meta = {
    id: id || uid(),
    name: cleanName(name || (old && old.name)),
    size: ab.byteLength,
    pages: info.pages,
    thumb: info.thumb,
    locked: !!info.locked,
    created: old ? old.created : Date.now(),
    updated: Date.now(),
  };
  await DB.put(meta, ab);
  window.dispatchEvent(new Event('docs-changed'));
  return meta;
}

export async function importFiles(files) {
  const out = [];
  for (const f of files) {
    if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) { toast(f.name + ' PDF değil'); continue; }
    try { out.push(await saveDoc(await f.arrayBuffer(), f.name)); }
    catch (e) { toast(f.name + ': ' + e.message, 4000); }
  }
  return out;
}

/** Düzenleme sonrası: üzerine yaz / kopya */
export async function saveEdited(bytes, meta, suffix) {
  const v = await dialog({
    title: 'Kaydet', text: 'Değişiklikler nasıl kaydedilsin?',
    buttons: [
      { label: 'Vazgeç', value: null },
      { label: 'Kopya olarak', value: 'copy' },
      { label: 'Üzerine yaz', value: 'over', primary: true },
    ],
  });
  if (!v) return null;
  busy('Kaydediliyor…');
  try {
    if (v === 'over') return await saveDoc(bytes, meta.name, meta.id);
    return await saveDoc(bytes, meta.name + ' ' + suffix);
  } finally { busy(false); }
}

/* ---------- dışa aktarma ---------- */
function toB64(bytes) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1]);
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(new Blob([bytes], { type: 'application/pdf' }));
  });
}
export async function downloadDoc(meta) {
  const bytes = await DB.bytes(meta.id);
  const fname = meta.name + '.pdf';
  if (!isNative) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    a.download = fname; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return;
  }
  busy('Kaydediliyor…');
  try {
    const data = await toB64(bytes);
    let where;
    try {
      await FS.writeFile({ path: 'Download/PDFetto/' + fname, data, directory: 'EXTERNAL_STORAGE', recursive: true });
      where = 'İndirilenler › PDFetto';
    } catch (e) {
      await FS.writeFile({ path: 'PDFetto/' + fname, data, directory: 'DOCUMENTS', recursive: true });
      where = 'Belgeler › PDFetto';
    }
    toast('Kaydedildi: ' + where);
  } catch (e) {
    toast('Kaydedilemedi: ' + e.message, 4000);
  } finally { busy(false); }
}
export async function shareDoc(meta) {
  const bytes = await DB.bytes(meta.id);
  const fname = meta.name + '.pdf';
  if (!isNative) {
    const file = new File([bytes], fname, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: fname }); } catch (e) { }
    } else downloadDoc(meta);
    return;
  }
  busy('Hazırlanıyor…');
  try {
    const data = await toB64(bytes);
    const r = await FS.writeFile({ path: 'share/' + fname, data, directory: 'CACHE', recursive: true });
    busy(false);
    await SHARE.share({ title: fname, files: [r.uri], dialogTitle: 'Paylaş' });
  } catch (e) {
    busy(false);
    if (!/cancel/i.test(e.message || '')) toast('Paylaşılamadı: ' + e.message, 4000);
  }
}

/** Dışarıdan gelen (Birlikte aç) dosya */
export async function readExternalUri(uri) {
  const r = await FS.readFile({ path: uri });
  const bin = atob(r.data);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer;
}

/** canvas -> Uint8Array */
export function canvasBytes(c, type = 'image/png', q = 0.9) {
  return new Promise((res, rej) => c.toBlob(b => b ? b.arrayBuffer().then(a => res(new Uint8Array(a))) : rej(new Error('Görüntü oluşturulamadı')), type, q));
}

/** Sayfa aralığı metni: [0,1,2,5] -> "1-3, 6" */
export function rangeText(idx) {
  const s = [...idx].sort((a, b) => a - b).map(i => i + 1);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? '' + s[i] : s[i] + '-' + s[j]);
    i = j;
  }
  return out.join(', ');
}

export function closePdf(doc) {
  try { (doc.loadingTask ? doc.loadingTask.destroy() : doc.destroy()); } catch (e) { }
}

/** pdf.js v6'da kaldırılan convertToViewportRectangle yerine */
export function vpRect(vp, r) {
  const a = vp.convertToViewportPoint(r[0], r[1]), b = vp.convertToViewportPoint(r[2], r[3]);
  return [a[0], a[1], b[0], b[1]];
}

/* ---------- otomatik belge tarayıcı (Google ML Kit, sadece telefonda) ---------- */
export const hasAutoScan = () => !!(isNative && Pl.DocScanner);
export function scanName() {
  const d = new Date();
  return 'Tarama ' + d.toLocaleDateString('tr-TR') + ' ' + d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }).replace(':', '.');
}
/** Döner: meta (başarılı), null (iptal), false (tarayıcı yok/başlatılamadı) */
export async function autoScan() {
  if (!hasAutoScan()) return false;
  let r;
  try {
    r = await Pl.DocScanner.scan({ gallery: true });
  } catch (e) {
    if (e && (e.code === 'CANCELED' || /iptal|cancel/i.test(e.message || ''))) return null;
    toast('Otomatik tarayıcı açılamadı: ' + (e && e.message || e), 4500);
    return false;
  }
  busy('Kaydediliyor…');
  try {
    const bin = atob(r.pdf);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return await saveDoc(u8, scanName());
  } finally { busy(false); }
}
