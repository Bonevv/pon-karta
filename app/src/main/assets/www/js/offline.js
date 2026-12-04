'use strict';
/*
 * Карта без интернет.
 * Векторната карта е от OpenFreeMap (данни © OpenStreetMap). Тя позволява изтегляне,
 * за разлика от обикновените картинки на OpenStreetMap, които не бива да се теглят на едро.
 * Изтеглените парчета се пазят в паметта на таблета (IndexedDB) и се ползват първи.
 */

const OfflineMap = (() => {
  const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
  const MAX_Z = 14;            // по-нататък картата се рисува от същите данни
  const MAX_TILES = 30000;     // ~ голяма община; повече не теглим наведнъж
  const GLYPH_RANGES = ['0-255', '256-511', '1024-1279', '8192-8447'];
  let db = null;
  let libPromise = null;
  let protocolOn = false;
  let meta = null;             // {tiles, glyphs, sprite} — истинските адреси
  let styleCache = null;

  // ------------------------------------------------------------ база
  function openDb() {
    if (db) return Promise.resolve(db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('ponkarta-maps', 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('res')) d.createObjectStore('res', { keyPath: 'k' });
        if (!d.objectStoreNames.contains('areas')) d.createObjectStore('areas', { keyPath: 'id' });
      };
      req.onsuccess = () => { db = req.result; resolve(db); };
      req.onerror = () => reject(req.error);
    });
  }
  const P = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  async function store(name, mode) { const d = await openDb(); return d.transaction(name, mode || 'readonly').objectStore(name); }
  async function getRes(k) { return P((await store('res')).get(k)); }
  async function putRes(o) { return P((await store('res', 'readwrite')).put(o)); }
  async function areas() { return (await P((await store('areas')).getAll())).sort((a, b) => cmpName(a.name, b.name)); }

  // ------------------------------------------------------------ библиотеката (зарежда се само при нужда)
  function supported() {
    try { return !!document.createElement('canvas').getContext('webgl2'); } catch (e) { return false; }
  }
  function loadLib() {
    if (window.maplibregl && L.maplibreGL) return Promise.resolve();
    if (libPromise) return libPromise;
    const add = (tag, attrs) => new Promise((res, rej) => {
      const el = document.createElement(tag);
      Object.assign(el, attrs);
      el.onload = res; el.onerror = () => rej(new Error('Не може да се зареди ' + (attrs.src || attrs.href)));
      document.head.appendChild(el);
    });
    libPromise = add('link', { rel: 'stylesheet', href: 'lib/maplibre/maplibre-gl.css' })
      .then(() => add('script', { src: 'lib/maplibre/maplibre-gl.js' }))
      .then(() => add('script', { src: 'lib/maplibre/leaflet-maplibre-gl.js' }))
      .catch(e => { libPromise = null; throw e; });
    return libPromise;
  }

  // ------------------------------------------------------------ стил
  /** Стилът се пренасочва към pk:// — така всяка заявка минава през нас и може да дойде от паметта */
  function rewrite(style, tj) {
    const s = JSON.parse(JSON.stringify(style));
    const m = { tiles: tj.tiles[0], glyphs: s.glyphs, sprite: typeof s.sprite === 'string' ? s.sprite : null };
    s.sources = { openmaptiles: { type: 'vector', tiles: ['pk://t/{z}/{x}/{y}'], minzoom: 0, maxzoom: MAX_Z, attribution: '© OpenFreeMap © OpenStreetMap' } };
    s.glyphs = 'pk://g/{fontstack}/{range}';
    if (m.sprite) s.sprite = 'pk://s/sprite';
    s.layers = s.layers.filter(l => !l.source || l.source === 'openmaptiles');
    return { style: localize(s), meta: m };
  }

  /** Имената на картата — на езика на приложението (на български, ако ги има) */
  function localize(s) {
    const name = I18N.isEn() ? ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']] : ['coalesce', ['get', 'name:bg'], ['get', 'name']];
    for (const l of s.layers) {
      const tf = l.layout && l.layout['text-field'];
      if (tf && JSON.stringify(tf).includes('name')) l.layout['text-field'] = name;
    }
    return s;
  }

  /** Стилът: от мрежата (веднъж на ден) или запазения */
  async function getStyle(forceNet) {
    if (styleCache && !forceNet) return styleCache;
    const saved = await getRes('style').catch(() => null);
    const fresh = saved && Date.now() - (saved.at || 0) < 86400000;
    if (saved && (fresh || navigator.onLine === false) && !forceNet) {
      meta = saved.meta;
      styleCache = localize(saved.style);
      return styleCache;
    }
    try {
      const st = await (await fetch(STYLE_URL)).json();
      const src = st.sources && st.sources.openmaptiles;
      const tj = src && src.url ? await (await fetch(src.url)).json() : { tiles: src.tiles };
      const r = rewrite(st, tj);
      meta = r.meta;
      styleCache = r.style;
      await putRes({ k: 'style', style: r.style, meta: r.meta, at: Date.now() });
      return styleCache;
    } catch (e) {
      if (saved) { meta = saved.meta; styleCache = localize(saved.style); return styleCache; }
      throw new Error('Няма интернет, а картата още не е изтеглена');
    }
  }

  function remoteUrl(path) {
    if (!meta) return null;
    if (path.startsWith('t/')) {
      const [, z, x, y] = path.split('/');
      return meta.tiles.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    }
    if (path.startsWith('g/')) {
      const [, font, range] = path.match(/^g\/(.+)\/([^/]+)$/) || [];
      return meta.glyphs.replace('{fontstack}', font).replace('{range}', range.replace(/\.pbf$/, ''));
    }
    if (path.startsWith('s/sprite')) return meta.sprite + path.slice('s/sprite'.length);
    return null;
  }

  async function fetchBytes(url, signal) {
    const r = await fetch(url, { signal });
    if (r.status === 404 || r.status === 204) return new ArrayBuffer(0);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.arrayBuffer();
  }

  function registerProtocol() {
    if (protocolOn) return;
    protocolOn = true;
    maplibregl.addProtocol('pk', async (params, abort) => {
      const path = decodeURIComponent(params.url.slice('pk://'.length));
      const key = path.replace(/\.pbf$/, '');
      // описанието на иконките (.json) MapLibre го иска вече прочетено
      const out = (buf) => ({ data: params.type === 'json' ? JSON.parse(new TextDecoder().decode(buf)) : buf });
      const hit = await getRes(key).catch(() => null);
      if (hit && hit.data) return out(hit.data.slice(0));
      if (!meta) await getStyle();
      let data;
      try { data = await fetchBytes(remoteUrl(path), abort && abort.signal); }
      catch (e) {
        if (navigator.onLine === false && key.startsWith('t/')) return out(new ArrayBuffer(0)); // извън изтегленото — празно
        throw e;
      }
      // шрифтовете и иконките са малко — пазим ги винаги, за да има надписи и без интернет
      if (!key.startsWith('t/') && data.byteLength) putRes({ k: key, data, areas: ['*'] }).catch(() => {});
      return out(data);
    });
  }

  /** Слой за Leaflet. Връща Promise<слой> */
  async function layer() {
    if (!supported()) throw new Error('Този таблет не може да рисува векторна карта (няма WebGL2)');
    await loadLib();
    registerProtocol();
    const style = await getStyle();
    const l = L.maplibreGL({ style, attributionControl: false, preserveDrawingBuffer: true, interactive: false });
    l.getAttribution = () => '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> © OpenStreetMap';
    return l;
  }

  // ------------------------------------------------------------ изтегляне
  const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
  const lat2y = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };

  /** bbox: [юг, запад, север, изток] */
  function tileList(bbox, zmin, zmax) {
    const out = [];
    for (let z = zmin; z <= zmax; z++) {
      const x0 = lon2x(bbox[1], z), x1 = lon2x(bbox[3], z);
      const y0 = lat2y(bbox[2], z), y1 = lat2y(bbox[0], z);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(`t/${z}/${x}/${y}`);
    }
    return out;
  }
  function estimate(bbox) {
    const n = tileList(bbox, 0, MAX_Z).length;
    return { tiles: n, mb: Math.max(1, Math.round(n * 0.028)) };
  }

  async function fontsOf(style) {
    const fonts = new Set();
    for (const l of style.layers) {
      const tf = l.layout && l.layout['text-font'];
      if (Array.isArray(tf) && tf.every(x => typeof x === 'string')) fonts.add(tf.join(','));
    }
    return Array.from(fonts);
  }

  let job = null;

  async function download(area, onProgress, refresh) {
    if (job) throw new Error('Вече тече изтегляне');
    const myJob = { cancelled: false };
    job = myJob;
    try {
      const style = await getStyle(true);
      const keys = tileList(area.bbox, 0, MAX_Z);
      if (keys.length > MAX_TILES) throw new Error(`Районът е твърде голям (${keys.length} парчета). Разделете го на по-малки.`);
      // шрифтове и иконки
      const extra = [];
      for (const f of await fontsOf(style)) for (const r of GLYPH_RANGES) extra.push(`g/${f}/${r}`);
      if (meta.sprite) ['', '@2x'].forEach(s => { extra.push(`s/sprite${s}.json`); extra.push(`s/sprite${s}.png`); });
      for (const k of extra) {
        const have = await getRes(k).catch(() => null);
        if (have) continue;
        try { const data = await fetchBytes(remoteUrl(k)); if (data.byteLength) await putRes({ k, data, areas: ['*'] }); } catch (e) { /* без иконки картата пак работи */ }
      }
      let done = 0, bytes = 0, failed = 0;
      const queue = keys.slice();
      async function worker() {
        while (queue.length && !myJob.cancelled) {
          const k = queue.shift();
          let rec = await getRes(k).catch(() => null);
          if (rec && !refresh) {
            if (!rec.areas.includes(area.id)) { rec.areas.push(area.id); await putRes(rec); }
            bytes += rec.data.byteLength;
          } else {
            let data = null;
            for (let tryN = 0; tryN < 3 && data === null && !myJob.cancelled; tryN++) {
              try { data = await fetchBytes(remoteUrl(k)); } catch (e) { await new Promise(r => setTimeout(r, 800 * (tryN + 1))); }
            }
            if (data === null) failed++;
            else {
              const ar = rec ? Array.from(new Set(rec.areas.concat(area.id))) : [area.id];
              await putRes({ k, data, areas: ar });
              bytes += data.byteLength;
            }
          }
          done++;
          if (onProgress && (done % 8 === 0 || done === keys.length)) onProgress(done, keys.length, bytes);
        }
      }
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (myJob.cancelled) throw new Error('Спряно');
      const rec = Object.assign({}, area, { tiles: keys.length, bytes, at: Date.now(), failed });
      await P((await store('areas', 'readwrite')).put(rec));
      return rec;
    } finally {
      job = null;
    }
  }

  function cancel() { if (job) job.cancelled = true; }

  async function removeArea(id) {
    const d = await openDb();
    await new Promise((resolve, reject) => {
      const tx = d.transaction('res', 'readwrite');
      const req = tx.objectStore('res').openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        const v = cur.value;
        if (Array.isArray(v.areas) && v.areas.includes(id)) {
          v.areas = v.areas.filter(a => a !== id);
          if (!v.areas.length) cur.delete(); else cur.update(v);
        }
        cur.continue();
      };
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    await P((await store('areas', 'readwrite')).delete(id));
  }

  // ------------------------------------------------------------ екран
  function fmtMB(b) { return b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(b < 10485760 ? 1 : 0).replace('.', ',') + ' MB'; }

  function open() {
    let page;
    let list = [];
    let progress = null;
    const reload = async () => { list = await areas().catch(() => []); if (!page.closed) page.render(); };
    const body = () => {
      const wrap = h('div');
      const vec = (Settings.get('tiles') || 'osm') === 'vector';
      wrap.appendChild(h('div', { class: 'card' },
        h('div', { class: 'hint' }, 'Изтеглете картата за районите, в които работите. После се вижда и без интернет. Ползва се безплатната векторна карта на OpenFreeMap (данни от OpenStreetMap). Обикновената карта на OpenStreetMap не позволява изтегляне на едро, затова е тази.'),
        !supported() ? h('div', { class: 'alert' }, 'Този таблет не поддържа векторна карта (WebGL2). Изтеглянето няма да помогне.') : null,
        vec ? h('div', { class: 'hint', style: { marginTop: '8px' } }, '✓ Картата в момента е векторната.')
          : h('button', { class: 'btn primary block', style: { marginTop: '10px' }, onclick: () => { Settings.set('tiles', 'vector'); MapView.setTiles(); page.render(); } }, 'Ползвай векторната карта')));
      if (progress) {
        const pct = progress.total ? Math.round(progress.done / progress.total * 100) : 0;
        wrap.appendChild(h('div', { class: 'card' },
          h('div', { class: 'card-title' }, `Тегля „${progress.name}“…`),
          h('div', { class: 'free-bar', style: { height: '10px' } }, h('i', { style: { width: pct + '%', background: 'var(--primary)' } })),
          h('div', { class: 'hint', style: { marginTop: '6px' } }, `${progress.done} от ${progress.total} · ${fmtMB(progress.bytes)}`),
          h('button', { class: 'btn', style: { marginTop: '8px' }, onclick: () => cancel() }, 'Спри')));
      }
      const ul = h('ul', { class: 'list' });
      list.forEach(a => ul.appendChild(h('li', { class: 'li' },
        h('div', { class: 'grow', onclick: () => { page.close(true); MapView.map().fitBounds([[a.bbox[0], a.bbox[1]], [a.bbox[2], a.bbox[3]]]); } },
          h('div', { class: 't1' }, a.name),
          h('div', { class: 't2' }, `${fmtMB(a.bytes || 0)} · изтеглена ${fmtDate(a.at).slice(0, 10)}${a.failed ? ` · ${a.failed} парчета не се изтеглиха` : ''}`)),
        h('button', { class: 'btn small ghost', disabled: !!progress, onclick: () => start(a, true) }, 'Обнови'),
        h('button', { class: 'btn small ghost danger', disabled: !!progress, onclick: async () => {
          if (!(await confirmDialog(`Да се изтрие ли изтеглената карта „${a.name}“?`, 'Изтрий', true))) return;
          await removeArea(a.id); toast('Изтрита'); reload();
        } }, 'Изтрий'))));
      wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Изтеглени'),
        list.length ? ul : h('div', { class: 'hint' }, 'Още няма.'),
        h('button', { class: 'btn primary block', disabled: !!progress, style: { marginTop: '10px' }, html: ICONS.download + ' Изтегли район', onclick: () => choose() })));
      return wrap;
    };

    async function choose() {
      const opts = Store.areas().map(a => ({ label: a.name, sub: `≈ ${estimate(Areas.areaBox(a)).mb} MB`, value: 'a:' + a.id }));
      const v = await chooseDialog('Кой район?', [
        { label: 'Огради на картата', sub: 'местите и приближавате картата, докато рамката хване каквото трябва', value: 'frame' },
        ...opts,
      ]);
      if (!v) return;
      let area;
      if (v === 'frame') {
        page.hide(true);
        const bbox = await MapView.frameMode('Наместете картата така, че рамката да обхване района');
        page.hide(false);
        if (!bbox) return;
        const name = await promptDialog('Име на района', '', 'Напред', 'напр. Средец и селата на север');
        if (!name) return;
        area = { id: uid('m'), name: name.trim(), bbox };
      } else {
        const a = Store.get(v.slice(2));
        area = { id: 'area-' + a.id, name: a.name, bbox: Areas.areaBox(a) };
      }
      start(area);
    }

    async function start(area, refresh) {
      const est = estimate(area.bbox);
      if (est.tiles > MAX_TILES) { toast('Районът е твърде голям. Изберете по-малък.', 'error'); return; }
      if (!(await confirmDialog(`„${area.name}“: около ${est.mb} MB. По-добре през Wi-Fi. ${refresh ? 'Да изтегля ли наново?' : 'Да започна ли?'}`, 'Изтегли'))) return;
      progress = { name: area.name, done: 0, total: est.tiles, bytes: 0 };
      page.render();
      try {
        const rec = await download({ id: area.id, name: area.name, bbox: area.bbox }, (d, t, b) => { progress.done = d; progress.total = t; progress.bytes = b; if (!page.closed) page.render(); }, refresh);
        toast(`Изтеглено: ${fmtMB(rec.bytes)}` + (rec.failed ? ` (${rec.failed} не успяха — натиснете „Обнови“)` : ' ✓'));
        if ((Settings.get('tiles') || 'osm') !== 'vector') { Settings.set('tiles', 'vector'); MapView.setTiles(); }
      } catch (e) {
        toast(e.message, 'error');
      }
      progress = null;
      reload();
    }

    page = UI.openPage({ title: 'Карта без интернет', body });
    reload();
  }

  async function usage() {
    const l = await areas().catch(() => []);
    return l.reduce((a, x) => a + (x.bytes || 0), 0);
  }

  return { open, layer, supported, download, removeArea, areas, estimate, tileList, usage, cancel };
})();
