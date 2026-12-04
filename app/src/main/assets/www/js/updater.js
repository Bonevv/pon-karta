'use strict';
/* Обновяване от GitHub: проверява за нова версия в Releases, сваля я и отваря инсталатора */

const Updater = (() => {
  const DAY = 12 * 3600 * 1000;
  let busy = false;

  function repo() { return (Settings.get('updateRepo') || UPDATE_REPO || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/+$/, ''); }
  function token() { return (Settings.get('updateToken') || '').trim(); }
  function canUpdate() { return Native.has() && typeof window.AndroidBridge.downloadUpdate === 'function'; }

  function current() {
    const v = Native.version();
    return /^\d/.test(v) ? v : '0';
  }

  /** Сравнява версии като 1.0.12 и 1.0.9 */
  function cmp(a, b) {
    const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i] || 0, y = pb[i] || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }

  async function latest() {
    const r = repo();
    if (!/^[\w.-]+\/[\w.-]+$/.test(r)) throw new Error('В Настройки → Обновяване въведете хранилището като „потребител/име“');
    const headers = { Accept: 'application/vnd.github+json' };
    if (token()) headers.Authorization = 'Bearer ' + token();
    let res;
    try { res = await fetch(`https://api.github.com/repos/${r}/releases/latest`, { headers }); }
    catch (e) { throw new Error('Няма връзка с GitHub'); }
    if (res.status === 404) throw new Error(token() ? 'Не намирам версия в това хранилище' : 'Не намирам версия. Ако хранилището е частно, въведете ключ за достъп в Настройки → Обновяване.');
    if (res.status === 401) throw new Error('Ключът за достъп до GitHub е грешен или изтекъл');
    if (res.status === 403) throw new Error('GitHub не позволява проверка в момента. Опитайте след малко.');
    if (!res.ok) throw new Error('GitHub отговори с код ' + res.status);
    const rel = await res.json();
    const asset = (rel.assets || []).find(a => /\.apk$/i.test(a.name));
    return {
      version: String(rel.tag_name || '').replace(/^v/i, ''),
      asset,
      url: asset ? (token() ? asset.url : asset.browser_download_url) : null,
      size: asset ? asset.size : 0,
    };
  }

  async function check(manual) {
    if (busy) return;
    if (!canUpdate()) { if (manual) toast('Обновяването работи само в приложението на телефона'); return; }
    busy = true;
    try {
      const L = await latest();
      Settings.set('updateChecked', Date.now());
      const cur = current();
      if (!L.asset || cmp(L.version, cur) <= 0) {
        if (manual) toast(`Имате последната версия (${cur})`);
        return;
      }
      const mb = L.size ? ` (${fmtNum(L.size / 1048576, 1)} MB)` : '';
      const ok = await confirmDialog(`Има нова версия ${L.version}${mb}. Сега е ${cur}.\n\nДа я сваля и инсталирам? Данните остават.`, 'Обнови');
      if (ok) download(L);
    } catch (e) {
      if (manual) toast(e.message, 'error');
    } finally {
      busy = false;
    }
  }

  function download(L) {
    toast('Свалям новата версия…');
    window.__updateProgress = (pct) => toast(`Свалям новата версия… ${pct}%`);
    window.__updateDone = (ok, err) => {
      if (ok) toast('Натиснете „Инсталиране“ / „Актуализиране“');
      else toast('Обновяването не стана: ' + err, 'error');
    };
    // преди обновяване пращаме непратените промени, ако може
    if (Sync.configured() && Store.dirty.size) Sync.syncNow(false);
    window.AndroidBridge.downloadUpdate(L.url, token());
  }

  /** При пускане — веднъж на 12 часа */
  function auto() {
    if (!canUpdate() || Settings.get('autoUpdate') === false) return;
    if (Date.now() - (Settings.get('updateChecked') || 0) < DAY) return;
    setTimeout(() => check(false), 4000);
  }

  return { check, auto, latest, current, cmp, repo, canUpdate };
})();
