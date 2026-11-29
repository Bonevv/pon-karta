'use strict';
/* Страници: търсене, статистика, настройки, полета, експорт/импорт, помощ */

const Pages = (() => {

  function field(label, input, hint) {
    return h('div', { class: 'field' }, h('label', null, label), input, hint ? h('div', { class: 'hint' }, hint) : null);
  }

  // ------------------------------------------------------------ търсене / списък
  function search(initial) {
    initial = initial || {};
    let q = initial.q || '';
    let filter = initial.filter || '';
    let limit = 100;
    const input = h('input', { class: 'input', type: 'search', placeholder: 'Име, адрес, телефон, ONT сериен №…', value: q, autocomplete: 'off' });
    const chips = h('div', { class: 'chip-row' });
    const results = h('div');
    function counts() {
      const c = {};
      for (const n of Store.nodes()) c[n.type] = (c[n.type] || 0) + 1;
      return c;
    }
    function special(n) {
      if (filter === 'unconnected') return Model.isNet(n) && !Model.isConnected(n);
      if (filter === 'free') return (n.splitters || []).length && Model.portStats(n).free > 0;
      if (filter === 'full') return (n.splitters || []).length && Model.portStats(n).free === 0;
      if (filter === 'nophoto') return !(n.photos || []).length && n.type !== 'client';
      return true;
    }
    function paintChips() {
      const c = counts();
      chips.innerHTML = '';
      const add = (key, label) => chips.appendChild(h('button', { class: 'chip' + (filter === key ? ' on' : ''), onclick: () => { filter = key; limit = 100; paintChips(); paint(); } }, label));
      add('', `Всички (${Store.nodes().length})`);
      TYPE_ORDER.forEach(k => { if (c[k]) add(k, `${TYPES[k].plural} (${c[k]})`); });
      add('unconnected', '⚠ Без връзка');
      add('free', 'Със свободни портове');
      add('full', 'Пълни');
      add('nophoto', 'Без снимка');
    }
    function paint() {
      q = input.value;
      const typeF = TYPES[filter] ? filter : null;
      const list = Model.search(q, typeF).filter(r => TYPES[filter] || !filter ? true : special(r.node));
      results.innerHTML = '';
      const card = h('div', { class: 'card' });
      card.appendChild(h('div', { class: 'hint' }, list.length ? `Намерени: ${list.length}` : 'Няма намерени обекти'));
      const ul = h('ul', { class: 'list' });
      list.slice(0, limit).forEach(r => {
        const n = r.node;
        const feed = Model.isNet(n) ? Model.feedCable(n) : null;
        const sub = [Model.typeDef(n).label, r.hit, feed ? '← ' + Model.nodeLabel(Store.get(feed.from)) : null].filter(Boolean).join(' · ');
        ul.appendChild(Panels.nodeLi(n, sub, () => { page.close(true); Panels.openNode(n.id, { fly: true }); }));
      });
      card.appendChild(ul);
      if (list.length > limit) card.appendChild(h('button', { class: 'btn block more-btn', onclick: () => { limit += 200; paint(); } }, 'Покажи още'));
      results.appendChild(card);
    }
    input.addEventListener('input', debounce(paint, 150));
    const page = UI.openPage({
      title: 'Търсене',
      body: () => h('div', null, h('div', { style: { padding: '8px 12px 4px' } }, input), chips, results),
    });
    paintChips();
    paint();
    setTimeout(() => input.focus(), 150);
  }

  // ------------------------------------------------------------ статистика
  function stats() {
    UI.openPage({
      title: 'Статистика',
      live: true,
      body: () => {
        const nodes = Store.nodes();
        const c = {};
        nodes.forEach(n => { c[n.type] = (c[n.type] || 0) + 1; });
        const wrap = h('div');
        const grid = h('div', { class: 'stat-grid' });
        TYPE_ORDER.forEach(k => {
          if (!c[k]) return;
          grid.appendChild(h('div', { class: 'stat', onclick: () => search({ filter: k }) },
            h('span', { html: markerSvg(k) }), h('div', null, h('div', { class: 'n' }, c[k]), h('div', { class: 'l' }, TYPES[k].plural))));
        });
        const cables = Store.cables();
        let len = 0;
        cables.forEach(cb => { len += Model.cableLength(cb); });
        grid.appendChild(h('div', { class: 'stat' }, h('span', { html: ICONS.cable, style: { color: '#1565C0' } }),
          h('div', null, h('div', { class: 'n' }, cables.length), h('div', { class: 'l' }, `кабела · ${fmtLen(len)}`))));
        wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Обекти'), nodes.length ? grid : h('div', { class: 'hint' }, 'Още няма въведени обекти.')));

        // портове
        let total = 0, used = 0, full = 0, withSp = 0;
        nodes.forEach(n => {
          if (!(n.splitters || []).length) return;
          withSp++;
          const ps = Model.portStats(n);
          total += ps.total; used += ps.used;
          if (ps.free === 0) full++;
        });
        const pct = total ? Math.round(used / total * 100) : 0;
        wrap.appendChild(h('div', { class: 'card' },
          h('div', { class: 'card-title' }, 'Портове на сплитерите'),
          total ? h('div', null,
            h('div', null, `Заети ${used} от ${total} (${pct}%) · свободни ${total - used}`),
            h('div', { class: 'bar' }, h('div', { style: { width: pct + '%' } })),
            h('div', { class: 'hint' }, `${withSp} обекта със сплитери · ${full} са пълни`),
            h('div', { class: 'btns', style: { marginTop: '8px' } },
              h('button', { class: 'btn small', onclick: () => search({ filter: 'free' }) }, 'Със свободни портове'),
              h('button', { class: 'btn small', onclick: () => search({ filter: 'full' }) }, 'Пълни'))
          ) : h('div', { class: 'hint' }, 'Няма въведени сплитери.')));

        // OLT портове
        const olts = nodes.filter(n => n.type === 'olt');
        if (olts.length) {
          const card = h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'OLT'));
          olts.forEach(o => {
            const st = Model.oltPortStats(o);
            const cl = Model.downstreamClients(o.id).length;
            card.appendChild(Panels.nodeLi(o, `PON портове: заети ${st.used} от ${st.total} · ${cl} клиента`, () => { UI.closeAllPages(); Panels.openNode(o.id, { fly: true }); }));
          });
          wrap.appendChild(card);
        }

        // клиенти
        const clients = nodes.filter(n => n.type === 'client');
        if (clients.length) {
          let complete = 0, unconnected = 0;
          clients.forEach(cl => {
            if (!Model.isConnected(cl)) { unconnected++; return; }
            if (Model.traceUp(cl.id).complete) complete++;
          });
          wrap.appendChild(h('div', { class: 'card' },
            h('div', { class: 'card-title' }, 'Клиенти'),
            h('div', null, `С пълен път до OLT: ${complete} от ${clients.length}`),
            h('div', { class: 'bar' }, h('div', { style: { width: Math.round(complete / clients.length * 100) + '%', background: '#2E7D32' } })),
            unconnected ? h('div', { class: 'hint warn' }, `${unconnected} клиента без указана връзка`) : null));
        }

        const unc = nodes.filter(n => Model.isNet(n) && !Model.isConnected(n)).length;
        if (unc) {
          wrap.appendChild(h('div', { class: 'card' },
            h('div', { class: 'alert' }, h('span', { class: 'grow' }, `${unc} обекта нямат указано откъде взимат`),
              h('button', { class: 'btn small', onclick: () => search({ filter: 'unconnected' }) }, 'Покажи'))));
        }

        // последни промени
        const recent = Store.allRaw().filter(o => o.kind === 'node' || o.kind === 'cable').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 30);
        if (recent.length) {
          const card = h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Последни промени'));
          const ul = h('ul', { class: 'list' });
          recent.forEach(o => {
            let title, onClick = null, icon;
            if (o.kind === 'node') {
              title = (o.deleted ? 'Изтрит: ' : '') + (o.name || TYPES[o.type] && TYPES[o.type].label || 'обект');
              icon = markerSvg(o.type || 'other');
              if (!o.deleted) onClick = () => { UI.closeAllPages(); Panels.openNode(o.id, { fly: true }); };
            } else {
              title = (o.deleted ? 'Изтрит кабел' : 'Кабел: ' + Model.cableTitle(o));
              icon = ICONS.cable;
              if (!o.deleted) onClick = () => { UI.closeAllPages(); Panels.openCable(o.id); };
            }
            ul.appendChild(h('li', { class: 'li', onclick: onClick },
              h('span', { html: icon, style: { color: '#1565C0' } }),
              h('div', { class: 'grow' }, h('div', { class: 't1' }, title), h('div', { class: 't2' }, `${fmtAgo(o.updatedAt)}${o.updatedBy ? ' · ' + o.updatedBy : ''}`))));
          });
          card.appendChild(ul);
          wrap.appendChild(card);
        }
        return wrap;
      }
    });
  }

  // ------------------------------------------------------------ настройки
  function settings() {
    const page = UI.openPage({
      title: 'Настройки',
      body: () => {
        const s = Settings.all();
        const cfg = Store.config();
        const wrap = h('div');

        // профил
        const name = h('input', { type: 'text', value: s.userName, placeholder: 'напр. Иван' });
        name.addEventListener('change', () => { Settings.set('userName', name.value.trim()); toast('Запазено'); });
        wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Вие'),
          field('Вашето име', name, 'Записва се към всяка промяна, за да се знае кой какво е въвел.')));

        // синхронизация
        const url = h('input', { type: 'url', value: s.syncUrl, placeholder: 'https://script.google.com/macros/s/…/exec' });
        const pass = h('input', { type: 'password', value: s.syncPass, placeholder: 'паролата от скрипта' });
        const auto = h('input', { type: 'checkbox', checked: s.autoSync });
        const status = h('div', { class: 'hint' });
        const paintStatus = () => {
          const st = Sync.state;
          const pend = Sync.pendingCount();
          status.textContent = !Sync.configured() ? 'Не е настроена.' :
            (st.status === 'error' ? 'Грешка: ' + st.error : st.status === 'syncing' ? 'Синхронизиране…' : `Последна синхронизация: ${fmtAgo(st.lastSync)}`) +
            (pend ? ` · непратени промени: ${pend}` : '');
          status.className = 'hint' + (st.status === 'error' ? ' warn' : '');
        };
        paintStatus();
        const saveSync = () => {
          Settings.set('syncUrl', url.value.trim());
          Settings.set('syncPass', pass.value);
          Settings.set('autoSync', auto.checked);
          Sync.start();
          paintStatus();
        };
        url.addEventListener('change', saveSync);
        pass.addEventListener('change', saveSync);
        auto.addEventListener('change', saveSync);
        wrap.appendChild(h('div', { class: 'card' },
          h('div', { class: 'card-title' }, h('span', { class: 'grow' }, 'Синхронизация с Google Drive'),
            h('button', { class: 'btn small ghost', onclick: () => help('sync') }, 'Как?')),
          field('Адрес на скрипта', url),
          field('Парола', h('div', { class: 'row', style: { alignItems: 'center' } }, pass,
            h('div', { style: { flex: '0 0 auto' } }, h('button', { class: 'btn small', type: 'button', onclick: () => { pass.type = pass.type === 'password' ? 'text' : 'password'; } }, '👁')))),
          h('label', { class: 'check' }, auto, 'Автоматична синхронизация (всяка минута)'),
          status,
          h('div', { class: 'btns', style: { marginTop: '10px' } },
            h('button', {
              class: 'btn', onclick: async () => {
                saveSync();
                try { const r = await Sync.test(); toast(`Връзката работи ✓ (${r.rev} промени на сървъра)`); }
                catch (e) { toast(e.message, 'error'); }
              }
            }, 'Провери връзката'),
            h('button', { class: 'btn primary', html: ICONS.sync + ' Синхронизирай', onclick: async () => { saveSync(); await Sync.syncNow(true); paintStatus(); } }),
            h('button', {
              class: 'btn', onclick: async () => {
                if (await confirmDialog('Да се изтеглят ли наново всички данни от Drive? (вашите непратени промени се запазват)', 'Изтегли')) {
                  saveSync(); await Sync.resetAndPull(); paintStatus();
                }
              }
            }, 'Изтегли всичко наново'))));

        // карта
        const tilesSel = h('select', null, Object.entries(TILE_SOURCES).map(([k, v]) => h('option', { value: k, selected: s.tiles === k }, v.label)));
        const tileUrl = h('input', { type: 'url', value: s.tileUrl, placeholder: 'https://…/{z}/{x}/{y}.png' });
        const tileField = field('Адрес на картата', tileUrl, '{z}, {x}, {y} се заменят автоматично.');
        tileField.hidden = s.tiles !== 'custom';
        tilesSel.addEventListener('change', () => { Settings.set('tiles', tilesSel.value); tileField.hidden = tilesSel.value !== 'custom'; MapView.setTiles(); });
        tileUrl.addEventListener('change', () => { Settings.set('tileUrl', tileUrl.value.trim()); MapView.setTiles(); });
        wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Карта'),
          field('Вид на картата', tilesSel), tileField,
          h('button', { class: 'btn', onclick: () => { UI.closeAllPages(); MapView.fitAll(); } }, 'Покажи всички обекти')));

        // общи за екипа
        const colorSel = h('select', null, Object.entries(FIBER_SCHEMES).map(([k, v]) => h('option', { value: k, selected: cfg.colors === k }, v.label)));
        colorSel.addEventListener('change', () => { Store.saveConfig({ colors: colorSel.value }); toast('Запазено — важи за целия екип'); });
        const typesBox = h('div');
        TYPE_ORDER.forEach(k => {
          const cb = h('input', { type: 'checkbox', checked: !cfg.hidden.includes(k) });
          cb.addEventListener('change', () => {
            const hidden = new Set(Store.config().hidden);
            if (cb.checked) hidden.delete(k); else hidden.add(k);
            Store.saveConfig({ hidden: Array.from(hidden) });
          });
          typesBox.appendChild(h('label', { class: 'check' }, cb, h('span', { html: markerSvg(k) }), TYPES[k].label));
        });
        wrap.appendChild(h('div', { class: 'card' },
          h('div', { class: 'card-title' }, 'Общи настройки за целия екип'),
          field('Цветов код на влакната', colorSel),
          h('button', { class: 'btn block', html: ICONS.list + ' Полета на обектите…', onclick: fieldsPage }),
          h('div', { style: { height: '12px' } }),
          h('div', { class: 'field-label' }, 'Видове обекти в менюто „Добави“'),
          typesBox));

        // данни
        wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Данни'),
          h('div', { class: 'hint', style: { marginBottom: '10px' } }, 'Архивът може да се запише във вашия Google Drive — изберете Drive в прозореца за запис.'),
          h('div', { class: 'btns' },
            h('button', { class: 'btn', html: ICONS.download + ' Архив', onclick: () => Export.backup(false) }),
            h('button', { class: 'btn', html: ICONS.download + ' Архив със снимки', onclick: () => Export.backup(true) }),
            h('button', { class: 'btn', html: ICONS.upload + ' Внеси архив', onclick: () => Export.restore() }),
            h('button', { class: 'btn', onclick: () => Export.kml() }, 'Google Earth (KML)'),
            h('button', { class: 'btn', onclick: () => Export.csvClients() }, 'Excel: клиенти'),
            h('button', { class: 'btn', onclick: () => Export.csvAll() }, 'Excel: всички обекти'))));

        wrap.appendChild(h('div', { class: 'card' },
          h('div', { class: 'btns' },
            h('button', { class: 'btn', html: ICONS.help + ' Помощ', onclick: () => help() }),
            h('button', { class: 'btn', onclick: about }, 'За приложението'))));
        Sync.onChange(paintStatus);
        return wrap;
      }
    });
    return page;
  }

  // ------------------------------------------------------------ полета
  function fieldsPage() {
    const cfg = Store.config();
    const draft = {};
    const kinds = TYPE_ORDER.concat(['cable']);
    kinds.forEach(k => { draft[k] = (cfg.fields[k] || []).map(name => ({ orig: name, name })); });
    let dirty = false;
    let page;
    function render() {
      const wrap = h('div');
      wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'hint' },
        'Тук избирате какви полета да има всеки вид обект. Важи за целия екип. Ако преименувате поле, въведените стойности се пренасят.')));
      kinds.forEach(k => {
        const label = k === 'cable' ? 'Кабел' : TYPES[k].label;
        const card = h('div', { class: 'card' }, h('div', { class: 'card-title' }, k === 'cable' ? h('span', { html: ICONS.cable, style: { color: '#1565C0' } }) : h('span', { html: markerSvg(k) }), h('span', { class: 'grow' }, label)));
        draft[k].forEach((fd, i) => {
          const inp = h('input', { type: 'text', value: fd.name });
          inp.addEventListener('input', () => { fd.name = inp.value; dirty = true; });
          card.appendChild(h('div', { class: 'row', style: { alignItems: 'center', marginBottom: '6px' } },
            h('div', { class: 'field', style: { marginBottom: 0 } }, inp),
            h('div', { style: { flex: '0 0 auto', display: 'flex' } },
              h('button', { class: 'icon-btn', html: '▲', disabled: i === 0 || null, onclick: () => { draft[k].splice(i - 1, 0, draft[k].splice(i, 1)[0]); dirty = true; page.render(); } }),
              h('button', { class: 'icon-btn', html: ICONS.del, style: { color: '#D32F2F' }, onclick: () => { draft[k].splice(i, 1); dirty = true; page.render(); } }))));
        });
        card.appendChild(h('button', { class: 'btn small', html: ICONS.plus + ' Поле', onclick: () => { draft[k].push({ orig: null, name: '' }); dirty = true; page.render(); } }));
        wrap.appendChild(card);
      });
      wrap.appendChild(h('div', { class: 'card' }, h('button', {
        class: 'btn block', onclick: async () => {
          if (await confirmDialog('Да се върнат ли полетата по подразбиране?', 'Върни')) {
            kinds.forEach(k => { draft[k] = DEFAULT_FIELDS[k].map(name => ({ orig: (cfg.fields[k] || []).includes(name) ? name : null, name })); });
            dirty = true; page.render();
          }
        }
      }, 'Полета по подразбиране')));
      return wrap;
    }
    function save() {
      const fields = {};
      kinds.forEach(k => {
        fields[k] = [];
        const seen = new Set();
        draft[k].forEach(fd => {
          const nm = fd.name.trim();
          if (!nm || seen.has(nm)) return;
          seen.add(nm);
          fields[k].push(nm);
          if (fd.orig && fd.orig !== nm) {
            // преименуване: пренеси стойностите
            const list = k === 'cable' ? Store.cables() : Store.nodes().filter(n => n.type === k);
            list.forEach(o => {
              if (o.f && o.f[fd.orig] != null && o.f[nm] == null) {
                const c = JSON.parse(JSON.stringify(o));
                c.f[nm] = c.f[fd.orig];
                delete c.f[fd.orig];
                Store.save(c);
              }
            });
          }
        });
      });
      Store.saveConfig({ fields });
      dirty = false;
      page.close(true);
      toast('Полетата са запазени ✓');
    }
    page = UI.openPage({
      title: 'Полета на обектите', body: render,
      foot: h('div', { class: 'page-foot' }, h('button', { class: 'btn', onclick: () => page.close() }, 'Отказ'),
        h('button', { class: 'btn primary', html: ICONS.check + ' Запази', onclick: save })),
      confirmClose: async () => !dirty || await confirmDialog('Има незапазени промени. Да се затвори ли?', 'Затвори', true),
    });
  }

  // ------------------------------------------------------------ помощ
  function help(section) {
    const page = UI.openPage({
      title: 'Помощ',
      body: () => h('div', { class: 'card help', html: HELP_HTML }),
    });
    if (section) setTimeout(() => { const el = page.el.querySelector('#help-' + section); if (el) el.scrollIntoView(); }, 100);
  }

  function about() {
    UI.openPage({
      title: 'За приложението',
      body: () => h('div', null,
        h('div', { class: 'card' },
          h('div', { class: 'logo-big' }, h('img', { src: 'img/icon.svg', alt: '' }), h('div', { class: 'nm' }, APP_NAME), h('div', { class: 'ver' }, 'Версия ' + Native.version())),
          h('div', { class: 'hint', style: { textAlign: 'center' } }, 'Документиране на PON / FTTH оптична мрежа: кутии, муфи, сплитери, влакна и клиенти.')),
        h('div', { class: 'card' },
          h('div', { class: 'kv' },
            h('div', { class: 'k' }, 'Обекти'), h('div', { class: 'v' }, String(Store.nodes().length)),
            h('div', { class: 'k' }, 'Кабели'), h('div', { class: 'v' }, String(Store.cables().length)),
            h('div', { class: 'k' }, 'Непратени промени'), h('div', { class: 'v' }, String(Sync.pendingCount())),
            h('div', { class: 'k' }, 'Карта'), h('div', { class: 'v' }, '© OpenStreetMap, Leaflet'))))
    });
  }

  // ------------------------------------------------------------ първо пускане
  function onboarding() {
    const name = h('input', { type: 'text', placeholder: 'напр. Иван', value: Settings.get('userName') || '' });
    const page = UI.openPage({
      title: 'Добре дошли',
      body: () => h('div', null,
        h('div', { class: 'card' },
          h('div', { class: 'logo-big' }, h('img', { src: 'img/icon.svg', alt: '' }), h('div', { class: 'nm' }, APP_NAME)),
          h('p', { class: 'hint', style: { textAlign: 'center', fontSize: '15px' } }, 'Картата на вашата оптична мрежа — кутии, муфи, сплитери и клиенти, винаги в джоба.')),
        h('div', { class: 'card' },
          field('Как се казвате?', name, 'Ще се вижда кой колега какво е въвел.')),
        h('div', { class: 'card help', html: `
          <h3 style="margin-top:0">Как се работи — накратко</h3>
          <ol>
            <li>Натиснете синия бутон <b>+</b> и изберете какво добавяте (OLT, муфа, кутия, клиент…).</li>
            <li>Поставете го на картата — с кръстчето или с <b>GPS</b>.</li>
            <li>В „Откъде взима“ изберете от коя кутия/муфа идва сигналът и към кой порт.</li>
            <li>Докоснете обект на картата, за да видите кой взима от него и пътя до OLT.</li>
          </ol>
          <p>За работа в екип настройте синхронизацията с Google Drive: Меню → Настройки.</p>` })),
      foot: h('div', { class: 'page-foot' },
        h('button', { class: 'btn', onclick: () => { finish(); settings(); } }, 'Настрой синхронизация'),
        h('button', { class: 'btn primary', onclick: () => finish() }, 'Започни')),
    });
    function finish() {
      Settings.set('userName', name.value.trim());
      Settings.set('onboarded', true);
      page.close(true);
    }
  }

  // ------------------------------------------------------------ меню и слоеве
  async function menu() {
    const v = await chooseDialog(APP_NAME, [
      { label: 'Търсене', icon: ICONS.search, value: 'search' },
      { label: 'Статистика и последни промени', icon: ICONS.stats, value: 'stats' },
      { label: 'Синхронизирай сега', icon: ICONS.sync, value: 'sync', sub: Sync.configured() ? `Последно: ${fmtAgo(Sync.state.lastSync)}` : 'не е настроена' },
      { label: 'Покажи всички обекти', icon: ICONS.eye, value: 'fit' },
      { label: 'Настройки', icon: ICONS.settings, value: 'settings' },
      { label: 'Експорт (Excel, Google Earth, архив)', icon: ICONS.download, value: 'export' },
      { label: 'Помощ', icon: ICONS.help, value: 'help' },
    ]);
    if (v === 'search') search();
    else if (v === 'stats') stats();
    else if (v === 'sync') Sync.syncNow(true);
    else if (v === 'fit') MapView.fitAll();
    else if (v === 'settings') settings();
    else if (v === 'export') {
      const e = await chooseDialog('Експорт', [
        { label: 'Excel: клиенти', value: 'csvc', sub: 'с кутия, порт и OLT порт' },
        { label: 'Excel: всички обекти', value: 'csva' },
        { label: 'Google Earth / Google My Maps (KML)', value: 'kml' },
        { label: 'Архив (за възстановяване)', value: 'bak' },
        { label: 'Архив със снимки', value: 'bakp' },
        { label: 'Внеси архив', value: 'imp' },
      ]);
      if (e === 'csvc') Export.csvClients();
      else if (e === 'csva') Export.csvAll();
      else if (e === 'kml') Export.kml();
      else if (e === 'bak') Export.backup(false);
      else if (e === 'bakp') Export.backup(true);
      else if (e === 'imp') Export.restore();
    }
    else if (v === 'help') help();
  }

  function layers() {
    const L0 = Settings.get('layers');
    const close = () => { UI.popBack(close); wrap.remove(); };
    const list = h('div', { class: 'choose-list', style: { padding: '0 16px' } });
    const item = (key, label, icon) => {
      const cb = h('input', { type: 'checkbox', checked: L0[key] !== false });
      cb.addEventListener('change', () => {
        const l = Object.assign({}, Settings.get('layers'));
        l[key] = cb.checked;
        Settings.set('layers', l);
        MapView.render();
      });
      list.appendChild(h('label', { class: 'check' }, cb, icon ? h('span', { html: icon, style: { width: '30px', display: 'flex', justifyContent: 'center' } }) : null, label));
    };
    TYPE_ORDER.forEach(k => item(k, TYPES[k].plural, markerSvg(k)));
    item('cables', 'Кабели', ICONS.cable);
    item('labels', 'Имена (при близко приближение)', null);
    const wrap = h('div', { class: 'dialog-wrap', onclick: (e) => { if (e.target === wrap) close(); } },
      h('div', { class: 'dialog' }, h('div', { class: 'dialog-title' }, 'Какво да се вижда на картата'), list,
        h('div', { class: 'dialog-btns' }, h('button', { class: 'btn primary', onclick: close }, 'Готово'))));
    document.body.appendChild(wrap);
    UI.pushBack(close);
  }

  return { search, stats, settings, fieldsPage, help, about, onboarding, menu, layers };
})();

/* ---------------------------------------------------------------- експорт / импорт */
const Export = (() => {
  function stamp() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}`;
  }

  async function backup(withPhotos) {
    const data = { app: 'PON Karta', format: 1, exportedAt: new Date().toISOString(), objects: Store.allRaw() };
    if (withPhotos) {
      toast('Подготовка на снимките…');
      const ph = await Store.allPhotos();
      data.photos = {};
      for (const p of ph) if (p.blob) data.photos[p.id] = await blobToBase64(p.blob);
    }
    const ok = await Native.saveText(`pon-karta-arhiv_${stamp()}.json`, 'application/json', JSON.stringify(data));
    if (ok) toast('Архивът е записан ✓');
  }

  async function restore() {
    const f = await pickFile('application/json,.json');
    if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch (e) { toast('Файлът не е валиден архив', 'error'); return; }
    if (!data || !Array.isArray(data.objects)) { toast('Файлът не е архив на PON Карта', 'error'); return; }
    if (!(await confirmDialog(`Архивът съдържа ${data.objects.length} записа. Да се внесат ли? По-новите записи печелят — нищо по-ново няма да бъде загубено.`, 'Внеси'))) return;
    const n = Store.importObjs(data.objects);
    let p = 0;
    for (const [id, b64] of Object.entries(data.photos || {})) {
      const cur = await Store.getPhoto(id);
      if (!cur) { await Store.putPhoto(id, base64ToBlob(b64, 'image/jpeg'), false); p++; }
    }
    toast(`Внесени ${n} записа${p ? ' и ' + p + ' снимки' : ''} ✓`);
  }

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function csv(rows) { return '﻿' + rows.map(r => r.map(csvCell).join(';')).join('\r\n'); }
  function num(n, d) { return String(Number(n).toFixed(d)).replace('.', ','); }

  async function csvClients() {
    const fields = Store.config().fields.client;
    const rows = [['Клиент', ...fields, 'Взима от', 'Свързан към', 'Влакно', 'OLT', 'PON порт', 'Затихване (dB)', 'Пълен път', 'Ширина', 'Дължина', 'Променен', 'От']];
    Store.nodes().filter(n => n.type === 'client').sort((a, b) => cmpName(a.name, b.name)).forEach(n => {
      const feed = Model.feedCable(n);
      const from = feed ? Store.get(feed.from) : null;
      const src = feed ? Model.srcOf(feed, Model.mainFiber(feed)) : null;
      const tr = Model.traceUp(n.id);
      rows.push([n.name, ...fields.map(k => (n.f || {})[k] || ''),
        from ? Model.nodeLabel(from) : '', src ? Model.srcText(from, src) : '',
        feed ? Model.fiberText(Model.mainFiber(feed), feed.fibers) : '',
        tr.olt ? Model.nodeLabel(tr.olt) : '', tr.oltPort || '', feed ? num(tr.loss, 1) : '', tr.complete ? 'да' : 'не',
        num(n.lat, 6), num(n.lng, 6), fmtDate(n.updatedAt), n.updatedBy || '']);
    });
    const ok = await Native.saveText(`pon-karta-klienti_${stamp()}.csv`, 'text/csv', csv(rows));
    if (ok) toast('Файлът е записан ✓ — отваря се с Excel');
  }

  async function csvAll() {
    const cfg = Store.config();
    const allFields = [];
    TYPE_ORDER.forEach(k => (cfg.fields[k] || []).forEach(f => { if (!allFields.includes(f)) allFields.push(f); }));
    const rows = [['Вид', 'Име', ...allFields, 'Взима от', 'Сплитери', 'Свободни портове', 'Клиенти след него', 'Ширина', 'Дължина', 'Добавен от', 'Променен', 'От']];
    Store.nodes().sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || cmpName(a.name, b.name)).forEach(n => {
      const feed = Model.isNet(n) ? Model.feedCable(n) : null;
      const ps = (n.splitters || []).length ? Model.portStats(n) : null;
      rows.push([Model.typeDef(n).label, n.name, ...allFields.map(k => (n.f || {})[k] || ''),
        feed ? Model.nodeLabel(Store.get(feed.from)) : '',
        (n.splitters || []).map(Model.splitterTitle).join(', '),
        ps ? ps.free : '', Model.isNet(n) && n.type !== 'client' ? Model.downstreamClients(n.id).length : '',
        num(n.lat, 6), num(n.lng, 6), n.createdBy || '', fmtDate(n.updatedAt), n.updatedBy || '']);
    });
    rows.push([]);
    rows.push(['Кабели']);
    rows.push(['От', 'До', 'Име', 'Влакна', 'Свързани влакна', 'Дължина (м)']);
    Store.cables().forEach(c => rows.push([Model.nodeLabel(Store.get(c.from)), Model.nodeLabel(Store.get(c.to)), c.name || '', c.fibers || 1,
      Object.keys(c.map || {}).length, Math.round(Model.cableLength(c))]));
    const ok = await Native.saveText(`pon-karta-obekti_${stamp()}.csv`, 'text/csv', csv(rows));
    if (ok) toast('Файлът е записан ✓ — отваря се с Excel');
  }

  function xml(s) { return String(s == null ? '' : s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c])); }
  function kmlColor(hex, a) { const m = hex.replace('#', ''); return (a || 'ff') + m.slice(4, 6) + m.slice(2, 4) + m.slice(0, 2); }

  async function kml() {
    const cfg = Store.config();
    let out = `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>PON Карта ${xml(stamp())}</name>\n`;
    TYPE_ORDER.forEach(k => {
      out += `<Style id="t-${k}"><IconStyle><color>${kmlColor(TYPES[k].color)}</color><scale>${k === 'client' ? 0.7 : 1}</scale><Icon><href>http://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href></Icon></IconStyle></Style>\n`;
    });
    out += `<Style id="cable"><LineStyle><color>${kmlColor('#1565C0')}</color><width>3</width></LineStyle></Style>\n`;
    out += `<Style id="drop"><LineStyle><color>${kmlColor('#2E7D32')}</color><width>2</width></LineStyle></Style>\n`;
    TYPE_ORDER.forEach(k => {
      const list = Store.nodes().filter(n => n.type === k);
      if (!list.length) return;
      out += `<Folder><name>${xml(TYPES[k].plural)}</name>\n`;
      list.forEach(n => {
        const desc = [];
        (cfg.fields[k] || []).forEach(f => { if ((n.f || {})[f]) desc.push(`${f}: ${n.f[f]}`); });
        const feed = Model.isNet(n) ? Model.feedCable(n) : null;
        if (feed) {
          const from = Store.get(feed.from);
          const src = Model.srcOf(feed, Model.mainFiber(feed));
          desc.push(`Взима от: ${Model.nodeLabel(from)}${src ? ' (' + Model.srcText(from, src) + ')' : ''}`);
        }
        (n.splitters || []).forEach(sp => desc.push('Сплитер: ' + Model.splitterTitle(sp)));
        out += `<Placemark><name>${xml(n.name || TYPES[k].label)}</name><description>${xml(desc.join('\n'))}</description><styleUrl>#t-${k}</styleUrl><Point><coordinates>${n.lng},${n.lat},0</coordinates></Point></Placemark>\n`;
      });
      out += '</Folder>\n';
    });
    out += '<Folder><name>Кабели</name>\n';
    Store.cables().forEach(c => {
      const pts = Model.cablePoints(c);
      if (!pts) return;
      const to = Store.get(c.to);
      out += `<Placemark><name>${xml(Model.cableTitle(c))}</name><description>${xml(`${fibersTxt(c.fibers)}, ${Math.round(Model.cableLength(c))} м`)}</description><styleUrl>#${to && to.type === 'client' ? 'drop' : 'cable'}</styleUrl><LineString><tessellate>1</tessellate><coordinates>${pts.map(p => p[1] + ',' + p[0] + ',0').join(' ')}</coordinates></LineString></Placemark>\n`;
    });
    out += '</Folder></Document></kml>';
    const ok = await Native.saveText(`pon-karta_${stamp()}.kml`, 'application/vnd.google-earth.kml+xml', out);
    if (ok) toast('KML файлът е записан ✓');
  }

  return { backup, restore, csvClients, csvAll, kml };
})();

const HELP_HTML = `
<h3 style="margin-top:0">Основни неща</h3>
<ul>
  <li><b>Синият бутон +</b> добавя обект: OLT, ODF, шкаф, муфа, кутия, клиент, стълб, шахта, резерв, друго.</li>
  <li>Мястото се избира с <b>кръстчето</b> в средата на картата или с бутона <b>GPS</b> (вашата позиция).</li>
  <li><b>Докоснете обект</b> на картата, за да видите всичко за него. Докоснете <b>линия</b>, за да видите кабела.</li>
  <li>Числото върху кутия/муфа е броят на <b>свободните портове</b> (червено = пълна).</li>
  <li>Обект с <b>червена рамка</b> няма указано откъде взима сигнал.</li>
</ul>

<h3>Връзки — от просто към подробно</h3>
<ol>
  <li><b>Най-просто:</b> в „Откъде взима“ изберете кутията/муфата. Това стига, за да се знае кой от къде взима.</li>
  <li><b>По-подробно:</b> „Свързан към“ — изход на сплитер (напр. С1 1:8, изход 3), PON порт на OLT, или заварка към влакно на входящия кабел.</li>
  <li><b>Най-подробно:</b> „Кабел и влакно“ — брой влакна и кое влакно се използва (с цвета). От панела на кабела → „Влакна“ се описват всички влакна; „Свържи по ред“ свързва много наведнъж.</li>
</ol>
<p>Колкото повече е попълнено, толкова по-точно се показва пътят клиент → кутия → муфа → OLT порт и очакваното затихване.</p>

<h3>Бързо добавяне на клиенти</h3>
<p>Отворете кутията и натиснете <b>„Нов клиент“</b> или директно <b>свободен порт</b> на сплитера — клиентът се свързва автоматично към него.</p>

<h3>Сплитери</h3>
<p>В „Редактирай“ на кутия/муфа → „Сплитери“ → „+ Сплитер“. Поддържат се 1:2 до 1:64 и несиметрични (5/95, 10/90 … 40/60). Може и сплитер след сплитер: за вход изберете изход на първия.</p>

<h3>Кабели и трасета</h3>
<ul>
  <li>Кабелите се създават автоматично от „Откъде взима“. Допълнителен кабел: обект → „Кабел към…“.</li>
  <li><b>Трасе:</b> кабел → „Трасе“ → докосвайте картата по пътя. Точките се прилепват към стълбове и шахти.</li>
  <li>Кабел → долу виждате <b>кои клиенти остават без сигнал</b>, ако се прекъсне.</li>
</ul>

<h3 id="help-sync">Синхронизация с Google Drive (за екипа)</h3>
<ol>
  <li>Влезте в Google акаунта, в чийто Drive ще се пазят данните (добре е да е фирмен).</li>
  <li>Отворете <b>script.google.com</b> → „Нов проект“.</li>
  <li>Изтрийте всичко и поставете съдържанието на файла <b>Code.gs</b> (в папка google-apps-script на проекта).</li>
  <li>Сменете паролата на реда <b>PASSWORD</b> и запазете.</li>
  <li>„Внедряване“ → „Ново внедряване“ → вид „Уеб приложение“ → Изпълнявай като: <b>Аз</b>; Кой има достъп: <b>Всеки</b> → „Внедряване“ → разрешете достъпа.</li>
  <li>Копирайте адреса (завършва на <b>/exec</b>) и го поставете тук в Настройки заедно с паролата. Същото на всеки телефон.</li>
</ol>
<p>Данните са в папка „PON Карта“ в Drive, снимките — в „PON Карта/Снимки“. Приложението работи и без интернет; промените се пращат, когато има връзка. Ако двама променят един и същ обект, печели по-новата промяна.</p>

<h3>Експорт</h3>
<p>Меню → Експорт: таблица за Excel (клиенти или всички обекти), KML за Google Earth / Google My Maps, и архив за възстановяване. При запис можете да изберете Google Drive.</p>
`;
