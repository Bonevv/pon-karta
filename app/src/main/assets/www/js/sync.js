'use strict';
/*
 * Синхронизация с Google Drive през скрипта (google-apps-script/Code.gs).
 * Всеки телефон пази всичко у себе си; при синхронизация праща своите промени
 * и получава промените на колегите. При конфликт печели по-новата промяна.
 */

const Sync = (() => {
  const state = { status: 'off', error: '', lastSync: 0, running: false };
  const listeners = new Set();
  let timer = null;

  function emit() { listeners.forEach(fn => { try { fn(state); } catch (e) { console.error(e); } }); }

  function configured() {
    const s = Settings.all();
    return !!(s.syncUrl && s.syncUrl.trim() && s.syncPass);
  }

  /** Проверява как изглежда адресът. Връща текст с проблема или '' ако е наред */
  function urlProblem(url) {
    if (!url) return 'Не е въведен адрес на скрипта.';
    if (/\s/.test(url)) return 'В адреса има интервал.';
    if (!/^https?:\/\//.test(url)) return 'Адресът трябва да започва с https://';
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

  function nativeHttp(url, body, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = uid('h');
      const timer = setTimeout(() => {
        delete pendingNative[id];
        reject(new Error('Сървърът не отговори навреме. Опитайте пак.'));
      }, timeoutMs + 5000);
      pendingNative[id] = { resolve, reject, timer };
      window.AndroidBridge.http(id, 'POST', url, body, timeoutMs);
    });
  }

  async function webHttp(url, body, timeoutMs) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
        signal: ctrl ? ctrl.signal : undefined,
      });
      return { status: res.status, text: await res.text() };
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Сървърът не отговори навреме. Опитайте пак.');
      if (navigator.onLine === false) throw new Error('Няма интернет.');
      throw new Error('Няма връзка със скрипта. Проверете адреса и дали в Deploy „Who has access“ е „Anyone“.');
    } finally {
      if (t) clearTimeout(t);
    }
  }

  async function call(action, payload, timeoutMs) {
    const s = Settings.all();
    const url = (s.syncUrl || '').trim();
    const bad = urlProblem(url);
    if (bad) throw new Error(bad);
    timeoutMs = timeoutMs || 90000;
    const body = JSON.stringify(Object.assign({}, payload, { action, password: s.syncPass || '' }));
    const useNative = Native.has() && typeof window.AndroidBridge.http === 'function';
    const res = useNative ? await nativeHttp(url, body, timeoutMs) : await webHttp(url, body, timeoutMs);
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
    if (!data.ok) throw new Error(data.error || 'Грешка на сървъра');
    return data;
  }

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
    try {
      let rounds = 0;
      // пращаме на порции, за да не е твърде голяма една заявка
      while (rounds++ < 50) {
        const ids = Array.from(Store.dirty).slice(0, 500);
        const changes = ids.map(id => Store.getRaw(id)).filter(Boolean).map(clean);
        const res = await call('sync', { since: Store.meta.rev || 0, sid: Store.meta.sid || '', changes });

        if (res.reset) {
          // нов или друг сървър: качваме всичко, което имаме, и изтегляме всичко
          Store.setMeta('sid', res.sid);
          Store.setMeta('rev', 0);
          Store.markAllDirty();
          continue;
        }

        // изпратените записи вече са на сървъра
        for (const c of changes) {
          const cur = Store.getRaw(c.id);
          if (cur && cur.updatedAt === c.updatedAt) Store.dirty.delete(c.id);
        }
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
        }
        Store.setMeta('rev', res.rev || 0);
        Store.setMeta('dirty', Array.from(Store.dirty));
        if (changed) Store.emit();
        if (Store.dirty.size === 0 || changes.length === 0) break;
      }
      await uploadPhotos();
      state.status = 'ok';
      state.error = '';
      state.lastSync = Date.now();
      if (manual) toast('Синхронизирано ✓');
    } catch (e) {
      state.status = 'error';
      state.error = e.message || String(e);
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
    state, start, syncNow, fetchPhoto, test, configured, pendingCount, urlProblem,
    onChange: (fn) => listeners.add(fn),
    resetAndPull: async () => {
      Store.setMeta('rev', 0);
      Store.markAllDirty();
      await syncNow(true);
    },
  };
})();
