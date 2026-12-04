'use strict';
/*
 * Синхронизация. Всеки телефон пази всичко у себе си; при синхронизация праща своите
 * промени и получава промените на колегите. При конфликт печели по-новата промяна.
 *
 * Къде може да стоят общите данни (Settings 'syncKind'):
 *   local    — никъде, само в телефона
 *   google   — Google Drive през скрипта google-apps-script/Code.gs
 *   server   — собствен сървър (server/pon-karta-server.js), същият протокол като Google
 *   supabase — база в Supabase (supabase/pon-karta.sql), функцията pk_api
 */

const Sync = (() => {
  const state = { status: 'off', error: '', lastSync: 0, running: false };
  const listeners = new Set();
  let timer = null;

  function emit() { listeners.forEach(fn => { try { fn(state); } catch (e) { console.error(e); } }); }

  // Дневник на синхронизацията (последните 40 реда) — за проверка какво става
  const LOG_KEY = 'ponkarta.synclog';
  let logLines = [];
  try { logLines = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (e) { logLines = []; }
  function log(msg) {
    logLines.push({ t: Date.now(), m: msg });
    if (logLines.length > 40) logLines = logLines.slice(-40);
    try { localStorage.setItem(LOG_KEY, JSON.stringify(logLines)); } catch (e) { /* няма място */ }
  }

  const KINDS = {
    local: 'Само в този телефон',
    google: 'Google Drive',
    server: 'Собствен сървър',
    supabase: 'Supabase',
  };

  /** Къде стоят данните. При стари настройки (без syncKind) се познава по адреса. */
  function kind() {
    const s = Settings.all();
    if (KINDS[s.syncKind]) return s.syncKind;
    const url = (s.syncUrl || '').trim();
    if (!url) return 'local';
    return /script\.google(usercontent)?\.com/.test(url) ? 'google' : 'server';
  }

  function configured() {
    const s = Settings.all();
    const k = kind();
    if (k === 'local') return false;
    if (k === 'supabase') return !!((s.supaUrl || '').trim() && (s.supaKey || '').trim() && s.syncPass);
    return !!(s.syncUrl && s.syncUrl.trim() && s.syncPass);
  }

  /** Проверява как изглежда адресът. Връща текст с проблема или '' ако е наред */
  function urlProblem(url) {
    if (!url) return kind() === 'server' ? 'Не е въведен адрес на сървъра.' : 'Не е въведен адрес на скрипта.';
    if (/\s/.test(url)) return 'В адреса има интервал.';
    if (!/^https?:\/\//.test(url)) return kind() === 'server' ? 'Адресът трябва да започва с http:// или https://' : 'Адресът трябва да започва с https://';
    if (/script\.googleusercontent\.com/.test(url)) {
      return 'Това е адресът след пренасочване (googleusercontent). Трябва адресът от Deploy → Manage deployments → Web app URL. Започва с https://script.google.com/macros/s/ и завършва на /exec.';
    }
    if (/script\.google\.com/.test(url)) {
      if (/\/dev\/?$/.test(url)) return 'Това е тестовият адрес (/dev). Трябва адресът от Deploy, който завършва на /exec.';
      if (/\/edit/.test(url)) return 'Това е адресът на редактора. Трябва адресът от Deploy, който завършва на /exec.';
      if (!/\/exec\/?$/.test(url)) return 'Адресът трябва да завършва на /exec.';
    }
    return '';
  }

  // Заявки през Android частта (заобикалят ограниченията на WebView)
  const pendingNative = {};
  window.__nativeHttpDone = (id, status, text, err) => {
    const p = pendingNative[id];
    if (!p) return;
    clearTimeout(p.timer);
    delete pendingNative[id];
    if (err) p.reject(new Error(nativeErrorText(err)));
    else p.resolve({ status, text });
  };

  function nativeErrorText(err) {
    if (err === 'nohost') return 'Няма интернет или Google не се отваря от тази мрежа.';
    if (err === 'timeout') return 'Сървърът не отговори навреме. Опитайте пак.';
    if (err.startsWith('ssl')) return 'Проблем със сигурната връзка. Проверете датата и часа на таблета.';
    return 'Грешка при връзката (' + err.replace(/^other:/, '') + ')';
  }

  function nativeGet(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = uid('h');
      const timer = setTimeout(() => {
        delete pendingNative[id];
        reject(new Error('Сървърът не отговори навреме. Опитайте пак.'));
      }, timeoutMs + 5000);
      pendingNative[id] = { resolve, reject, timer };
      window.AndroidBridge.http(id, 'GET', url, null, timeoutMs);
    });
  }

  async function webGet(url, timeoutMs) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: ctrl ? ctrl.signal : undefined });
      return { status: res.status, text: await res.text() };
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Сървърът не отговори навреме. Опитайте пак.');
      if (navigator.onLine === false) throw new Error('Няма интернет.');
      if (kind() === 'server') throw new Error('Няма връзка със сървъра. Проверете адреса и дали програмата на сървъра работи.');
      throw new Error('Няма връзка със скрипта. Проверете адреса и дали в Deploy „Who has access“ е „Anyone“.');
    } finally {
      if (t) clearTimeout(t);
    }
  }

  /** Една GET заявка → разчетен отговор от скрипта */
  async function getJson(url, timeoutMs) {
    const useNative = Native.has() && typeof window.AndroidBridge.http === 'function';
    const res = useNative ? await nativeGet(url, timeoutMs) : await webGet(url, timeoutMs);
    const txt = res.text || '';
    let data;
    try { data = JSON.parse(txt); }
    catch (e) {
      if (res.status === 401 || res.status === 403 || /accounts\.google\.com|ServiceLogin|signin/i.test(txt)) {
        throw new Error('Скриптът иска вход в Google. В Deploy → Manage deployments сложете „Who has access: Anyone“ и New version.');
      }
      if (res.status === 404 || /unable to open the file/i.test(txt)) throw new Error('Грешен адрес на скрипта. Копирайте наново адреса от Deploy (завършва на /exec).');
      if (/Script function not found/i.test(txt)) throw new Error('Кодът не е запазен преди публикуването. Запазете (Ctrl+S) и направете Deploy с New version.');
      if (/<html/i.test(txt)) throw new Error('Скриптът върна страница вместо данни (код ' + res.status + '). Проверете Deploy: Execute as „Me“, Who has access „Anyone“.');
      throw new Error('Неразбираем отговор от сървъра (код ' + res.status + ').');
    }
    if (data && data.app && !data.api) {
      throw new Error('Скриптът в Google е стара версия. Поставете новия Code.gs (запазете паролата си) и направете Deploy → Manage deployments → New version.');
    }
    return data;
  }

  // ------------------------------------------------------------ кодиране на заявката
  function bytesToB64url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
  }

  async function encode(obj) {
    const json = JSON.stringify(obj);
    if (typeof CompressionStream !== 'undefined') {
      try {
        const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
        const buf = new Uint8Array(await new Response(stream).arrayBuffer());
        return { d: bytesToB64url(buf), z: '1' };
      } catch (e) { /* ще пратим некомпресирано */ }
    }
    return { d: bytesToB64url(new TextEncoder().encode(json)), z: '0' };
  }

  const PART = 7000; // Google приема адреси до ~12 000 знака

  /**
   * Праща заявка към скрипта само с GET (пренасочването на Google не може да я развали).
   * Голямата заявка се праща на части; последната част връща отговора.
   */
  /** Готовите адреси на заявката (без r=…). Голямата заявка става няколко части. */
  async function buildUrls(action, payload) {
    const s = Settings.all();
    const url = (s.syncUrl || '').trim();
    const bad = urlProblem(url);
    if (bad) throw new Error(bad);
    const sep = url.includes('?') ? '&' : '?';
    const enc = await encode(Object.assign({}, payload, { action, password: s.syncPass || '' }));
    if (enc.d.length <= PART) return [`${url}${sep}z=${enc.z}&p=${encodeURIComponent(enc.d)}`];
    const id = uid('u');
    const parts = [];
    for (let i = 0; i < enc.d.length; i += PART) parts.push(enc.d.slice(i, i + PART));
    return parts.map((p, i) => `${url}${sep}u=${id}&i=${i}&n=${parts.length}&z=${enc.z}&d=${encodeURIComponent(p)}`);
  }

  // ------------------------------------------------------------ Supabase
  /** Проверява адреса и ключа за Supabase. Връща текст с проблема или '' */
  function supaProblem(url, key) {
    url = (url || '').trim();
    key = (key || '').trim();
    if (!url) return 'Не е въведен адресът на проекта (Project URL).';
    if (!/^https?:\/\/[^/\s]+/.test(url)) return 'Адресът на проекта започва с https:// (например https://abcd1234.supabase.co).';
    if (/supabase\.com\/dashboard/.test(url)) return 'Това е адресът на таблото. Трябва Project URL от Project Settings → API (завършва на .supabase.co).';
    if (!key) return 'Не е въведен ключът.';
    if (/^sb_secret_/.test(key)) return 'Това е тайният ключ (secret). Сложете публичния: publishable или anon.';
    if (/^eyJ/.test(key)) {
      try {
        const body = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (body.role === 'service_role') return 'Това е тайният ключ (service_role). Сложете публичния: anon.';
      } catch (e) { return 'Ключът изглежда непълен. Копирайте го наново.'; }
    }
    return '';
  }

  function supaBase(url) {
    return url.trim().replace(/\/+$/, '').replace(/\/rest\/v1.*$/, '');
  }

  async function supaCall(action, payload, timeoutMs) {
    const s = Settings.all();
    const bad = supaProblem(s.supaUrl, s.supaKey);
    if (bad) throw new Error(bad);
    const key = s.supaKey.trim();
    const headers = { 'Content-Type': 'application/json', apikey: key };
    // старите ключове (anon) са JWT и вървят и като Bearer; новите (sb_publishable_…) — само в apikey
    if (/^eyJ/.test(key)) headers.Authorization = 'Bearer ' + key;
    const body = JSON.stringify({ req: Object.assign({}, payload, { action, password: s.syncPass || '' }) });
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    let res, txt;
    try {
      res = await fetch(supaBase(s.supaUrl) + '/rest/v1/rpc/pk_api', { method: 'POST', headers, body, signal: ctrl ? ctrl.signal : undefined });
      txt = await res.text();
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Supabase не отговори навреме. Опитайте пак.');
      if (navigator.onLine === false) throw new Error('Няма интернет.');
      throw new Error('Няма връзка със Supabase. Проверете адреса на проекта. Безплатните проекти заспиват след седмица без работа — влезте в supabase.com и натиснете „Restore“.');
    } finally {
      if (t) clearTimeout(t);
    }
    let data = null;
    try { data = JSON.parse(txt); } catch (e) { /* */ }
    if (res.ok && data && typeof data === 'object' && 'ok' in data) return data;
    const code = data && data.code;
    const msg = (data && (data.message || data.msg || data.error)) || '';
    if (code === 'PGRST202' || res.status === 404) throw new Error('В Supabase я няма функцията pk_api. Пуснете файла supabase/pon-karta.sql в SQL Editor.');
    if (res.status === 401 || res.status === 403 || /api ?key|jwt/i.test(msg)) throw new Error('Supabase не прие ключа. Копирайте наново publishable (или anon) ключа от Project Settings → API.');
    if (code === '57014') throw new Error('Supabase прекъсна заявката (твърде дълга). Опитайте пак.');
    if (res.status === 540 || res.status === 503) throw new Error('Проектът в Supabase е заспал. Влезте в supabase.com и натиснете „Restore“.');
    throw new Error('Грешка от Supabase (код ' + res.status + ')' + (msg ? ': ' + msg : '') + '.');
  }

  async function call(action, payload, timeoutMs) {
    timeoutMs = timeoutMs || 90000;
    if (kind() === 'supabase') {
      const r = await supaCall(action, payload, timeoutMs);
      if (!r.ok) throw new Error(r.error || 'Грешка на сървъра');
      return r;
    }
    const urls = await buildUrls(action, payload);
    const fresh = (u) => `${u}&r=${uid('')}`;
    let data;
    if (urls.length === 1) {
      data = await getJson(fresh(urls[0]), timeoutMs);
    } else {
      const n = urls.length;
      const sendPart = (i) => getJson(fresh(urls[i]), timeoutMs);
      for (let i = 0; i < n - 1; i++) {
        const r = await sendPart(i);
        if (!r.ok) throw new Error(r.error || 'Грешка при изпращане');
        if (progressCb) progressCb(i + 1, n);
      }
      data = await sendPart(n - 1);
      if (!data.ok && Array.isArray(data.missing) && data.missing.length) {
        for (const i of data.missing) if (i < n - 1) await sendPart(i);
        data = await sendPart(n - 1);
      }
    }
    if (!data.ok) throw new Error(data.error || 'Грешка на сървъра');
    return data;
  }

  let progressCb = null;

  function clean(o) {
    const c = Object.assign({}, o);
    delete c.rev;
    return c;
  }

  async function syncNow(manual) {
    if (state.running) return;
    if (!configured()) {
      state.status = 'off';
      emit();
      if (manual) toast('Синхронизацията не е настроена — Меню → Настройки', 'error');
      return;
    }
    state.running = true;
    state.status = 'syncing';
    emit();
    const hadNodes = Store.nodes().length;
    let pulled = 0;
    let retriedFull = false;
    try {
      let rounds = 0;
      // пращаме на порции, за да не е твърде голяма една заявка
      while (rounds++ < 50) {
        const ids = Array.from(Store.dirty).slice(0, 500);
        const changes = ids.map(id => Store.getRaw(id)).filter(Boolean).map(clean);
        const since = Store.meta.rev || 0;
        const res = await call('sync', { since, sid: Store.meta.sid || '', changes });

        if (res.reset) {
          // нов или друг сървър: качваме всичко, което имаме, и изтегляме всичко
          log(`Сървърът е нов за този телефон (${String(res.sid || '').slice(0, 8)}). Качвам всичко отначало.`);
          Store.setMeta('sid', res.sid);
          Store.setMeta('rev', 0);
          Store.markAllDirty();
          continue;
        }

        // кои от пратените сървърът реално е записал (трябва да ги има в отговора)
        const back = new Map((res.objects || []).map(o => [o.id, o]));
        let notConfirmed = 0;
        for (const c of changes) {
          const o = back.get(c.id);
          if (o && (o.updatedAt || 0) >= (c.updatedAt || 0)) {
            const cur = Store.getRaw(c.id);
            if (cur && cur.updatedAt === c.updatedAt) Store.dirty.delete(c.id);
          } else {
            notConfirmed++;
          }
        }
        log(`Пратени ${changes.length}, приети ${res.accepted != null ? res.accepted : '?'}, получени ${(res.objects || []).length}, номер на сървъра ${res.rev}` +
          (notConfirmed ? `, непотвърдени ${notConfirmed}` : ''));
        // промените на колегите
        let changed = false;
        for (const o of res.objects || []) {
          if (Store.dirty.has(o.id)) {
            const cur = Store.getRaw(o.id);
            if (cur && (cur.updatedAt || 0) > (o.updatedAt || 0)) continue; // имаме по-нова локална промяна
            Store.dirty.delete(o.id);
          }
          const cur = Store.getRaw(o.id);
          if (cur && cur.updatedAt === o.updatedAt && !!cur.deleted === !!o.deleted) {
            if (cur.rev !== o.rev) { cur.rev = o.rev; Store.putRemote(cur); }
            continue;
          }
          Store.putRemote(o);
          changed = true;
          if (o.kind === 'node') pulled++;
        }
        Store.setMeta('rev', res.rev || 0);
        Store.setMeta('dirty', Array.from(Store.dirty));
        if (changed) Store.emit();
        if (notConfirmed) {
          if (!retriedFull) {
            // взимаме всичко от сървъра и пробваме още веднъж
            retriedFull = true;
            Store.setMeta('rev', 0);
            continue;
          }
          throw new Error(`Сървърът не записа ${notConfirmed} ${notConfirmed === 1 ? 'промяна' : 'промени'}. Те остават в телефона. Вижте дневника в Настройки.`);
        }
        if (Store.dirty.size === 0 || changes.length === 0) break;
      }
      await uploadPhotos();
      state.status = 'ok';
      state.error = '';
      state.lastSync = Date.now();
      if (pulled && hadNodes === 0 && Store.nodes().length) {
        // празно приложение (ново или преинсталирано) — показваме изтеглената мрежа
        setTimeout(() => MapView.fitAll(), 300);
        toast(`Изтеглени ${Store.nodes().length} обекта ✓`);
      } else if (manual) {
        toast(pulled ? `Синхронизирано ✓ (${pulled} промени от колегите)` : 'Синхронизирано ✓');
      }
    } catch (e) {
      state.status = 'error';
      state.error = e.message || String(e);
      log('Грешка: ' + state.error);
      if (manual) toast(state.error, 'error');
    } finally {
      state.running = false;
      emit();
    }
  }

  async function uploadPhotos() {
    const ids = await Store.unsyncedPhotos();
    for (const id of ids) {
      const p = await Store.getPhoto(id);
      if (!p || !p.blob) continue;
      const owner = Store.nodes().find(n => (n.photos || []).includes(id));
      const data = await blobToBase64(p.blob);
      await call('putPhoto', { id, name: owner ? Model.nodeLabel(owner) : '', data }, 120000);
      await Store.markPhotoSynced(id);
    }
  }

  /** Изтегля снимка от Drive, ако я няма в телефона */
  async function fetchPhoto(id) {
    const res = await call('getPhoto', { id }, 120000);
    const blob = base64ToBlob(res.data, 'image/jpeg');
    await Store.putPhoto(id, blob, true);
    return blob;
  }

  async function test() {
    return call('ping', {}, 30000);
  }

  function pendingCount() { return Store.dirty.size; }

  /**
   * При излизане от приложението: ако е включено „качвай във фона“, подготвя заявката
   * и я дава на Android, който я праща, когато има интернет.
   */
  async function queueBackground() {
    const B = window.AndroidBridge;
    if (!B || !B.queueUpload) return;
    try {
      if (!Settings.get('bgUpload') || kind() === 'supabase' || !configured() || !Store.dirty.size || !Store.meta.sid) { B.clearUpload(); return; }
      const changes = Array.from(Store.dirty).slice(0, 3000).map(id => Store.getRaw(id)).filter(Boolean).map(clean);
      const urls = await buildUrls('sync', { since: Store.meta.rev || 0, sid: Store.meta.sid, changes, pushOnly: true });
      B.queueUpload(JSON.stringify(urls));
    } catch (e) { /* не е страшно — ще се прати при следващото отваряне */ }
  }
  function cancelBackground() {
    try { if (window.AndroidBridge && window.AndroidBridge.clearUpload) window.AndroidBridge.clearUpload(); } catch (e) { /* */ }
  }

  const soon = debounce(() => { if (Settings.get('autoSync')) syncNow(false); }, 4000);

  function start() {
    state.status = configured() ? 'idle' : 'off';
    emit();
    if (!timer) {
      timer = setInterval(() => {
        if (Settings.get('autoSync') && configured() && navigator.onLine !== false) syncNow(false);
      }, 60000);
      window.addEventListener('online', () => { if (Settings.get('autoSync') && configured()) syncNow(false); });
      Store.onChange(() => { if (Store.dirty.size && configured()) soon(); emit(); });
    }
    if (configured() && Settings.get('autoSync')) setTimeout(() => syncNow(false), 1500);
  }

  return {
    state, start, syncNow, fetchPhoto, test, configured, pendingCount, urlProblem, supaProblem, queueBackground, cancelBackground,
    kind, KINDS,
    log, logLines: () => logLines.slice(),
    onChange: (fn) => listeners.add(fn),
    resetAndPull: async () => {
      Store.setMeta('rev', 0);
      Store.markAllDirty();
      await syncNow(true);
    },
  };
})();
