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
      // райони и места
      const nq = norm(q);
      if (nq.length >= 2 && !filter) {
        const areas = Store.areas().filter(a => norm(a.name).includes(nq));
        const pcard = h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Места'));
        const pul = h('ul', { class: 'list' });
        areas.forEach(a => pul.appendChild(h('li', { class: 'li', onclick: () => { page.close(true); MapView.goToArea(a); } },
          h('span', { html: ICONS.area, style: { color: '#1565C0' } }),
          h('div', { class: 'grow' }, h('div', { class: 't1' }, a.name), h('div', { class: 't2' }, 'район')), h('span', { class: 'arrow' }, '›'))));
        pcard.appendChild(pul);
        const geoOut = h('ul', { class: 'list' });
        const geoBtn = h('button', { class: 'btn small', html: ICONS.gps + ` Търси „${esc(q.trim())}“ на картата` });
        geoBtn.addEventListener('click', async () => {
          geoBtn.disabled = true;
          geoOut.innerHTML = '';
          try {
            const res = await Areas.geocode(q.trim());
            if (!res.length) geoOut.appendChild(h('li', { class: 'li hint' }, 'Нищо не намерих.'));
            res.forEach(r => {
              const go = () => {
                page.close(true);
                const b = Areas.bboxOf(r);
                if (b) MapView.map().fitBounds([[b[0], b[1]], [b[2], b[3]]], { maxZoom: 18 });
                else MapView.map().setView([Number(r.lat), Number(r.lon)], 17);
              };
              geoOut.appendChild(h('li', { class: 'li' },
                h('div', { class: 'grow', onclick: go }, h('div', { class: 't1' }, Areas.placeLabel(r)), h('div', { class: 't2' }, Areas.placeSub(r))),
                h('button', {
                  class: 'btn small', onclick: async () => {
                    const name = await promptDialog('Име на района', Areas.placeLabel(r), 'Добави');
                    if (name) { Areas.save({ name, lat: Number(r.lat), lng: Number(r.lon), zoom: 15, bbox: Areas.bboxOf(r) }); toast(`Районът „${name}“ е добавен`); }
                  }
                }, '+ район')));
            });
          } catch (err) {
            if (err.name !== 'AbortError') geoOut.appendChild(h('li', { class: 'li hint' }, 'Няма връзка с търсачката.'));
          }
          geoBtn.disabled = false;
        });
        pcard.appendChild(geoBtn);
        pcard.appendChild(geoOut);
        results.appendChild(pcard);
      }
      const card = h('div', { class: 'card' });
      card.appendChild(h('div', { class: 'hint' }, list.length ? `Намерени обекти: ${list.length}` : 'Няма намерени обекти'));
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
          field('Вашето име', name, 'Записва се към всяка промяна, за да се знае кой какво е въвел.'),
          field('Език / Language', langSelect())));

        // къде стоят данните + синхронизация
        const kindNow = Sync.kind();
        const pass = h('input', { type: 'password', value: s.syncPass, placeholder: kindNow === 'google' ? 'паролата от скрипта' : 'общата парола' });
        const url = h('input', { type: 'url', value: s.syncUrl, placeholder: kindNow === 'server' ? 'http://192.168.1.10:8080/api' : 'https://script.google.com/macros/s/…/exec' });
        const supaUrl = h('input', { type: 'url', value: s.supaUrl || '', placeholder: 'https://abcd1234.supabase.co' });
        const supaKey = h('input', { type: 'text', value: s.supaKey || '', placeholder: 'sb_publishable_… или eyJ…', autocomplete: 'off', spellcheck: false });
        const auto = h('input', { type: 'checkbox', checked: s.autoSync });
        const status = h('div', { class: 'hint' });
        const paintStatus = () => {
          const st = Sync.state;
          const pend = Sync.pendingCount();
          if (Sync.kind() === 'local') {
            status.textContent = 'Данните са само в този телефон. Пазете архив от време на време (бутона по-долу).';
            status.className = 'hint';
            return;
          }
          status.textContent = !Sync.configured() ? 'Още не е настроено.' :
            (st.status === 'error' ? 'Грешка: ' + st.error : st.status === 'syncing' ? 'Синхронизиране…' : `Последна синхронизация: ${fmtAgo(st.lastSync)}`) +
            (pend ? ` · непратени промени: ${pend}` : '');
          status.className = 'hint' + (st.status === 'error' ? ' warn' : '');
        };
        paintStatus();
        const saveSync = () => {
          if (kindNow === 'supabase') {
            Settings.set('supaUrl', supaUrl.value.trim());
            Settings.set('supaKey', supaKey.value.trim());
          } else if (kindNow !== 'local') {
            Settings.set('syncUrl', url.value.trim());
          }
          Settings.set('syncPass', pass.value);
          Settings.set('autoSync', auto.checked);
          Sync.start();
          paintStatus();
        };
        [url, pass, supaUrl, supaKey, auto].forEach(el => el.addEventListener('change', saveSync));
        const pickKind = async (k) => {
          if (k === kindNow) return;
          const had = kindNow !== 'local' && Sync.configured();
          if (had && !(await confirmDialog(`Данните да стоят в „${Sync.KINDS[k]}“?\n\nВсичко в телефона остава. ` +
            (k === 'local' ? 'Просто спира синхронизацията с колегите.' : 'При първата синхронизация се качва на новото място и се събира с каквото има там.'), 'Смени'))) return;
          Settings.set('syncKind', k);
          Sync.start();
          page.render();
        };
        const kindList = h('div', { class: 'kind-list' }, Object.keys(Sync.KINDS).map(k =>
          h('button', { type: 'button', class: 'kind-item' + (k === kindNow ? ' on' : ''), onclick: () => pickKind(k) },
            h('span', { class: 'kind-dot' }),
            h('span', { class: 'grow' }, h('b', null, Sync.KINDS[k]), h('small', null, KIND_INFO[k])))));
        const pw = field('Парола', h('div', { class: 'row', style: { alignItems: 'center' } }, pass,
          h('div', { style: { flex: '0 0 auto' } }, h('button', { class: 'btn small', type: 'button', onclick: () => { pass.type = pass.type === 'password' ? 'text' : 'password'; } }, '👁'))),
          kindNow === 'supabase' ? 'Паролата, която сте написали в SQL файла.' : kindNow === 'server' ? 'PON_PASSWORD от сървъра.' : null);
        const testBtn = h('button', {
          class: 'btn', onclick: async () => {
            saveSync();
            try {
              const r = await Sync.test();
              Sync.log(`Проверка: връзката работи, на сървъра има ${r.rev} промени.` + (r.folder ? ` Папка: ${r.folder}` : ''));
              toast(`Връзката работи ✓ (${r.rev} промени на сървъра)`);
              if (r.folder) Settings.set('syncFolder', r.folder);
              page.render();
            }
            catch (e) { toast(e.message, 'error'); }
          }
        }, 'Провери връзката');
        const bgBox = Native.has() && window.AndroidBridge.queueUpload && kindNow !== 'supabase' ? (() => {
          const bg = h('input', { type: 'checkbox', checked: !!Settings.get('bgUpload') });
          bg.addEventListener('change', () => { Settings.set('bgUpload', bg.checked); if (!bg.checked) Sync.cancelBackground(); });
          let last = 0;
          try { last = window.AndroidBridge.lastBackgroundUpload(); } catch (e) { /* */ }
          return h('label', { class: 'check' }, bg, h('span', null, 'Качвай промените и след като затворите приложението',
            h('small', { class: 'hint', style: { display: 'block' } }, 'Ако сте работили без интернет, Android ще ги прати, щом се появи връзка.' + (last ? ` Последно във фона: ${fmtAgo(last)}.` : ''))));
        })() : null;
        wrap.appendChild(h('div', { class: 'card', id: 'sync-card' },
          h('div', { class: 'card-title' }, h('span', { class: 'grow' }, 'Къде стоят данните'),
            kindNow !== 'local' ? h('button', { class: 'btn small ghost', onclick: () => help(kindNow === 'google' ? 'sync' : kindNow) }, 'Как се настройва?') : null),
          kindList,
          kindNow === 'local' ? status : h('div', { class: 'kind-fields' },
            kindNow === 'supabase'
              ? [field('Адрес на проекта (Project URL)', supaUrl), field('Публичен ключ (publishable или anon)', supaKey, 'От Project Settings → API. Не слагайте тайния ключ (secret / service_role).')]
              : field(kindNow === 'server' ? 'Адрес на сървъра' : 'Адрес на скрипта', url, kindNow === 'server' ? 'Завършва на /api. С http:// става само във вашата мрежа; за навън сложете https.' : null),
            pw,
            h('label', { class: 'check' }, auto, 'Автоматична синхронизация (всяка минута)'),
            bgBox,
            status,
            kindNow === 'google' && Settings.get('syncFolder') ? h('button', { class: 'btn ghost', style: { paddingLeft: 0 }, onclick: () => Native.open(Settings.get('syncFolder')) }, 'Отвори папката с данните в Google Drive') : null,
            h('div', { class: 'btns', style: { marginTop: '10px' } },
              testBtn,
              h('button', { class: 'btn primary', html: ICONS.sync + ' Синхронизирай', onclick: async () => { saveSync(); await Sync.syncNow(true); paintStatus(); } }),
              h('button', {
                class: 'btn', onclick: async () => {
                  if (await confirmDialog('Да се изтеглят ли наново всички данни? (вашите непратени промени се запазват)', 'Изтегли')) {
                    saveSync(); await Sync.resetAndPull(); paintStatus();
                  }
                }
              }, 'Изтегли всичко наново')))));

        // дневник на синхронизацията
        const logBox = h('div', { class: 'synclog' });
        const paintLog = () => {
          logBox.innerHTML = '';
          const lines = Sync.logLines().slice().reverse();
          if (!lines.length) logBox.appendChild(h('div', { class: 'hint' }, 'Още няма записи.'));
          lines.forEach(l => logBox.appendChild(h('div', { class: 'synclog-row' }, h('b', null, fmtDate(l.t).slice(11) + ' '), l.m)));
        };
        paintLog();
        Sync.onChange(paintLog);
        wrap.appendChild(h('div', { class: 'card' },
          h('details', null, h('summary', { style: { fontWeight: 700, cursor: 'pointer' } }, 'Дневник на синхронизацията'),
            h('div', { class: 'hint', style: { margin: '6px 0' } }, 'Ако нещо не се праща, направете снимка на екрана с това и я пратете.'),
            logBox)));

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
          h('button', { class: 'btn block', html: ICONS.stats + ' Оптичен бюджет (затихвания)…', onclick: () => Optics.settingsPage() }),
          h('div', { style: { height: '12px' } }),
          h('div', { class: 'field-label' }, 'Видове обекти в менюто „Добави“'),
          typesBox));

        // обновяване
        const repoInp = h('input', { type: 'text', value: Settings.get('updateRepo') || UPDATE_REPO, placeholder: 'потребител/хранилище' });
        repoInp.addEventListener('change', () => Settings.set('updateRepo', repoInp.value.trim()));
        const tokInp = h('input', { type: 'password', value: Settings.get('updateToken') || '', placeholder: 'само ако хранилището е частно' });
        tokInp.addEventListener('change', () => Settings.set('updateToken', tokInp.value.trim()));
        const autoUpd = h('input', { type: 'checkbox', checked: Settings.get('autoUpdate') !== false });
        autoUpd.addEventListener('change', () => Settings.set('autoUpdate', autoUpd.checked));
        if (Updater.canUpdate()) wrap.appendChild(h('div', { class: 'card' },
          h('div', { class: 'card-title' }, h('span', { class: 'grow' }, 'Обновяване'), h('span', { class: 'hint' }, 'версия ' + Native.version())),
          h('div', { class: 'hint', style: { marginBottom: '10px' } }, 'Приложението проверява в GitHub дали има нова версия. Ако има, я сваля и пита за инсталиране. Данните остават.'),
          h('label', { class: 'check' }, autoUpd, 'Проверявай сам при пускане'),
          field('Хранилище в GitHub', repoInp),
          field('Ключ за достъп (token)', tokInp, 'Трябва само ако хранилището е частно. Вижте Помощ.'),
          h('button', { class: 'btn primary', html: ICONS.upload + ' Провери сега', onclick: () => Updater.check(true) })));

        // данни
        wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Данни'),
          h('div', { class: 'hint', style: { marginBottom: '10px' } }, 'Архивът може да се запише във вашия Google Drive — изберете Drive в прозореца за запис.'),
          h('div', { class: 'btns' },
            h('button', { class: 'btn', html: ICONS.download + ' Архив', onclick: () => Export.backup(false) }),
            h('button', { class: 'btn', html: ICONS.download + ' Архив със снимки', onclick: () => Export.backup(true) }),
            h('button', { class: 'btn', html: ICONS.upload + ' Внеси архив', onclick: () => Export.restore() }),
            h('button', { class: 'btn', onclick: () => Export.kml() }, 'Google Earth (KML)'),
            Store.allRaw().some(o => String(o.id).startsWith('demo-') && !o.deleted)
              ? h('button', { class: 'btn danger', onclick: deleteDemo }, 'Изтрий примерните данни (демо)') : null,
            h('button', { class: 'btn', html: ICONS.download + ' Excel (.xlsx)', onclick: () => Excel.exportPage() }),
            h('button', { class: 'btn', html: ICONS.upload + ' Внос на клиенти', onclick: () => Excel.importPage() })),
          Store.nodes().length ? h('div', { class: 'btns', style: { marginTop: '10px' } },
            h('button', { class: 'btn danger', html: ICONS.del + ' Изтрий всички обекти', onclick: () => Areas.purge(null) })) : null));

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

  async function deleteDemo() {
    const list = Store.allRaw().filter(o => String(o.id).startsWith('demo-') && !o.deleted);
    if (!list.length) return;
    if (!(await confirmDialog(`Да изтрия ли ${list.length} примерни записа (демо мрежата)? Вашите истински данни не се пипат.`, 'Изтрий', true))) return;
    list.forEach(o => Store.remove(o.id, { noTrash: true }));
    UI.closeSheet();
    toast('Примерните данни са изтрити');
    if (Sync.configured()) Sync.syncNow(false);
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
      body: () => h('div', { class: 'card help', html: I18N.isEn() && window.HELP_HTML_EN ? window.HELP_HTML_EN : HELP_HTML }),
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

  /** Избор на език — имената на езиците не се превеждат */
  function langSelect() {
    const sel = h('select', { 'data-notr': '' }, Object.entries(I18N.LANGS).map(([k, v]) => h('option', { value: k, selected: I18N.lang() === k }, v)));
    sel.addEventListener('change', () => {
      Settings.set('userName', (document.querySelector('#onb-name') || {}).value || Settings.get('userName') || '');
      I18N.set(sel.value);
    });
    return sel;
  }

  // ------------------------------------------------------------ първо пускане
  function onboarding() {
    const name = h('input', { type: 'text', id: 'onb-name', placeholder: 'напр. Иван', value: Settings.get('userName') || '' });
    let where = Sync.kind();
    const kindList = h('div', { class: 'kind-list' });
    const paintKinds = () => {
      kindList.innerHTML = '';
      Object.keys(Sync.KINDS).forEach(k => kindList.appendChild(
        h('button', { type: 'button', class: 'kind-item' + (k === where ? ' on' : ''), onclick: () => { where = k; paintKinds(); } },
          h('span', { class: 'kind-dot' }),
          h('span', { class: 'grow' }, h('b', null, Sync.KINDS[k]), h('small', null, KIND_INFO[k])))));
    };
    paintKinds();
    const page = UI.openPage({
      title: 'Здравейте',
      body: () => h('div', null,
        h('div', { class: 'card' },
          h('div', { class: 'lang-top' }, langSelect()),
          h('div', { class: 'logo-big' }, h('img', { src: 'img/icon.svg', alt: '' }), h('div', { class: 'nm' }, APP_NAME)),
          h('p', { class: 'hint', style: { textAlign: 'center', fontSize: '15px' } },
            'Тук си държим мрежата: къде са кутиите и муфите, кой клиент откъде взима и кои портове са свободни.')),
        h('div', { class: 'card' },
          field('Как се казвате?', name, 'Пише се до всяка промяна, за да се знае кой какво е въвел.')),
        h('div', { class: 'card' },
          h('div', { class: 'card-title' }, 'Къде да стоят данните?'),
          h('div', { class: 'hint', style: { marginBottom: '8px' } }, 'Във всеки случай всичко е и в телефона, и работи без интернет. Въпросът е дали и къде да се събира, за да го виждат колегите. Може да се смени по-късно от Настройки.'),
          kindList),
        h('div', { class: 'card help', html: `
          <h3 style="margin-top:0">Как започваме</h3>
          <ol>
            <li>Натиснете синия плюс долу вдясно и изберете какво добавяте.</li>
            <li>Местете картата, докато кръстчето застане на мястото, и натиснете „Тук“. Ако сте точно там, натиснете GPS.</li>
            <li>В „Откъде взима“ изберете кутията или муфата, от която идва сигналът.</li>
          </ol>
          <p>Докоснете нещо на картата и ще видите всичко за него.</p>` })),
      foot: h('div', { class: 'page-foot' },
        h('button', { class: 'btn primary', onclick: () => finish() }, 'Започваме')),
    });
    function finish() {
      Settings.set('userName', name.value.trim());
      Settings.set('syncKind', where);
      Settings.set('onboarded', true);
      Sync.start();
      page.close(true);
      if (where !== 'local' && !Sync.configured()) {
        const sp = settings();
        setTimeout(() => { const el = sp.el.querySelector('#sync-card'); if (el) el.scrollIntoView(); }, 150);
      }
    }
  }

  // ------------------------------------------------------------ меню и слоеве
  async function menu() {
    const outs = Outage.records().filter(r => !r.endedAt).length;
    const v = await chooseDialog(APP_NAME, [
      { label: 'Търсене', icon: ICONS.search, value: 'search' },
      { label: 'Наблизо', icon: ICONS.locate, value: 'near', sub: 'кутии и клиенти около вас' },
      { label: 'Сканирай QR', icon: ICONS.qr, value: 'scan', sub: 'етикет на кутия или баркод на ONT' },
      { group: 'Мрежата' },
      { label: 'Авария', icon: ICONS.alert, value: 'outage', sub: outs ? `активни: ${outs}` : 'кои клиенти са без връзка, телефони за Viber' },
      { label: 'Свободни изходи', icon: ICONS.link, value: 'free', sub: 'по райони и най-близките' },
      { label: 'Проверка на мрежата', icon: ICONS.check, value: 'check', sub: 'липсващи връзки, грешки в данните' },
      { label: 'Райони', icon: ICONS.area, value: 'areas', sub: 'Средец, селата и т.н.' },
      { label: 'Статистика', icon: ICONS.stats, value: 'stats' },
      { label: 'Покажи цялата мрежа', icon: ICONS.eye, value: 'fit' },
      { group: 'Справки и печат' },
      { label: 'Справки и списъци', icon: ICONS.list, value: 'reports', sub: 'клиенти по улица, по кутия, по порт' },
      { label: 'Печат на картата', icon: ICONS.print, value: 'printmap' },
      { label: 'QR етикети за печат', icon: ICONS.qr, value: 'labels' },
      { group: 'Данни' },
      { label: 'Excel, архив, внос', icon: ICONS.download, value: 'export' },
      Sync.kind() !== 'local' ? { label: 'Синхронизирай сега', icon: ICONS.sync, value: 'sync', sub: Sync.configured() ? `последно ${fmtAgo(Sync.state.lastSync)}` : 'не е настроена' } : null,
      { label: 'Кошче', icon: ICONS.del, value: 'trash', sub: 'изтритото през последните 30 дни' },
      { label: 'Карта без интернет', icon: ICONS.download, value: 'offline', sub: 'изтегли картата за районите си' },
      { group: 'Приложение' },
      { label: 'Настройки', icon: ICONS.settings, value: 'settings' },
      Updater.canUpdate() ? { label: 'Провери за нова версия', icon: ICONS.upload, value: 'update', sub: 'сега е ' + Native.version() } : null,
      window.__installPrompt ? { label: 'Инсталирай като приложение', icon: ICONS.download, value: 'install', sub: 'с икона, в отделен прозорец' } : null,
      { label: 'Помощ', icon: ICONS.help, value: 'help' },
    ]);
    if (v === 'outage') { Outage.start(); return; }
    if (v === 'offline') { OfflineMap.open(); return; }
    if (v === 'free') { FreePorts.open(); return; }
    if (v === 'check') { NetCheck.open(); return; }
    if (v === 'update') { Updater.check(true); return; }
    if (v === 'install' && window.__installPrompt) { const ev = window.__installPrompt; window.__installPrompt = null; ev.prompt(); return; }
    if (v === 'trash') { Trash.open(); return; }
    if (v === 'scan') { Scanner.scanAndOpen(); return; }
    if (v === 'near') { Nearby.open(); return; }
    if (v === 'labels') { Labels.open(); return; }
    if (v === 'search') search();
    else if (v === 'areas') Areas.manage();
    else if (v === 'reports') Reports.open();
    else if (v === 'printmap') {
      const t = await promptDialog('Заглавие на листа', 'Мрежа', 'Печат', 'Ще се отпечата това, което се вижда на картата. Може да го запишете и като PDF.');
      if (t) Printer.printMap(t);
    }
    else if (v === 'stats') stats();
    else if (v === 'sync') Sync.syncNow(true);
    else if (v === 'fit') MapView.fitAll();
    else if (v === 'settings') settings();
    else if (v === 'export') {
      const e = await chooseDialog('Експорт и внос', [
        { label: 'Excel (.xlsx)', value: 'xlsx', sub: 'кутии, клиенти, муфи — по листове, с избор на колони' },
        { label: 'Внос на клиенти от Excel/CSV', value: 'impc', sub: 'от стара таблица или от друга програма' },
        { label: 'CSV: клиенти', value: 'csvc', sub: 'прост текстов файл' },
        { label: 'CSV: всички обекти', value: 'csva' },
        { label: 'Google Earth (KML)', value: 'kml' },
        { label: 'Архив', value: 'bak', sub: 'за възстановяване' },
        { label: 'Архив със снимките', value: 'bakp' },
        { label: 'Внеси архив', value: 'imp' },
      ]);
      if (e === 'xlsx') Excel.exportPage();
      else if (e === 'impc') Excel.importPage();
      else if (e === 'csvc') Export.csvClients();
      else if (e === 'csva') Export.csvAll();
      else if (e === 'kml') Export.kml();
      else if (e === 'bak') Export.backup(false);
      else if (e === 'bakp') Export.backup(true);
      else if (e === 'imp') Export.restore();
    }
    else if (v === 'help') help();
  }

  function layers() {
    const close = () => { UI.popBack(close); wrap.remove(); };
    const list = h('div', { class: 'choose-list', style: { padding: '0 16px 6px' } });
    const section = (t, hint) => {
      list.appendChild(h('div', { class: 'choose-group', style: { paddingLeft: 0 } }, t));
      if (hint) list.appendChild(h('div', { class: 'hint', style: { margin: '-2px 0 4px' } }, hint));
    };
    const radio = (name, value, current, label, sub, onPick) => {
      const r = h('input', { type: 'radio', name, checked: value === current });
      r.addEventListener('change', () => { if (r.checked) onPick(value); });
      list.appendChild(h('label', { class: 'check' }, r, h('span', null, label, sub ? h('small', { class: 'hint', style: { display: 'block' } }, sub) : null)));
    };

    section('Покажи само', 'Първото докосване показва само това. Следващите добавят или махат.');
    const lnow = Settings.get('layers');
    const onlyRow = h('div', { class: 'only-row' });
    onlyRow.appendChild(h('button', { class: 'chip' + (allTypesOn(lnow) ? ' on' : ''), onclick: () => { showAllTypes(); close(); layers(); } }, 'Всичко'));
    ONLY_GROUPS.forEach(g => onlyRow.appendChild(h('button', {
      class: 'chip' + (!allTypesOn(lnow) && groupOn(lnow, g) ? ' on' : ''),
      onclick: () => { toggleGroup(g.key); close(); layers(); },
    }, g.label)));
    list.appendChild(onlyRow);

    section('Карта');
    const tilesNow = Settings.get('tiles') || 'osm';
    Object.entries(TILE_SOURCES).forEach(([k, v]) => {
      if (k === 'custom' && tilesNow !== 'custom') return;
      radio('tiles', k, tilesNow, v.label, null, (val) => { Settings.set('tiles', val); MapView.setTiles(); });
    });
    list.appendChild(h('button', { class: 'btn small ghost', style: { alignSelf: 'flex-start' }, onclick: () => { close(); OfflineMap.open(); } }, 'Изтегли картата за без интернет…'));

    section('Кадастър', 'Безплатно, от АГКК. Вижда се, като приближите. За някои места още няма данни.');
    Object.entries(OVERLAYS).forEach(([k, def]) => {
      const cb = h('input', { type: 'checkbox', checked: !!(Settings.get('overlays') || {})[k] });
      cb.addEventListener('change', () => {
        const o = Object.assign({}, Settings.get('overlays') || {});
        o[k] = cb.checked;
        Settings.set('overlays', o);
        MapView.setOverlays();
        if (cb.checked && MapView.map().getZoom() < def.minZoom) toast('Приближете картата, за да се види');
      });
      list.appendChild(h('label', { class: 'check' }, cb, def.label));
    });

    section('Кабели');
    const linksNow = Settings.get('links') || 'faded';
    Object.entries(LINK_MODES).forEach(([k, v]) => {
      radio('links', k, linksNow, v.label, v.sub, (val) => { Settings.set('links', val); MapView.render(); });
    });

    section('Обекти');
    const L0 = Settings.get('layers');
    TYPE_ORDER.forEach(k => {
      const cb = h('input', { type: 'checkbox', checked: L0[k] !== false });
      cb.addEventListener('change', () => {
        const l = Object.assign({}, Settings.get('layers'));
        l[k] = cb.checked;
        Settings.set('layers', l);
        MapView.render();
        Areas.paintBar();
      });
      list.appendChild(h('label', { class: 'check' }, cb, h('span', { html: markerSvg(k), style: { width: '30px', display: 'flex', justifyContent: 'center' } }), TYPES[k].plural));
    });
    const lb = h('input', { type: 'checkbox', checked: L0.labels !== false });
    lb.addEventListener('change', () => {
      const l = Object.assign({}, Settings.get('layers'));
      l.labels = lb.checked;
      Settings.set('layers', l);
      MapView.updateLabels();
    });
    list.appendChild(h('label', { class: 'check' }, lb, 'Имената на обектите (като приближите)'));
    const cl = h('input', { type: 'checkbox', checked: L0.cluster !== false });
    cl.addEventListener('change', () => {
      const l = Object.assign({}, Settings.get('layers'));
      l.cluster = cl.checked;
      Settings.set('layers', l);
      MapView.render();
    });
    list.appendChild(h('label', { class: 'check' }, cl, 'Събирай близките клиенти в кръгче с брой'));
    const pl = h('input', { type: 'checkbox', checked: L0.planned !== false });
    pl.addEventListener('change', () => {
      const l = Object.assign({}, Settings.get('layers'));
      l.planned = pl.checked;
      Settings.set('layers', l);
      MapView.render();
    });
    list.appendChild(h('label', { class: 'check' }, pl, 'Планираните (с пунктир)'));

    const wrap = h('div', { class: 'dialog-wrap', onclick: (e) => { if (e.target === wrap) close(); } },
      h('div', { class: 'dialog' }, h('div', { class: 'dialog-title' }, 'Какво да се вижда'), list,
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
  function csv(rows) {
    if (I18N.isEn()) rows = rows.map((r, i) => r.map(v => typeof v === 'string' ? I18N.t(v, i > 0) : v));
    return '﻿' + rows.map(r => r.map(csvCell).join(';')).join('\r\n');
  }

  async function saveCsv(name, rows) {
    const ok = await Native.saveText(`${name}_${stamp()}.csv`, 'text/csv', csv(rows));
    if (ok) toast('Записано. Отваря се с Excel.');
  }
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

  return { backup, restore, csvClients, csvAll, kml, saveCsv };
})();

const KIND_INFO = {
  local: 'Без интернет и без настройки. Ако работите сам. Пазете архив от време на време.',
  google: 'Безплатно. Данните са в папка във вашия Google Drive. Настройва се веднъж, за около 10 минути.',
  server: 'Компютър в офиса или нает сървър. Програмата е в папка server. Данните са само при вас.',
  supabase: 'Безплатна база в интернет (supabase.com), без Google. Безплатният проект заспива след седмица без работа.',
};

const HELP_HTML = `
<h3 style="margin-top:0">Накратко</h3>
<p>Синият плюс долу вдясно добавя нещо ново. Докоснете обект на картата, за да видите всичко за него. Докоснете линия, за да видите кабела.</p>
<p>Числото върху кутия или муфа показва колко порта са свободни. Ако е червено, кутията е пълна. Обект с червена рамка още няма въведено откъде взима.</p>

<h3>Как да не се объркваме с линиите</h3>
<p>Като докоснете кутия, муфа или клиент, се осветява само свързаното с тях:</p>
<ul>
  <li>червено е пътят нагоре до OLT,</li>
  <li>синьо е това, което захранва надолу,</li>
  <li>зелено са дроповете до клиентите.</li>
</ul>
<p>Другите обекти избледняват. От бутона със слоевете (над бутона за GPS) може да изберете кабелите да са бледи, оцветени по PON порт, всички или скрити.</p>

<h3>Райони</h3>
<p>Горе под търсачката има бутони с районите, например „гр. Средец“. Едно докосване и отивате там. Нов район добавяте с плюса до тях. Може да го потърсите по име или да запишете това, което се вижда в момента. Районите са общи за всички.</p>

<h3>Откъде взима</h3>
<p>Може да се попълни малко или много, според това колко знаете.</p>
<ol>
  <li>Най-малкото: изберете кутията или муфата, от която идва. Това стига, за да се знае кой от къде взима.</li>
  <li>Повече: в „Свързан към“ изберете изхода на сплитера, PON порта на OLT или влакното от входящия кабел.</li>
  <li>Най-подробно: в „Кабел и влакно“ пишете колко влакна има кабелът и кое се ползва. От кабела, бутон „Влакна“, може да опишете всички. „Свържи по ред“ ги нарежда наведнъж.</li>
</ol>
<p>Колкото повече е попълнено, толкова по-точно се вижда пътят до OLT и затихването.</p>

<h3>Клиент от кутия</h3>
<p>Отворете кутията и натиснете „Нов клиент“. Или направо натиснете свободен порт на сплитера. Клиентът се връзва към него сам.</p>

<h3>Сплитери</h3>
<p>„Редактирай“ на кутията или муфата, после „Сплитер“. Има от 1:2 до 1:64 и неравни от 5/95 до 40/60. Ако е сплитер след сплитер, за вход на втория изберете изход на първия.</p>

<h3>Кабели и трасета</h3>
<p>Кабелът се прави сам, когато изберете откъде взима нещо. Ако трябва допълнителен, от обекта натиснете „Кабел към…“.</p>
<p>За да начертаете откъде минава кабелът: докоснете го, натиснете „Трасе“ и чукайте по картата по пътя му. Точките залепват за стълбовете и шахтите.</p>
<p>Долу в кабела пише кои клиенти остават без сигнал, ако се скъса.</p>

<h3>Справки и печат</h3>
<p>От менюто, „Справки и списъци“. Избирате какво (клиенти, кутии, кабели), къде (район или това, което се вижда) и как да се групира (по улица, по кутия, по PON порт). Списъкът се вади в Excel или се печата. При печат може да изберете „Запази като PDF“.</p>
<p>„Печат на картата“ отпечатва това, което се вижда на екрана.</p>

<h3>Кадастър</h3>
<p>От слоевете може да включите сградите и имотите от кадастъра. Безплатно е и идва направо от АГКК. Вижда се, като приближите. За някои места, например Средец, в тази услуга още няма данни.</p>

<h3 id="help-sync">Работа в екип през Google Drive</h3>
<p>Прави се веднъж, от един човек:</p>
<ol>
  <li>Влезте в Google акаунта, в който ще стоят данните. По-добре да е отделен, фирмен, но обикновен @gmail.com.</li>
  <li>Отворете script.google.com и натиснете „New project“.</li>
  <li>Изтрийте каквото има и поставете файла Code.gs (от папката google-apps-script).</li>
  <li>На реда с PASSWORD сменете паролата и запазете с Ctrl+S.</li>
  <li>Deploy, New deployment, вид „Web app“. Execute as: Me. Who has access: Anyone (не „Anyone with Google account“). После разрешете достъпа.</li>
  <li>Копирайте Web app URL, който завършва на /exec.</li>
</ol>
<p>На всеки телефон: Меню, Настройки, „Къде стоят данните“, Google Drive. Поставяте адреса и паролата и натискате „Провери връзката“.</p>
<p>Ако Code.gs се смени с нова версия: поставете новия текст, но си върнете паролата на реда PASSWORD. После Deploy, Manage deployments, моливчето, Version: New version, Deploy. Адресът остава същият.</p>
<p>Данните стоят в папка „PON Карта“ в Drive, снимките в „PON Карта/Снимки“. Приложението работи и без интернет. Каквото сте въвели, се праща, когато има връзка. Ако двама пипнат едно и също, остава по-новото.</p>

<h3 id="help-server">Собствен сървър</h3>
<p>Вместо в Google Drive данните може да стоят на ваш компютър. Става всеки компютър, който е постоянно включен (Linux, Windows или Mac), или нает сървър.</p>
<ol>
  <li>Инсталирайте Node.js, версия 18 или по-нова.</li>
  <li>Свалете проекта от GitHub (зеленият бутон Code, Download ZIP) и го разархивирайте.</li>
  <li>В папката на проекта пуснете: <code>PON_PASSWORD=вашата-парола node server/pon-karta-server.js</code></li>
  <li>В приложението изберете „Собствен сървър“. Адресът е http://адреса-на-компютъра:8080/api, например http://192.168.1.10:8080/api. Паролата е тази от PON_PASSWORD.</li>
</ol>
<p>С Docker е още по-лесно: сменете паролата в server/docker-compose.yml и пуснете <code>docker compose -f server/docker-compose.yml up -d</code> от папката на проекта.</p>
<p>С http:// работи само в мрежата на офиса. Ако искате да синхронизирате и от терена, сървърът трябва да се вижда от интернет и да е с https, например зад Caddy или nginx.</p>
<p>Сървърът прави архив всяка нощ в папката с данните (pon-karta-data). Пазете копие и на друго място. На адреса без /api се отваря и уеб версията на приложението.</p>

<h3 id="help-supabase">Supabase</h3>
<p>Supabase е безплатна база данни в интернет. Не иска Google акаунт и не се пипа никакъв скрипт. Прави се веднъж, от един човек:</p>
<ol>
  <li>Регистрирайте се в supabase.com и натиснете New project. За регион изберете Frankfurt, най-близо е.</li>
  <li>Отворете SQL Editor, New query, и поставете целия файл supabase/pon-karta.sql от GitHub.</li>
  <li>Намерете реда със СМЕНЕТЕ-МЕ, напишете там вашата парола и натиснете Run.</li>
  <li>Отидете в Project Settings, API. Копирайте Project URL и публичния ключ (publishable, или anon при по-старите проекти).</li>
  <li>В приложението изберете „Supabase“ и поставете адреса, ключа и паролата.</li>
</ol>
<p>Ключът е публичен, но сам по себе си не стига: без паролата нищо не се вижда. Тайния ключ (secret или service_role) не го слагайте в приложението.</p>
<p>Безплатният проект има 500 MB място, стига за десетки хиляди обекта и няколко хиляди снимки. Ако една седмица никой не синхронизира, Supabase приспива проекта. Тогава влезте в supabase.com и натиснете Restore. Данните не се губят.</p>
<p>За да смените паролата: в SQL Editor пуснете <code>update pk_meta set v = 'новата-парола' where k = 'password';</code> и я сменете на всеки телефон.</p>

<h3 id="help-local">Само в телефона</h3>
<p>Ако работите сам, не е нужно нищо да се настройва. Всичко стои в телефона. Само от време на време правете архив (Настройки, Данни, Архив) и го пазете другаде, например в Google Drive. Ако телефонът се счупи, архивът се внася в новия.</p>
<p>Ако по-късно дойдат колеги, изберете Google Drive, собствен сървър или Supabase. При първата синхронизация всичко от телефона се качва там.</p>

<h3>Нова версия на приложението</h3>
<p>Когато в GitHub има нова версия, приложението само пита дали да я свали. Натискате „Обнови“, после „Инсталиране“. Данните остават. Може да проверите и ръчно: Меню, „Провери за нова версия“.</p>
<p>Първия път Android ще поиска да разрешите инсталиране от PON Карта. Разрешавате и се връщате назад.</p>
<p>Ако хранилището в GitHub е частно, трябва ключ за достъп. В GitHub: снимката горе вдясно, Settings, Developer settings, Personal access tokens, Fine-grained tokens, Generate new token. Избирате само хранилището pon-karta и право Contents: Read-only. Копирате ключа и го поставяте в приложението, в Настройки, Обновяване. Прави се на всеки телефон.</p>

<h3>Авария</h3>
<p>Меню, „Авария“. Посочвате на картата скъсания кабел или повредената кутия и веднага виждате кои клиенти са без връзка. „Сподели списъка“ го праща по Viber или където искате, „Телефоните“ копира само номерата.</p>
<p>Ако не знаете къде е проблемът, изберете „Клиенти се обаждат“ и отбележете тези, които са звънили. Приложението търси последното общо място по пътя им. Там най-често е повредата.</p>
<p>„Запиши аварията“ я показва с червен надпис на картата на всички таблети, докато някой не натисне „Отстранена“.</p>

<h3>Проверка на мрежата</h3>
<p>Меню, „Проверка на мрежата“. Показва какво липсва или не се връзва: кутии без връзка нагоре, клиенти без изход, един изход вързан два пъти, слабо измерено ниво. Докоснете ред и отивате на обекта. След като го оправите, се връщате с „Назад“.</p>

<h3>Схема на муфа или кутия</h3>
<p>От обекта, бутон „Схема“. Вляво е какво влиза, в средата сплитерите, вдясно какво излиза към кой обект. Линиите са в цвета на влакното. Отпечатва се с бутона горе вдясно и може да се лепне в муфата.</p>

<h3>Свободни изходи</h3>
<p>Меню, „Свободни изходи“. Колко места има по райони и в кои кутии. Ако GPS-ът е включен, може да ги подредите по най-близки. „На картата“ ги показва в зелено.</p>

<h3>Планирано и неактивно</h3>
<p>Във всеки обект и кабел има „Състояние“. Планираното се рисува с пунктир и може да се скрие от слоевете. Спрените клиенти са сиви и не се броят при авария. Когато планираният обект стане изграден, кабелът към него също става изграден.</p>

<h3>Excel</h3>
<p>Меню, „Excel, архив, внос“, после „Excel (.xlsx)“. Отметнете кои листове искате (кутии, клиенти, муфи, кутии с клиентите им и др.). С „Колони“ махате излишното. Изборът се помни.</p>
<p>„Внос на клиенти“ взима стара таблица (.xlsx или .csv). За всяка колона казвате какво е. Ако има кутия и изход, клиентът се връзва сам. Ако клиентът вече го има (по име или сериен номер на ONT), данните му се обновяват, не се дублира.</p>

<h3>Архив и Google Earth</h3>
<p>От същото меню: файл за Google Earth и архив, от който всичко може да се върне. При запис може да изберете Google Drive.</p>

<h3>Карта без интернет</h3>
<p>Меню, „Карта без интернет“, „Изтегли район“. Избирате някой от районите или ограждате място на картата. Град като Средец е няколко MB, цялата община е около 15–20 MB. Тегли се веднъж, по-добре през Wi-Fi. После картата се вижда и без покритие.</p>
<p>Ползва се векторната карта на OpenFreeMap (данните са от OpenStreetMap). Обикновената карта на OpenStreetMap не разрешава да се тегли на едро, затова е тази. Тя е и по-ясна, с имената на български. Кадастърът и сателитът не се теглят. Ако таблетът е много стар и не може да я покаже, приложението се връща на обикновената карта.</p>
<p>Веднъж на няколко месеца натиснете „Обнови“, за да се появят новите улици.</p>

<h3>Качване във фона</h3>
<p>Настройки, „Къде стоят данните“, „Качвай промените и след като затворите приложението“. Ако сте работили без интернет и сте затворили приложението, Android ще ги прати сам, щом се появи връзка. По подразбиране е изключено. Със Supabase не се ползва.</p>
`;
