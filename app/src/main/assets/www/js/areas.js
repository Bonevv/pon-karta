'use strict';
/* Райони: записани места (напр. „гр. Средец“), до които се стига с едно докосване */

const Areas = (() => {

  /** Търсене на населено място или адрес (OpenStreetMap, безплатно) */
  let searchCtrl = null;
  async function geocode(q) {
    if (searchCtrl) searchCtrl.abort();
    searchCtrl = new AbortController();
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&countrycodes=bg&accept-language=bg&q=' + encodeURIComponent(q);
    const res = await fetch(url, { signal: searchCtrl.signal });
    if (!res.ok) throw new Error('Търсенето не отговаря');
    return res.json();
  }

  const KIND = { city: 'гр.', town: 'гр.', village: 'с.', hamlet: 'с.', suburb: 'кв.', quarter: 'кв.', neighbourhood: 'кв.' };

  function placeLabel(r) {
    const first = String(r.display_name || '').split(',')[0].trim();
    const kind = KIND[r.addresstype] || KIND[r.type] || '';
    return kind && !first.startsWith(kind) ? `${kind} ${first}` : first;
  }

  function placeSub(r) {
    return String(r.display_name || '').split(',').slice(1, 4).map(x => x.trim()).filter(Boolean).join(', ');
  }

  function bboxOf(r) {
    const b = (r.boundingbox || []).map(Number); // [юг, север, запад, изток]
    return b.length === 4 && b.every(x => !isNaN(x)) ? [b[0], b[2], b[1], b[3]] : null;
  }

  function save(area) {
    const list = Store.areas();
    const a = Object.assign({ id: uid('a'), kind: 'area', order: list.length ? (list[list.length - 1].order || 0) + 1 : 1 }, area);
    Store.save(a);
    return a;
  }

  // ------------------------------------------------------------ лента с районите горе
  function paintBar() {
    const bar = $('#areas-bar');
    if (!bar) return;
    bar.innerHTML = '';
    const fl = filterLabel(Settings.get('layers'));
    if (fl) {
      bar.appendChild(h('button', { class: 'area-chip filter', title: 'Покажи всичко', onclick: () => showAllTypes() },
        `Само: ${fl}`, h('span', { html: ICONS.close })));
    }
    const list = Store.areas();
    list.forEach(a => {
      bar.appendChild(h('button', { class: 'area-chip', onclick: () => { UI.closeSheet(); MapView.goToArea(a); } }, a.name));
    });
    bar.appendChild(h('button', { class: 'area-chip add', onclick: add, title: 'Добави район' },
      h('span', { html: ICONS.plus }), list.length ? '' : 'Район'));
  }

  // ------------------------------------------------------------ добавяне
  async function add() {
    const how = await chooseDialog('Нов район', [
      { label: 'Търся населено място или адрес', sub: 'напр. Средец, с. Белеврен, кв. Изгрев', value: 'search', icon: ICONS.search },
      { label: 'Това, което се вижда сега', sub: 'записва текущия изглед на картата', value: 'view', icon: ICONS.eye },
    ]);
    if (how === 'search') searchPage();
    else if (how === 'view') {
      const name = await promptDialog('Как да се казва районът?', '', 'Запази', 'Напр. „Средец център“ или „Блоковете“');
      if (!name) return;
      const c = MapView.center();
      save({ name, lat: c.lat, lng: c.lng, zoom: MapView.map().getZoom(), bbox: MapView.bounds() });
      toast(`Районът „${name}“ е добавен`);
    }
  }

  function searchPage(initial) {
    const input = h('input', { class: 'input', type: 'search', placeholder: 'Населено място или адрес…', value: initial || '' });
    const out = h('div');
    let page;
    const run = debounce(async () => {
      const q = input.value.trim();
      out.innerHTML = '';
      if (q.length < 3) { out.appendChild(h('div', { class: 'card hint' }, 'Напишете поне 3 букви.')); return; }
      out.appendChild(h('div', { class: 'card hint' }, 'Търся…'));
      let res;
      try { res = await geocode(q); }
      catch (e) {
        if (e.name === 'AbortError') return;
        out.innerHTML = '';
        out.appendChild(h('div', { class: 'card hint warn' }, 'Няма връзка с търсачката. Проверете интернета.'));
        return;
      }
      out.innerHTML = '';
      if (!res.length) { out.appendChild(h('div', { class: 'card hint' }, 'Нищо не намерих. Опитайте по друг начин.')); return; }
      const card = h('div', { class: 'card' });
      const ul = h('ul', { class: 'list' });
      res.forEach(r => {
        ul.appendChild(h('li', {
          class: 'li', onclick: async () => {
            const name = await promptDialog('Име на района', placeLabel(r), 'Добави');
            if (!name) return;
            const a = save({ name, lat: Number(r.lat), lng: Number(r.lon), zoom: 15, bbox: bboxOf(r) });
            page.close(true);
            MapView.goToArea(a);
            toast(`Районът „${name}“ е добавен`);
          }
        },
          h('span', { html: ICONS.gps, style: { color: '#1565C0' } }),
          h('div', { class: 'grow' }, h('div', { class: 't1' }, placeLabel(r)), h('div', { class: 't2' }, placeSub(r))),
          h('span', { class: 'arrow' }, '+')));
      });
      card.appendChild(ul);
      card.appendChild(h('div', { class: 'hint', style: { marginTop: '6px' } }, 'Търсенето е от OpenStreetMap.'));
      out.appendChild(card);
    }, 600);
    input.addEventListener('input', run);
    page = UI.openPage({
      title: 'Добави район',
      body: () => h('div', null, h('div', { style: { padding: '10px 12px 0' } }, input), out),
    });
    setTimeout(() => input.focus(), 150);
    if (initial) run();
  }

  // ------------------------------------------------------------ управление
  function inBox(n, b) { return b && n.lat >= b[0] && n.lat <= b[2] && n.lng >= b[1] && n.lng <= b[3]; }

  function areaBox(a) {
    if (a.bbox && a.bbox.length === 4) return a.bbox;
    const d = 0.01;
    return [a.lat - d, a.lng - d, a.lat + d, a.lng + d];
  }

  function stats(a) {
    const b = areaBox(a);
    let nodes = 0, clients = 0, boxes = 0, free = 0;
    for (const n of Store.nodes()) {
      if (!inBox(n, b)) continue;
      nodes++;
      if (n.type === 'client') clients++;
      if ((n.splitters || []).length) { boxes++; free += Model.portStats(n).free; }
    }
    return { nodes, clients, boxes, free };
  }

  function manage() {
    const page = UI.openPage({
      title: 'Райони',
      live: true,
      actions: [{ icon: ICONS.plus, label: 'Добави', onClick: add }],
      body: () => {
        const list = Store.areas();
        const wrap = h('div');
        if (!list.length) {
          wrap.appendChild(h('div', { class: 'card' },
            h('p', null, 'Още нямате райони.'),
            h('p', { class: 'hint' }, 'Добавете населените места, в които имате мрежа. Те се появяват като бутони горе на картата и с едно докосване отивате там.'),
            h('button', { class: 'btn primary', html: ICONS.plus + ' Добави район', onclick: add })));
          return wrap;
        }
        const card = h('div', { class: 'card' });
        const ul = h('ul', { class: 'list' });
        list.forEach((a, i) => {
          const st = stats(a);
          ul.appendChild(h('li', { class: 'li' },
            h('div', { class: 'grow', onclick: () => { page.close(true); UI.closeAllPages(); MapView.goToArea(a); } },
              h('div', { class: 't1' }, a.name),
              h('div', { class: 't2' }, `${st.nodes} обекта · ${st.clients} клиента · ${st.boxes} кутии/муфи · ${st.free} свободни порта`)),
            h('button', { class: 'icon-btn', title: 'Справка', html: ICONS.list, onclick: () => Reports.open({ area: a.id }) }),
            h('button', { class: 'icon-btn', title: 'По-нагоре', html: '▲', disabled: i === 0 || null, onclick: () => {
              const prev = list[i - 1];
              const o1 = prev.order || 0, o2 = a.order || 0;
              Store.save(Object.assign({}, prev, { order: o2 === o1 ? o1 + 1 : o2 }));
              Store.save(Object.assign({}, a, { order: o1 }));
            } }),
            h('button', { class: 'icon-btn', title: 'Преименувай', html: ICONS.edit, onclick: async () => {
              const name = await promptDialog('Ново име', a.name);
              if (name) Store.save(Object.assign({}, a, { name }));
            } }),
            h('button', { class: 'icon-btn', title: 'Изтрий', html: ICONS.del, style: { color: '#D32F2F' }, onclick: async () => {
              const inside = collect(a);
              const v = await chooseDialog(`Район „${a.name}“`, [
                { label: 'Махни само района', sub: 'Обектите в него остават', value: 'area', icon: ICONS.area },
                { label: 'Изтрий всичко в района', sub: `${inside.nodes.length} обекта и ${inside.cables.length} кабела · отиват в Кошчето`, value: 'all', icon: ICONS.del },
              ]);
              if (v === 'area') { const batch = uid('del'); Store.remove(a.id, { batch }); Trash.undoToast('Районът е махнат', batch); }
              else if (v === 'all') purge(a);
            } })));
        });
        card.appendChild(ul);
        wrap.appendChild(card);
        wrap.appendChild(h('div', { class: 'card hint' }, 'Районите са общи за целия екип. Подреждането важи и за бутоните горе на картата.'));
        return wrap;
      }
    });
  }

  // ------------------------------------------------------------ изтриване на всичко в района
  /** Обектите в района (без район — всички) и кабелите, които стигат до тях */
  function collect(a) {
    const b = a ? areaBox(a) : null;
    const nodes = Store.nodes().filter(n => !b || inBox(n, b));
    const ids = new Set(nodes.map(n => n.id));
    const cables = Store.cables().filter(c => ids.has(c.from) || ids.has(c.to));
    return { nodes, cables, clients: nodes.filter(n => n.type === 'client').length };
  }

  /** Потвърждение, при което трябва да се напише дума (името на района) */
  function typeToConfirm(title, lines, word, okLabel) {
    return new Promise(resolve => {
      const norm = (s) => String(s).trim().replace(/\s+/g, ' ').toLowerCase();
      const inp = h('input', { class: 'input', type: 'text', autocomplete: 'off', placeholder: word });
      const okBtn = h('button', { class: 'btn danger', disabled: true, onclick: () => close(true) }, okLabel);
      const close = (v) => { UI.popBack(back); wrap.remove(); resolve(v); };
      const back = () => close(false);
      inp.addEventListener('input', () => { okBtn.disabled = norm(inp.value) !== norm(word); });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !okBtn.disabled) close(true); });
      const wrap = h('div', { class: 'dialog-wrap', onclick: (e) => { if (e.target === wrap) close(false); } },
        h('div', { class: 'dialog' },
          h('div', { class: 'dialog-title' }, title),
          h('div', { class: 'dialog-msg', style: { paddingTop: '4px' } }, lines.map(l => h('p', { style: { margin: '0 0 8px' } }, l))),
          h('div', { style: { padding: '0 18px' } }, inp),
          h('div', { class: 'dialog-btns' }, h('button', { class: 'btn', onclick: () => close(false) }, 'Отказ'), okBtn)));
      document.body.appendChild(wrap);
      UI.pushBack(back);
      setTimeout(() => inp.focus(), 60);
    });
  }

  /** Изтрива всичко в района (a = null — всички обекти). Отива в Кошчето като едно цяло. */
  async function purge(a) {
    const { nodes, cables, clients } = collect(a);
    if (!nodes.length && !cables.length) { toast(a ? 'В района няма обекти' : 'Няма обекти за изтриване'); return false; }
    const word = a ? a.name : (I18N.isEn() ? 'DELETE' : 'ИЗТРИЙ');
    const lines = [
      a ? `Ще се изтрият ${nodes.length} обекта в района „${a.name}“ (от тях ${clients} клиента) и ${cables.length} кабела към тях.`
        : `Ще се изтрият всички ${nodes.length} обекта (от тях ${clients} клиента) и ${cables.length} кабела.`,
      'Изтриването стига и до телефоните на колегите при следващата синхронизация.',
      'Всичко отива в Кошчето за 30 дни и може да се върне оттам с едно натискане.',
      a ? 'Самият район остава.' : 'Районите и настройките на екипа остават.',
      a ? 'За да потвърдите, напишете името на района:' : 'За да потвърдите, напишете ИЗТРИЙ:',
    ];
    if (!(await typeToConfirm(a ? 'Изтрий всичко в района' : 'Изтрий всички обекти', lines, word, 'Изтрий'))) return false;
    const batch = uid('del');
    const label = a ? `Всичко в района „${a.name}“` : 'Всички обекти';
    cables.forEach(c => Store.remove(c.id, { batch, label }));
    nodes.forEach(n => Store.remove(n.id, { batch, label }));
    UI.closeSheet();
    Trash.undoToast(`Изтрити ${nodes.length} обекта и ${cables.length} кабела`, batch);
    if (Sync.configured()) Sync.syncNow(false);
    return true;
  }

  return { paintBar, add, searchPage, manage, geocode, placeLabel, placeSub, bboxOf, save, areaBox, inBox, collect, purge };
})();
