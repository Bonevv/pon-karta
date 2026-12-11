'use strict';
/* Общи помощни функции */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

/** Създава DOM елемент: h('div', {class:'x', onclick: fn}, 'текст', child) */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k === 'selected') el.selected = !!v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  appendChildren(el, children);
  return el;
}

function appendChildren(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) appendChildren(el, c);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
}

function uid(prefix) {
  return (prefix || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
}

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fmtAgo(ts) {
  if (!ts) return 'никога';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'току-що';
  const m = Math.round(s / 60);
  if (m < 60) return `преди ${m} мин`;
  const hh = Math.round(m / 60);
  if (hh < 24) return `преди ${hh} ч`;
  return fmtDate(ts);
}

function fmtNum(n, digits) {
  return Number(n).toFixed(digits).replace('.', ',');
}

function fibersTxt(n) {
  n = Number(n) || 1;
  return n === 1 ? '1 влакно' : n + ' влакна';
}

function fmtLen(m) {
  if (m == null || isNaN(m)) return '';
  if (m < 1000) return `${Math.round(m)} м`;
  return `${fmtNum(m / 1000, 2)} км`;
}

/** Разстояние в метри между две точки */
function distance(lat1, lng1, lat2, lng2) {
  const R = 6371000, toRad = x => x * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function debounce(fn, ms) {
  let t;
  return function (...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), ms);
  };
}

function norm(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/ё/g, 'е').trim();
}

/** Естествено сравнение („К-2“ преди „К-10“) */
const collator = new Intl.Collator('bg', { numeric: true, sensitivity: 'base' });
function cmpName(a, b) { return collator.compare(a || '', b || ''); }

/** Координати като текст: „42.346612, 27.180791“ */
function fmtLatLng(lat, lng) { return `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}`; }

/** „42.346612, 27.180791“ (и „42,3466 27,1807“) → [ширина, дължина]; null, ако не става */
function parseLatLng(s) {
  const nums = String(s || '').match(/-?\d+(?:[.,]\d+)?/g);
  if (!nums || nums.length !== 2) return null;
  const lat = Number(nums[0].replace(',', '.')), lng = Number(nums[1].replace(',', '.'));
  if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (!lat && !lng)) return null;
  return [lat, lng];
}

// ---------------------------------------------------------------- съобщения

let toastTimer;
/** Кратко съобщение долу. action = { label, onClick } добавя бутон (напр. „Върни“) */
function toast(msg, kind, action) {
  const el = $('#toast');
  el.textContent = msg;
  if (action) {
    el.appendChild(h('button', { class: 'toast-btn', onclick: (e) => { e.stopPropagation(); el.className = ''; action.onClick(); } }, action.label));
  }
  el.className = 'show ' + (kind || '') + (action ? ' has-btn' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, action ? 6000 : kind === 'error' ? 4500 : 2600);
}

/** Диалог за потвърждение. Връща Promise<boolean> */
function confirmDialog(message, okLabel, danger) {
  return new Promise(resolve => {
    const close = (v) => { UI.popBack(back); wrap.remove(); resolve(v); };
    const back = () => close(false);
    const wrap = h('div', { class: 'dialog-wrap', onclick: (e) => { if (e.target === wrap) close(false); } },
      h('div', { class: 'dialog' },
        h('div', { class: 'dialog-msg' }, message),
        h('div', { class: 'dialog-btns' },
          h('button', { class: 'btn', onclick: () => close(false) }, 'Отказ'),
          h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => close(true) }, okLabel || 'Да')
        )
      )
    );
    document.body.appendChild(wrap);
    UI.pushBack(back);
  });
}

/** Съобщение само с „Добре“ */
function infoDialog(message, okLabel) {
  return new Promise(resolve => {
    const close = () => { UI.popBack(close); wrap.remove(); resolve(true); };
    const wrap = h('div', { class: 'dialog-wrap', onclick: (e) => { if (e.target === wrap) close(); } },
      h('div', { class: 'dialog' },
        h('div', { class: 'dialog-msg' }, message),
        h('div', { class: 'dialog-btns' }, h('button', { class: 'btn primary', onclick: close }, okLabel || 'Добре'))));
    document.body.appendChild(wrap);
    UI.pushBack(close);
  });
}

/** Диалог с избор от списък. items: [{label, value, icon}] → Promise<value|null> */
function chooseDialog(title, items) {
  return new Promise(resolve => {
    const close = (v) => { UI.popBack(back); wrap.remove(); resolve(v); };
    const back = () => close(null);
    const wrap = h('div', { class: 'dialog-wrap', onclick: (e) => { if (e.target === wrap) close(null); } },
      h('div', { class: 'dialog' },
        h('div', { class: 'dialog-title' }, title),
        h('div', { class: 'choose-list' },
          items.filter(Boolean).map(it => it.group ? h('div', { class: 'choose-group' }, it.group) : h('button', { class: 'choose-item', onclick: () => close(it.value) },
            it.icon ? h('span', { class: 'choose-icon', html: it.icon }) : null,
            h('span', { class: 'choose-text' }, it.label, it.sub ? h('small', null, it.sub) : null)))
        ),
        h('div', { class: 'dialog-btns' }, h('button', { class: 'btn', onclick: () => close(null) }, 'Отказ'))
      )
    );
    document.body.appendChild(wrap);
    UI.pushBack(back);
  });
}

/** Диалог с поле за текст. Връща Promise<string|null> */
function promptDialog(title, value, okLabel, hint) {
  return new Promise(resolve => {
    const inp = h('input', { class: 'input', type: 'text', value: value || '' });
    const close = (v) => { UI.popBack(back); wrap.remove(); resolve(v); };
    const back = () => close(null);
    const ok = () => { const v = inp.value.trim(); if (v) close(v); else inp.focus(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    const wrap = h('div', { class: 'dialog-wrap', onclick: (e) => { if (e.target === wrap) close(null); } },
      h('div', { class: 'dialog' },
        h('div', { class: 'dialog-title' }, title),
        h('div', { style: { padding: '4px 18px 0' } }, inp, hint ? h('div', { class: 'hint', style: { marginTop: '6px' } }, hint) : null),
        h('div', { class: 'dialog-btns' },
          h('button', { class: 'btn', onclick: () => close(null) }, 'Отказ'),
          h('button', { class: 'btn primary', onclick: ok }, okLabel || 'Запази'))));
    document.body.appendChild(wrap);
    UI.pushBack(back);
    setTimeout(() => { inp.focus(); inp.select(); }, 60);
  });
}

// ---------------------------------------------------------------- файлове

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function base64ToBlob(b64, mime) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime || 'application/octet-stream' });
}

function textToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

const Native = {
  has() { return typeof window.AndroidBridge !== 'undefined'; },
  saveText(name, mime, text) {
    return new Promise(resolve => {
      if (Native.has()) {
        window.onNativeSaved = (ok) => { window.onNativeSaved = null; resolve(!!ok); };
        window.AndroidBridge.saveFile(name, mime, textToBase64(text));
      } else {
        const blob = new Blob([text], { type: mime });
        const a = h('a', { href: URL.createObjectURL(blob), download: name });
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        resolve(true);
      }
    });
  },
  /** Записва двоични данни (напр. .xlsx) */
  saveBytes(name, mime, bytes) {
    return new Promise(resolve => {
      if (Native.has()) {
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        window.onNativeSaved = (ok) => { window.onNativeSaved = null; resolve(!!ok); };
        window.AndroidBridge.saveFile(name, mime, btoa(bin));
      } else {
        const blob = new Blob([bytes], { type: mime });
        const a = h('a', { href: URL.createObjectURL(blob), download: name });
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        resolve(true);
      }
    });
  },
  share(title, text) {
    title = I18N.t(title);
    text = I18N.text(text);
    if (Native.has()) { window.AndroidBridge.shareText(title, text); return; }
    if (navigator.share) { navigator.share({ title, text }).catch(() => {}); return; }
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('Копирано'));
  },
  open(url) {
    if (Native.has()) window.AndroidBridge.openUrl(url);
    else window.open(url, '_blank');
  },
  print(title) {
    if (Native.has() && window.AndroidBridge.print) { window.AndroidBridge.print(title || APP_NAME); return true; }
    window.print();
    return false;
  },
  version() {
    try { return Native.has() ? window.AndroidBridge.version() : 'уеб'; } catch (e) { return '?'; }
  }
};

/** Чете избран от потребителя файл като текст */
function pickFile(accept) {
  return new Promise(resolve => {
    const inp = h('input', { type: 'file', accept: accept || '*/*', style: { display: 'none' } });
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0];
      inp.remove();
      resolve(f || null);
    });
    document.body.appendChild(inp);
    inp.click();
  });
}

/** Намалява снимка до разумен размер (JPEG) */
async function resizeImage(file, maxDim, quality) {
  maxDim = maxDim || 1600;
  quality = quality || 0.8;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Снимката не може да се отвори'));
      i.src = url;
    });
    let w = img.naturalWidth, hh = img.naturalHeight;
    const k = Math.min(1, maxDim / Math.max(w, hh));
    w = Math.round(w * k); hh = Math.round(hh * k);
    const c = document.createElement('canvas');
    c.width = w; c.height = hh;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, hh);
    ctx.drawImage(img, 0, 0, w, hh);
    return await new Promise(resolve => c.toBlob(b => resolve(b), 'image/jpeg', quality));
  } finally {
    URL.revokeObjectURL(url);
  }
}
