'use strict';
/* Основа на интерфейса: бутон „Назад“, долен панел, страници, диалози за избор */

const UI = (() => {
  const backStack = [];

  function pushBack(fn) { backStack.push(fn); }
  function popBack(fn) {
    const i = backStack.lastIndexOf(fn);
    if (i >= 0) backStack.splice(i, 1);
  }
  /** Извиква се от Android при натискане на „Назад“. true = обработено */
  function handleBack() {
    const fn = backStack.pop();
    if (fn) { fn(); return true; }
    return false;
  }

  // ------------------------------------------------------------ долен панел
  let sheetState = null; // {kind, id, render}
  const sheet = () => $('#sheet');

  function openSheet(render, info) {
    const prev = sheetState;
    info = info || {};
    const same = prev && prev.kind === info.kind && prev.id === info.id;
    if (prev && !same && prev.onClose) prev.onClose();
    sheetState = Object.assign({ render }, info);
    const body = $('#sheet-body');
    const scroll = same ? body.scrollTop : 0;
    body.innerHTML = '';
    body.appendChild(render());
    body.scrollTop = scroll;
    sheet().classList.add('open');
    if (!prev) pushBack(closeSheet);
    updateSheetHeight();
  }

  function refreshSheet() {
    if (!sheetState) return;
    if (sheetState.exists && !sheetState.exists()) { closeSheet(); return; }
    const body = $('#sheet-body');
    const scroll = body.scrollTop;
    body.innerHTML = '';
    body.appendChild(sheetState.render());
    body.scrollTop = scroll;
    updateSheetHeight();
  }

  function closeSheet() {
    if (!sheetState) return;
    const st = sheetState;
    sheetState = null;
    popBack(closeSheet);
    sheet().classList.remove('open', 'expanded');
    if (st.onClose) st.onClose();
    updateSheetHeight();
    const once = closeOnce.splice(0);
    once.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  }

  /** Еднократно: когато долният панел се затвори (напр. за да се покаже отново скрита страница) */
  const closeOnce = [];
  function onSheetClose(fn) { closeOnce.push(fn); }

  function toggleExpand() { sheet().classList.toggle('expanded'); updateSheetHeight(); }

  function updateSheetHeight() {
    requestAnimationFrame(() => {
      const open = !!sheetState && window.innerWidth < 900;
      const hgt = open ? sheet().getBoundingClientRect().height : 0;
      document.documentElement.style.setProperty('--sheet-h', Math.round(Math.min(hgt, window.innerHeight * 0.62)) + 'px');
    });
  }

  function hideSheetTemporarily(hide) {
    sheet().style.visibility = hide ? 'hidden' : '';
  }

  // ------------------------------------------------------------ страници
  const pages = [];

  /**
   * Отваря страница на цял екран.
   * opts: {title, body: Node|fn, foot: Node|null, actions:[{icon, label, onClick}], onClose, confirmClose: fn→bool}
   */
  function openPage(opts) {
    const page = { opts };
    const head = h('div', { class: 'page-head' },
      h('button', { class: 'icon-btn', 'aria-label': 'Назад', html: ICONS.back, onclick: () => page.close() }),
      h('div', { class: 'page-title' }, opts.title || ''),
      (opts.actions || []).map(a => h('button', { class: 'icon-btn', 'aria-label': a.label, title: a.label, html: a.icon, onclick: a.onClick }))
    );
    const bodyWrap = h('div', { class: 'page-body' });
    const inner = h('div', { class: 'page-inner' });
    bodyWrap.appendChild(inner);
    const el = h('div', { class: 'page' }, head, bodyWrap);
    if (opts.foot) el.appendChild(opts.foot);
    page.el = el;
    page.body = inner;
    page.setTitle = (t) => { $('.page-title', head).textContent = t; };
    page.render = () => {
      const st = bodyWrap.scrollTop;
      inner.innerHTML = '';
      const content = typeof opts.body === 'function' ? opts.body(page) : opts.body;
      if (content) inner.appendChild(content);
      bodyWrap.scrollTop = st;
    };
    page.hide = (v) => { el.style.display = v ? 'none' : ''; };
    page.closed = false;
    page.close = async (force) => {
      if (page.closed) return;
      if (!force && opts.confirmClose && !(await opts.confirmClose())) return;
      page.closed = true;
      popBack(back);
      const i = pages.indexOf(page);
      if (i >= 0) pages.splice(i, 1);
      el.remove();
      if (opts.onClose) opts.onClose();
    };
    const back = () => { pushBack(back); page.close(); };
    pages.push(page);
    $('#pages').appendChild(el);
    page.render();
    pushBack(back);
    return page;
  }

  function refreshPages() {
    for (const p of pages) if (p.opts.live) p.render();
  }

  function closeAllPages() {
    for (const p of pages.slice().reverse()) p.close(true);
  }

  // ------------------------------------------------------------ избор на източник (порт/влакно)
  /**
   * Показва списък с възможните източници в обект node.
   * Връща Promise<key|null> ('' = не е указано, null = отказ)
   */
  function pickSource(node, exclude, currentKey, opts) {
    opts = opts || {};
    return new Promise(resolve => {
      const groups = Model.sourceOptions(node, exclude).filter(g => !opts.filter || opts.filter(g));
      const extra = opts.extra || [];
      const close = (v) => { popBack(back); wrap.remove(); resolve(v); };
      const back = () => close(null);
      const list = h('div', { class: 'choose-list' });
      const search = h('input', { class: 'input dialog-search', type: 'text', placeholder: 'Филтър…' });
      function render() {
        const q = norm(search.value);
        list.innerHTML = '';
        if (!q) {
          list.appendChild(h('button', { class: 'choose-item' + (currentKey === '' ? ' current' : ''), onclick: () => close('') },
            h('span', { class: 'choose-text' }, '— не е указано —', h('small', null, 'Ако не знаете, оставете така'))));
          for (const e of extra) {
            list.appendChild(h('button', { class: 'choose-item' + (currentKey === e.key ? ' current' : ''), onclick: () => close(e.key) },
              h('span', { class: 'choose-text' }, e.label, e.sub ? h('small', null, e.sub) : null)));
          }
        }
        let count = 0;
        for (const g of groups) {
          const items = g.items.filter(it => !q || norm(it.label).includes(q));
          if (!items.length) continue;
          list.appendChild(h('div', { class: 'choose-group' }, g.label));
          for (const it of items) {
            count++;
            const used = it.used.length ? it.used.map(Model.consumerText).join(', ') : '';
            list.appendChild(h('button', {
              class: 'choose-item' + (it.used.length ? ' used' : '') + (it.key === currentKey ? ' current' : ''),
              onclick: () => close(it.key)
            }, h('span', { class: 'choose-text' }, it.label,
              h('small', null, used ? 'заето ' + used : 'свободно'))));
          }
        }
        if (!count && !groups.length) {
          list.appendChild(h('div', { class: 'hint', style: { padding: '12px 10px' } },
            opts.emptyText || 'В този обект няма сплитери, PON портове или входящи кабели. Добавете ги от „Редактирай“ на обекта.'));
        }
      }
      search.addEventListener('input', render);
      const wrap = h('div', { class: 'dialog-wrap', onclick: (e) => { if (e.target === wrap) close(null); } },
        h('div', { class: 'dialog' },
          h('div', { class: 'dialog-title' }, opts.title || `Свързване в ${Model.nodeLabel(node)}`),
          groups.reduce((a, g) => a + g.items.length, 0) > 12 ? search : null,
          list,
          h('div', { class: 'dialog-btns' }, h('button', { class: 'btn', onclick: () => close(null) }, 'Отказ'))
        ));
      render();
      document.body.appendChild(wrap);
      pushBack(back);
    });
  }

  /** Избор на обект от списък (по разстояние) */
  function pickNodeFromList(title, candidates, near, currentId) {
    return new Promise(resolve => {
      const close = (v) => { popBack(back); wrap.remove(); resolve(v); };
      const back = () => close(null);
      const search = h('input', { class: 'input dialog-search', type: 'text', placeholder: 'Търси по име…' });
      const list = h('div', { class: 'choose-list' });
      const withDist = candidates.map(n => ({ n, d: near ? distance(near.lat, near.lng, n.lat, n.lng) : 0 }))
        .sort((a, b) => a.d - b.d || cmpName(a.n.name, b.n.name));
      function render() {
        const q = norm(search.value);
        list.innerHTML = '';
        const items = withDist.filter(x => !q || norm(x.n.name).includes(q) || norm(Model.typeDef(x.n).label).includes(q)).slice(0, 80);
        for (const x of items) {
          list.appendChild(h('button', { class: 'choose-item' + (x.n.id === currentId ? ' current' : ''), onclick: () => close(x.n.id) },
            h('span', { class: 'choose-icon', html: markerSvg(x.n.type) }),
            h('span', { class: 'choose-text' }, Model.nodeLabel(x.n),
              h('small', null, Model.typeDef(x.n).label + (near ? ' · ' + fmtLen(x.d) : '')))));
        }
        if (!items.length) list.appendChild(h('div', { class: 'hint', style: { padding: '12px' } }, 'Няма намерени обекти'));
      }
      search.addEventListener('input', render);
      const wrap = h('div', { class: 'dialog-wrap', onclick: (e) => { if (e.target === wrap) close(null); } },
        h('div', { class: 'dialog' },
          h('div', { class: 'dialog-title' }, title),
          search, list,
          h('div', { class: 'dialog-btns' }, h('button', { class: 'btn', onclick: () => close(null) }, 'Отказ'))));
      render();
      document.body.appendChild(wrap);
      pushBack(back);
    });
  }

  // ------------------------------------------------------------ преглед на снимки
  async function viewPhotos(ids, start) {
    let i = start || 0;
    const img = h('img', { alt: '' });
    const count = h('div', { class: 'v-count' });
    let url = null;
    async function show() {
      if (url) { URL.revokeObjectURL(url); url = null; }
      count.textContent = `${i + 1} / ${ids.length}`;
      img.src = '';
      const blob = await Photos.blob(ids[i]);
      if (blob) { url = URL.createObjectURL(blob); img.src = url; }
      else count.textContent += ' — снимката не е налична';
    }
    const close = () => { popBack(close); if (url) URL.revokeObjectURL(url); v.remove(); };
    const v = h('div', { class: 'viewer' }, img, count,
      h('button', { class: 'icon-btn v-close', html: ICONS.close, onclick: close }),
      ids.length > 1 ? h('button', { class: 'icon-btn v-prev', html: ICONS.back, onclick: () => { i = (i - 1 + ids.length) % ids.length; show(); } }) : null,
      ids.length > 1 ? h('button', { class: 'icon-btn v-next', html: ICONS.back, style: { transform: 'rotate(180deg)' }, onclick: () => { i = (i + 1) % ids.length; show(); } }) : null
    );
    document.body.appendChild(v);
    pushBack(close);
    show();
  }

  return {
    pushBack, popBack, handleBack,
    openSheet, refreshSheet, closeSheet, onSheetClose, toggleExpand, hideSheetTemporarily, updateSheetHeight,
    sheetInfo: () => sheetState,
    openPage, refreshPages, closeAllPages, pages: () => pages,
    pickSource, pickNodeFromList, viewPhotos,
  };
})();

/* Снимки: кеш на миниатюри и изтегляне при нужда */
const Photos = (() => {
  const urls = new Map();
  async function blob(id) {
    const p = await Store.getPhoto(id).catch(() => null);
    if (p && p.blob) return p.blob;
    if (Sync.configured()) {
      try { return await Sync.fetchPhoto(id); } catch (e) { return null; }
    }
    return null;
  }
  async function url(id) {
    if (urls.has(id)) return urls.get(id);
    const b = await blob(id);
    if (!b) return null;
    const u = URL.createObjectURL(b);
    urls.set(id, u);
    return u;
  }
  function thumb(id, onClick, onRemove) {
    const el = h('button', { class: 'thumb', onclick: onClick }, '…');
    url(id).then(u => {
      el.textContent = '';
      if (u) el.appendChild(h('img', { src: u, alt: '' }));
      else el.textContent = 'няма снимка';
      if (onRemove) el.appendChild(h('span', { class: 'x', html: ICONS.close, onclick: (e) => { e.stopPropagation(); onRemove(); } }));
    });
    return el;
  }
  async function add(file) {
    const blob = await resizeImage(file, 1280, 0.72);
    const id = uid('p');
    await Store.putPhoto(id, blob, false);
    return id;
  }
  return { blob, url, thumb, add };
})();

window.handleBack = () => {
  if (UI.handleBack()) return true;
  // излизане от приложението: ако има непратени промени — питаме
  if (typeof Sync !== 'undefined' && Sync.configured() && Store.dirty.size > 0 && !window.__exitAsked) {
    window.__exitAsked = true;
    const n = Store.dirty.size;
    chooseDialog(`Има ${n} ${n === 1 ? 'непратена промяна' : 'непратени промени'}`, [
      { label: 'Прати ги сега', sub: 'изчакайте да светне зелено облачето', value: 'sync' },
      { label: 'Излез все пак', sub: 'ще се пратят при следващо отваряне с интернет', value: 'exit' },
    ]).then(v => {
      window.__exitAsked = false;
      if (v === 'exit' && window.AndroidBridge && window.AndroidBridge.exitApp) window.AndroidBridge.exitApp();
      else if (v === 'sync') Sync.syncNow(true);
    });
    return true;
  }
  return false;
};
