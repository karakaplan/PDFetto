import { icon, hydrateIcons } from './icons.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  const n = t.content.firstElementChild;
  hydrateIcons(n);
  return n;
}

/* ---------- toast & meşgul ---------- */
let toastT;
export function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), ms);
}
let busyN = 0;
export function busy(msg) {
  if (msg === false) { busyN = Math.max(0, busyN - 1); if (!busyN) $('#busy').classList.add('hidden'); return; }
  busyN++;
  $('#busy-msg').textContent = msg || 'Lütfen bekle…';
  $('#busy').classList.remove('hidden');
}
export function busyText(msg) { $('#busy-msg').textContent = msg; }

/* ---------- katmanlar (modal) ---------- */
const layers = [];
export function openLayer(node, { center = false, onClose } = {}) {
  const ov = document.createElement('div');
  ov.className = 'ov' + (center ? ' center' : '');
  ov.appendChild(node);
  $('#layer').appendChild(ov);
  const L = { ov, onClose, close: v => closeLayer(L, v) };
  ov.addEventListener('pointerdown', e => { if (e.target === ov) L.downOnOv = true; });
  ov.addEventListener('click', e => { if (e.target === ov && L.downOnOv) L.close(undefined); L.downOnOv = false; });
  layers.push(L);
  return L;
}
function closeLayer(L, v) {
  const i = layers.indexOf(L);
  if (i < 0) return;
  layers.splice(i, 1);
  L.ov.remove();
  L.onClose && L.onClose(v);
}
export function closeTopLayer() {
  const L = layers[layers.length - 1];
  if (!L) return false;
  L.close(undefined);
  return true;
}

/** Genel diyalog. buttons: [{label, value, primary, danger}] */
export function dialog({ title = '', text = '', body = null, buttons = [{ label: 'Tamam', value: true, primary: true }], center = true }) {
  return new Promise(res => {
    const d = el(`<div class="dlg">${title ? `<h3>${esc(title)}</h3>` : ''}${text ? `<p>${esc(text)}</p>` : ''}<div class="bd"></div><div class="btns"></div></div>`);
    if (body) d.querySelector('.bd').appendChild(body);
    const L = openLayer(d, { center, onClose: v => res(v) });
    for (const b of buttons) {
      const bt = el(`<button class="btn ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''}">${esc(b.label)}</button>`);
      bt.onclick = () => L.close(typeof b.value === 'function' ? b.value() : b.value);
      d.querySelector('.btns').appendChild(bt);
    }
  });
}
export function confirmDlg(title, text, okLabel = 'Evet', danger = false) {
  return dialog({ title, text, buttons: [{ label: 'Vazgeç', value: false }, { label: okLabel, value: true, primary: !danger, danger }] });
}
export function ask(title, value = '', { text = '', password = false, multiline = false, ok = 'Tamam', placeholder = '' } = {}) {
  const inp = multiline
    ? el(`<textarea class="inp" placeholder="${esc(placeholder)}"></textarea>`)
    : el(`<input class="inp" type="${password ? 'password' : 'text'}" placeholder="${esc(placeholder)}">`);
  inp.value = value;
  const p = dialog({ title, text, body: inp, buttons: [{ label: 'Vazgeç', value: null }, { label: ok, value: () => inp.value, primary: true }] });
  if (!multiline) inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); inp.closest('.dlg').querySelector('.btn.primary').click(); } });
  setTimeout(() => { inp.focus(); if (!password) inp.select(); }, 60);
  return p;
}
/** Alttan açılan seçim listesi. items: [{label, icon, value, danger}] */
export function sheet(title, items) {
  return new Promise(res => {
    const d = el(`<div class="dlg">${title ? `<h3 style="margin-bottom:8px">${esc(title)}</h3>` : ''}</div>`);
    const L = openLayer(d, { onClose: v => res(v) });
    for (const it of items) {
      const b = el(`<button class="sheet-item ${it.danger ? 'danger' : ''}">${it.icon ? `<i>${icon(it.icon)}</i>` : ''}<span>${esc(it.label)}</span></button>`);
      b.onclick = () => L.close(it.value);
      d.appendChild(b);
    }
  });
}

/* ---------- ekranlar & geri tuşu ---------- */
const stack = ['home'];
const guards = {};      // ekran adı -> async () => true (çıkılabilir) / false
const leaveHooks = {};  // ekran adı -> () => void
export function onLeave(name, fn) { leaveHooks[name] = fn; }
export function guard(name, fn) { guards[name] = fn; }
export function current() { return stack[stack.length - 1]; }
function activate(name) {
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === 's-' + name));
}
export function go(name, { replace = false } = {}) {
  if (replace && stack.length > 1) { const old = stack.pop(); leaveHooks[old] && leaveHooks[old](); }
  if (current() !== name) stack.push(name);
  activate(name);
}
export async function back() {
  if (closeTopLayer()) return true;
  const cur = current();
  if (cur === 'viewer' && window.__closeSearch && window.__closeSearch()) return true;
  if (stack.length <= 1) return false;
  if (guards[cur] && !(await guards[cur]())) return true;
  stack.pop();
  leaveHooks[cur] && leaveHooks[cur]();
  activate(current());
  window.dispatchEvent(new CustomEvent('screen', { detail: current() }));
  return true;
}
export function goHome() {
  while (stack.length > 1) { const s = stack.pop(); leaveHooks[s] && leaveHooks[s](); }
  activate('home');
  window.dispatchEvent(new CustomEvent('screen', { detail: 'home' }));
}

/* ---------- dosya seçici ---------- */
export function pickFiles(inputId) {
  return new Promise(res => {
    const inp = $('#' + inputId);
    inp.value = '';
    let done = false;
    const finish = files => { if (done) return; done = true; res(files); };
    inp.onchange = () => finish([...inp.files]);
    // iptal edildiğinde bazı WebView'lar 'cancel' olayı gönderir
    inp.oncancel = () => finish([]);
    inp.click();
  });
}

export function fmtSize(b) {
  if (b < 1024) return b + ' B';
  if (b < 1048576) return (b / 1024).toFixed(0) + ' KB';
  return (b / 1048576).toFixed(1).replace('.', ',') + ' MB';
}
export function fmtDate(t) {
  const d = new Date(t);
  return d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}
