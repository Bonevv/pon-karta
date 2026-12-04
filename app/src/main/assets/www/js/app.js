'use strict';
/* Стартиране и основни бутони */

const App = (() => {

  async function chooseType(title, onlyNet) {
    const hidden = Store.config().hidden;
    const items = TYPE_ORDER.filter(k => !hidden.includes(k) && (!onlyNet || (TYPES[k].net && k !== 'olt')))
      .map(k => ({ label: TYPES[k].label, icon: markerSvg(k), value: k }));
    return chooseDialog(title, items);
  }

  /** Бутон „+“: избор на вид → място → форма */
  async function add() {
    const how = await chooseDialog('Добави', [
      { label: 'Посочи на картата', sub: 'с кръстчето', value: 'map', icon: ICONS.locate },
      { label: 'Снимай и добави', sub: 'мястото се взима от GPS в момента на снимката', value: 'photo', icon: ICONS.camera },
    ]);
    if (!how) return;
    if (how === 'photo') { PhotoAdd.start(); return; }
    const type = await chooseType('Какво добавяте?');
    if (!type) return;
    UI.closeSheet();
    const at = await MapView.placeMode({ title: `Къде е новият обект „${TYPES[type].label}“?` });
    if (!at) return;
    Forms.editNode(null, { type, lat: at.lat, lng: at.lng });
  }

  /** Нов обект, който взима от node (по желание — на конкретен порт) */
  async function addFromNode(node, type, src) {
    if (!type) {
      type = await chooseType(`Какво взима от ${Model.nodeLabel(node)}?`, true);
      if (!type) return;
    }
    const me = MapView.me();
    const start = me && distance(me.lat, me.lng, node.lat, node.lng) < 1500 ? me : { lat: node.lat, lng: node.lng };
    const at = await MapView.placeMode({ at: start, title: `Къде е новият „${TYPES[type].label}“? (взима от ${Model.nodeLabel(node)})` });
    if (!at) { Panels.openNode(node.id); return; }
    Forms.editNode(null, { type, lat: at.lat, lng: at.lng, parentId: node.id, srcKey: src ? Model.srcKey(src) : '' });
  }

  function paintSync(st) {
    const btn = $('#btn-sync');
    const badge = $('#sync-badge');
    btn.hidden = Sync.kind() === 'local';
    btn.classList.remove('ok', 'error', 'syncing');
    let icon = ICONS.cloudOff;
    if (st.status === 'syncing') { icon = ICONS.sync; btn.classList.add('syncing'); }
    else if (st.status === 'error') { icon = ICONS.cloudOff; btn.classList.add('error'); }
    else if (st.status === 'ok' || st.status === 'idle') { icon = ICONS.cloudOk; if (st.status === 'ok') btn.classList.add('ok'); }
    const svgOld = btn.querySelector('svg');
    if (svgOld) svgOld.remove();
    btn.insertAdjacentHTML('afterbegin', icon);
    const n = Sync.configured() ? Sync.pendingCount() : 0;
    badge.hidden = !n;
    badge.textContent = n > 99 ? '99+' : String(n);
    btn.title = !Sync.configured() ? 'Синхронизацията не е настроена' : st.status === 'error' ? st.error : `Последна синхронизация: ${fmtAgo(st.lastSync)}`;
  }

  async function syncButton() {
    if (!Sync.configured()) {
      if (await confirmDialog('Синхронизацията още не е настроена. Да отворя ли настройките?', 'Настройки')) Pages.settings();
      return;
    }
    if (Sync.state.status === 'error') toast(Sync.state.error, 'error');
    Sync.syncNow(true);
  }

  async function boot() {
    $('#btn-menu').innerHTML = ICONS.menu;
    $('.searchbox-icon').innerHTML = ICONS.search;
    $('#btn-layers').innerHTML = ICONS.layers;
    $('#btn-locate').innerHTML = ICONS.locate;
    $('#btn-add').innerHTML = ICONS.plus;

    try {
      await Store.load();
      Store.purgeTrash();
    } catch (e) {
      console.error(e);
      $('#loading').innerHTML = '<div style="padding:24px;text-align:center">Паметта на приложението не може да се отвори.<br>Рестартирайте приложението.</div>';
      return;
    }

    MapView.init();
    MapView.render();

    $('#btn-menu').addEventListener('click', Pages.menu);
    $('#btn-search').addEventListener('click', () => Pages.search());
    $('#btn-sync').addEventListener('click', syncButton);
    $('#btn-layers').addEventListener('click', Pages.layers);
    $('#btn-locate').addEventListener('click', () => MapView.locate());
    $('#btn-add').addEventListener('click', add);

    Areas.paintBar();
    Outage.paintBanner();
    Store.onChange(() => {
      MapView.render();
      Areas.paintBar();
      Outage.paintBanner();
      UI.refreshSheet();
      UI.refreshPages();
    });
    Sync.onChange(paintSync);
    Sync.start();
    paintSync(Sync.state);

    window.addEventListener('resize', debounce(() => { UI.updateSheetHeight(); MapView.map().invalidateSize(); }, 150));
    window.onAppResume = () => { Sync.cancelBackground(); if (Settings.get('autoSync') && Sync.configured()) Sync.syncNow(false); };
    window.onAppPause = () => { Sync.queueBackground(); };

    $('#loading').remove();
    // уеб версията: файловете се пазят за работа без интернет и може да се „инсталира“
    if (!Native.has() && 'serviceWorker' in navigator && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) {
      navigator.serviceWorker.register('sw.js').catch(e => console.warn('sw', e));
    }
    if (!Settings.get('onboarded')) Pages.onboarding();
    Updater.auto();
  }

  return { boot, add, addFromNode, chooseType };
})();

// Chrome/Edge: бутон „Инсталирай“ в менюто вместо в адресната лента
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__installPrompt = e; });
window.addEventListener('appinstalled', () => { window.__installPrompt = null; toast('Инсталирано ✓'); });

document.addEventListener('DOMContentLoaded', App.boot);
