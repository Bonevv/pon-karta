'use strict';
/*
 * Съхранение на данните в телефона (IndexedDB) + локални настройки.
 *
 * Записи (всички имат id, kind, updatedAt, updatedBy, по желание deleted:true):
 *   node   — обект на картата: {type, name, lat, lng, f:{поле:стойност}, photos:[id], splitters:[...], ports:[...], tx}
 *   cable  — кабел между два обекта: {from, to, name, fibers, main, map:{влакно: източник}, path:[[lat,lng]], len, f:{}}
 *   config — общи настройки за екипа (полета, цветов код, скрити видове)
 *
 * Източник (откъде идва сигналът в дадено влакно, в обекта „от“):
 *   {t:'olt', p:'0/1/3'}        — PON порт на OLT
 *   {t:'sp',  s:splitterId, p:3} — изход 3 на сплитер в обекта
 *   {t:'f',   c:cableId, f:5}   — влакно 5 от кабел, който влиза в обекта (заварка / преминаване)
 */

const Settings = (() => {
  const KEY = 'ponkarta.settings';
  const defaults = {
    userName: '',
    syncUrl: '',
    syncPass: '',
    autoSync: true,
    tiles: 'osm',
    tileUrl: '',
    layers: Object.assign({}, DEFAULT_LAYERS),
    overlays: {},
    links: 'faded',
    view: null,
    onboarded: false,
  };
  let s;
  try { s = Object.assign({}, defaults, JSON.parse(localStorage.getItem(KEY) || '{}')); }
  catch (e) { s = Object.assign({}, defaults); }
  s.layers = Object.assign({}, DEFAULT_LAYERS, s.layers || {});
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* няма място */ }
  }
  return {
    get: (k) => s[k],
    set: (k, v) => { s[k] = v; save(); },
    all: () => s,
  };
})();

const Store = (() => {
  const DB_NAME = 'ponkarta';
  let db = null;
  const objs = new Map();
  const dirty = new Set();
  const meta = { rev: 0, sid: null };
  const listeners = new Set();
  let index = null;

  // ------------------------------------------------------------ IndexedDB
  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('objects')) d.createObjectStore('objects', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'k' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function tx(store, mode, fn) {
    return new Promise((resolve, reject) => {
      if (!db) { reject(new Error('Базата не е отворена')); return; }
      const t = db.transaction(store, mode);
      const st = t.objectStore(store);
      let result;
      Promise.resolve(fn(st)).then(r => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  function reqP(r) {
    return new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }

  function writeErr(e) {
    console.error(e);
    toast('Грешка при запис в паметта на телефона', 'error');
  }

  async function load() {
    db = await openDb();
    const list = await tx('objects', 'readonly', st => reqP(st.getAll()));
    objs.clear();
    for (const o of list) objs.set(o.id, o);
    const metas = await tx('meta', 'readonly', st => reqP(st.getAll()));
    for (const m of metas) {
      if (m.k === 'rev') meta.rev = m.v || 0;
      if (m.k === 'sid') meta.sid = m.v || null;
      if (m.k === 'dirty') (m.v || []).forEach(id => dirty.add(id));
    }
    index = null;
  }

  function persistObj(o) {
    tx('objects', 'readwrite', st => { st.put(o); }).catch(writeErr);
  }

  const persistDirty = debounce(() => {
    tx('meta', 'readwrite', st => { st.put({ k: 'dirty', v: Array.from(dirty) }); }).catch(writeErr);
  }, 300);

  function setMeta(k, v) {
    meta[k] = v;
    tx('meta', 'readwrite', st => { st.put({ k, v }); }).catch(writeErr);
  }

  // ------------------------------------------------------------ индекси
  function buildIndex() {
    const from = new Map(), to = new Map();
    for (const o of objs.values()) {
      if (o.deleted || o.kind !== 'cable') continue;
      if (!from.has(o.from)) from.set(o.from, []);
      if (!to.has(o.to)) to.set(o.to, []);
      from.get(o.from).push(o);
      to.get(o.to).push(o);
    }
    const byCreated = (a, b) => (a.createdAt || 0) - (b.createdAt || 0);
    from.forEach(l => l.sort(byCreated));
    to.forEach(l => l.sort(byCreated));
    index = { from, to };
  }

  // ------------------------------------------------------------ промени
  const emit = debounce(() => { listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }, 30);

  function stamp(o) {
    const prev = objs.get(o.id);
    const now = Date.now();
    o.updatedAt = Math.max(now, prev && prev.updatedAt ? prev.updatedAt + 1 : 0);
    o.updatedBy = Settings.get('userName') || '';
    if (!o.createdAt) o.createdAt = prev && prev.createdAt ? prev.createdAt : now;
    if (!o.createdBy) o.createdBy = prev && prev.createdBy ? prev.createdBy : o.updatedBy;
  }

  function save(o) {
    stamp(o);
    delete o.rev;
    objs.set(o.id, o);
    dirty.add(o.id);
    index = null;
    persistObj(o);
    persistDirty();
    emit();
    return o;
  }

  /**
   * Изтриване. Записът остава като „изтрит“, за да разберат и другите таблети.
   * 30 дни пази и пълните си данни (trash), за да може да се върне от Кошчето.
   * opts.batch — общ номер за неща, изтрити заедно (обект + кабелите му); opts.label — име на групата
   * opts.noTrash — без кошче (напр. примерните данни)
   */
  function remove(id, opts) {
    opts = opts || {};
    const prev = objs.get(id);
    if (!prev || prev.deleted) return;
    const o = { id, kind: prev.kind, deleted: true, createdAt: prev.createdAt };
    if (prev.kind === 'node') { o.name = prev.name; o.type = prev.type; }
    if (!opts.noTrash) {
      const copy = Object.assign({}, prev);
      ['rev', 'trash', 'batch', 'batchLabel', 'deletedAt', 'deletedBy'].forEach(k => delete copy[k]);
      o.trash = copy;
      o.batch = opts.batch || uid('del');
      if (opts.label) o.batchLabel = String(opts.label).slice(0, 80); // име на групата в Кошчето („Всичко в района …“)
      o.deletedAt = Date.now();
      o.deletedBy = Settings.get('userName') || '';
    }
    save(o);
  }

  /** Връща изтрит запис от кошчето */
  function restore(id) {
    const o = objs.get(id);
    if (!o || !o.deleted || !o.trash) return null;
    return save(Object.assign({}, o.trash));
  }

  /** Записите в кошчето (последните 30 дни) */
  function trash() {
    const limit = Date.now() - TRASH_DAYS * 86400000;
    return Array.from(objs.values()).filter(o => o.deleted && o.trash && (o.deletedAt || o.updatedAt || 0) > limit);
  }

  /** Старите копия в кошчето се махат от таблета (сървърът прави същото) */
  function purgeTrash() {
    const limit = Date.now() - TRASH_DAYS * 86400000;
    for (const o of objs.values()) {
      if (o.deleted && o.trash && (o.deletedAt || o.updatedAt || 0) < limit) {
        delete o.trash;
        persistObj(o);
      }
    }
  }

  /** Запис, дошъл от сървъра — не се маркира като непратен */
  function putRemote(o) {
    objs.set(o.id, o);
    index = null;
    persistObj(o);
  }

  /** Внасяне от архив: по-новият запис печели; внесеното се праща при следваща синхронизация */
  function importObjs(list) {
    let n = 0;
    for (const o of list) {
      if (!o || typeof o.id !== 'string' || !o.kind) continue;
      const cur = objs.get(o.id);
      if (cur && (cur.updatedAt || 0) >= (o.updatedAt || 0)) continue;
      const c = Object.assign({}, o);
      delete c.rev;
      objs.set(c.id, c);
      dirty.add(c.id);
      persistObj(c);
      n++;
    }
    index = null;
    persistDirty();
    emit();
    return n;
  }

  function markAllDirty() {
    for (const id of objs.keys()) dirty.add(id);
    persistDirty();
  }

  // ------------------------------------------------------------ снимки
  function putPhoto(id, blob, synced) {
    return tx('photos', 'readwrite', st => { st.put({ id, blob, synced: !!synced, at: Date.now() }); });
  }
  function getPhoto(id) {
    return tx('photos', 'readonly', st => reqP(st.get(id)));
  }
  function unsyncedPhotos() {
    return tx('photos', 'readonly', st => reqP(st.getAll())).then(l => l.filter(p => !p.synced).map(p => p.id));
  }
  function markPhotoSynced(id) {
    return getPhoto(id).then(p => {
      if (p) return tx('photos', 'readwrite', st => { p.synced = true; st.put(p); });
    });
  }

  // ------------------------------------------------------------ достъп
  function get(id) {
    const o = objs.get(id);
    return o && !o.deleted ? o : null;
  }

  return {
    load, save, remove, restore, trash, purgeTrash, putRemote, markAllDirty, importObjs,
    get,
    getRaw: (id) => objs.get(id) || null,
    nodes: () => Array.from(objs.values()).filter(o => o.kind === 'node' && !o.deleted),
    cables: () => Array.from(objs.values()).filter(o => o.kind === 'cable' && !o.deleted),
    areas: () => Array.from(objs.values()).filter(o => o.kind === 'area' && !o.deleted)
      .sort((a, b) => (a.order || 0) - (b.order || 0) || cmpName(a.name, b.name)),
    allRaw: () => Array.from(objs.values()),
    cablesFrom: (nodeId) => { if (!index) buildIndex(); return index.from.get(nodeId) || []; },
    cablesTo: (nodeId) => { if (!index) buildIndex(); return index.to.get(nodeId) || []; },
    config: () => {
      const c = get('config') || {};
      const fields = Object.assign({}, DEFAULT_FIELDS, c.fields || {});
      return {
        fields,
        colors: c.colors || 'tia',
        hidden: c.hidden || [],
        raw: c,
      };
    },
    saveConfig: (patch) => {
      const cur = Object.assign({ id: 'config', kind: 'config' }, get('config') || {});
      save(Object.assign(cur, patch));
    },
    dirty, meta, setMeta,
    onChange: (fn) => listeners.add(fn),
    emit,
    putPhoto, getPhoto, unsyncedPhotos, markPhotoSynced,
    allPhotos: () => tx('photos', 'readonly', st => reqP(st.getAll())),
  };
})();
