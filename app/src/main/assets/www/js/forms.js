'use strict';
/* Форми: добавяне/редакция на обект, кабел, влакна, снимки, изтриване */

const Forms = (() => {

  function field(label, input, hint) {
    return h('div', { class: 'field' }, h('label', null, label), input, hint ? h('div', { class: 'hint' }, hint) : null);
  }

  /** Предложения за попълване от вече въведени стойности */
  function suggestions(kind, key) {
    const vals = new Set();
    const list = kind === 'cable' ? Store.cables() : Store.nodes().filter(n => n.type === kind);
    for (const o of list) {
      const v = key === '__name' ? o.name : (o.f || {})[key];
      if (v && String(v).length < 60) vals.add(String(v));
      if (vals.size > 60) break;
    }
    return Array.from(vals).sort(cmpName);
  }

  let dlCounter = 0;
  function textInput(value, opts) {
    opts = opts || {};
    const inp = h('input', { type: opts.type || 'text', value: value == null ? '' : value, placeholder: opts.placeholder || '', inputmode: opts.inputmode || null });
    if (opts.suggest && opts.suggest.length) {
      const id = 'dl' + (++dlCounter);
      inp.setAttribute('list', id);
      return h('div', null, inp, h('datalist', { id }, opts.suggest.map(v => h('option', { value: v }))));
    }
    return inp;
  }
  function inputOf(el) { return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el : el.querySelector('input,textarea'); }

  function isLongField(k) { return /бележ|описан|коментар/i.test(k); }

  /** Мястото на телефона сега (GPS) */
  function phonePos() {
    const me = MapView.me();
    if (me && Date.now() - me.at < 30000 && me.acc < 50) return Promise.resolve(me);
    return new Promise(resolve => {
      if (!navigator.geolocation) { resolve(null); return; }
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
        () => resolve(me || null),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 });
    });
  }

  function sourceButton(getNode, getExclude, getKey, setKey, opts) {
    const btn = h('button', { type: 'button', class: 'picker' });
    function paint() {
      const node = getNode();
      const key = getKey();
      btn.innerHTML = '';
      btn.classList.toggle('empty', !key);
      let label = '— не е указано —', sub = '';
      if (key && opts && opts.extraLabel && opts.extraLabel(key)) {
        label = opts.extraLabel(key);
      } else if (key && node) {
        const src = Model.parseSrcKey(key);
        label = Model.srcText(node, src);
        const used = Model.consumers(node, src, getExclude());
        if (used.length) sub = '⚠ вече заето ' + used.map(Model.consumerText).join(', ');
      } else if (!node) {
        label = 'първо изберете обект';
      }
      btn.appendChild(h('span', { class: 'grow' }, label, sub ? h('small', null, sub) : null));
    }
    btn.addEventListener('click', async () => {
      const node = getNode();
      if (!node) { toast('Първо изберете откъде взима', 'error'); return; }
      const k = await UI.pickSource(node, getExclude(), getKey(), opts);
      if (k === null) return;
      setKey(k);
      paint();
    });
    btn.paint = paint;
    paint();
    return btn;
  }

  // ------------------------------------------------------------ обект
  /**
   * editNode(id) — редакция; editNode(null, {type, lat, lng, parentId, srcKey}) — нов обект
   */
  function editNode(id, init) {
    init = init || {};
    const existing = id ? Store.get(id) : null;
    const node = existing ? JSON.parse(JSON.stringify(existing)) : {
      id: uid('n'), kind: 'node', type: init.type || 'box', lat: init.lat, lng: init.lng, name: '', f: {}, photos: (init.photos || []).slice(), splitters: [],
    };
    if (!existing) {
      node.name = Model.nextName(node.type);
      if (node.type === 'olt') node.ports = [];
    }
    node.f = node.f || {};
    let llBad = false; // написаните координати не се разчитат
    node.photos = node.photos || [];
    node.splitters = (node.splitters || []).map(s => Object.assign({}, s));

    // връзка (входящ кабел)
    const feed0 = existing ? Model.feedCable(existing) : null;
    const feed = {
      parentId: feed0 ? feed0.from : (init.parentId || ''),
      cableId: feed0 ? feed0.id : null,
      name: feed0 ? feed0.name || '' : '',
      fibers: feed0 ? feed0.fibers || 1 : (node.type === 'client' ? 1 : 12),
      main: feed0 ? Model.mainFiber(feed0) : 1,
      len: feed0 ? feed0.len || '' : '',
      srcKey: feed0 ? Model.srcKey(Model.srcOf(feed0, Model.mainFiber(feed0))) : (init.srcKey || ''),
    };
    feed.main0 = feed.main;
    feed.srcKey0 = feed.srcKey;
    if (!existing && init.parentId && !init.srcKey) {
      // предложи първия свободен порт
      const p = Store.get(init.parentId);
      if (p) {
        const st = p.type === 'olt' ? Model.oltPortStats(p) : Model.portStats(p);
        if (st.firstFree) feed.srcKey = Model.srcKey(st.firstFree);
      }
    }
    // входове на сплитерите: 'auto' = основното влакно на входящия кабел
    node.splitters.forEach(sp => {
      sp._in = sp.in ? Model.srcKey(sp.in) : '';
      if (feed0 && sp.in && sp.in.t === 'f' && sp.in.c === feed0.id && Number(sp.in.f) === Number(feed.main)) sp._in = 'auto';
    });

    let dirty = false;
    const markDirty = () => { dirty = true; };
    let page;
    const removedSp = new Set(); // сплитери, за чието изтриване вече е питано

    function parentNode() { return feed.parentId ? Store.get(feed.parentId) : null; }

    function render() {
      const t = Model.typeDef(node);
      const cfg = Store.config();
      const wrap = h('div', { oninput: markDirty, onchange: markDirty });

      // --- основни данни
      const typeSel = h('select', null, TYPE_ORDER.filter(k => !cfg.hidden.includes(k) || k === node.type)
        .map(k => h('option', { value: k, selected: k === node.type }, TYPES[k].label)));
      typeSel.addEventListener('change', () => {
        collect();
        const oldPrefix = Model.typeDef(node).prefix;
        const wasAuto = !node.name || (oldPrefix && node.name.startsWith(oldPrefix));
        node.type = typeSel.value;
        if (!existing && wasAuto) node.name = Model.nextName(node.type);
        if (node.type === 'olt' && !node.ports) node.ports = [];
        if (!existing && node.type === 'client' && !feed.cableId) feed.fibers = 1;
        page.setTitle((existing ? 'Редакция: ' : 'Нов обект: ') + TYPES[node.type].label);
        page.render();
      });
      const nameInp = textInput(node.name, { placeholder: node.type === 'client' ? 'Име на клиента' : 'напр. ' + (t.prefix || '') + '1' });
      const main = h('div', { class: 'card' },
        h('div', { class: 'card-title' }, 'Основни данни'),
        h('div', { class: 'row' }, field('Вид', typeSel), field(node.type === 'client' ? 'Име на клиента' : 'Име / номер', nameInp)));
      inputOf(nameInp).dataset.k = '__name';
      if (Model.isNet(node) || node.type === 'client') main.appendChild(field('Състояние', statusSelect(node)));

      // GPS координати: мястото на обекта; могат да се напишат или вземат от телефона
      const llText = typeof node.lat === 'number' ? fmtLatLng(node.lat, node.lng) : '';
      const llInp = h('input', { type: 'text', value: llText, placeholder: 'напр. 42.346612, 27.180791', 'data-ll': llText, autocomplete: 'off' });
      const llBtn = h('button', { type: 'button', class: 'icon-btn scan-btn', title: 'Вземи от GPS на телефона', html: ICONS.gps, onclick: async () => {
        toast('Търся GPS позиция…');
        const p = await phonePos();
        if (!p) { toast('GPS позицията не е намерена', 'error'); return; }
        llInp.value = fmtLatLng(p.lat, p.lng);
        markDirty();
        toast(p.acc ? `Взето от GPS (±${Math.round(p.acc)} м)` : 'Взето от GPS');
      } });
      main.appendChild(field('GPS координати', h('div', { class: 'row', style: { alignItems: 'center', gap: '6px' } }, h('div', { class: 'grow' }, llInp), llBtn),
        'Ширина, дължина. Може да поставите координати от Google Maps или да ги вземете от GPS с бутона. Обектът се мести там.'));

      const fieldsList = cfg.fields[node.type] || [];
      for (const k of fieldsList) {
        if (k === 'Сигнал (dBm)' && node.type === 'client') continue; // вече е „Измерено ниво“
        let inp;
        if (isLongField(k)) inp = h('textarea', { rows: 3 }, node.f[k] || '');
        else inp = textInput(node.f[k] || '', {
          suggest: /адрес|телефон|сериен|№|номер|ip/i.test(k) ? null : suggestions(node.type, k),
          inputmode: /телефон|dbm|№|vlan|дължина/i.test(k) ? (/телефон/i.test(k) ? 'tel' : 'decimal') : null,
        });
        inputOf(inp).dataset.k = k;
        if (/сериен|serial|mac/i.test(k)) {
          const target = inputOf(inp);
          const scanBtn = h('button', { type: 'button', class: 'icon-btn scan-btn', title: 'Сканирай', html: ICONS.qr, onclick: async () => {
            const v = await Scanner.scan('Сканирайте баркода на ONT');
            if (v) { target.value = v.trim(); markDirty(); }
          } });
          main.appendChild(field(k, h('div', { class: 'row', style: { alignItems: 'center', gap: '6px' } }, h('div', { class: 'grow' }, inp), scanBtn)));
        } else if (/адрес/i.test(k) && !isLongField(k)) {
          // няма адрес — слагаме координатите на обекта
          const target = inputOf(inp);
          const putBtn = h('button', { type: 'button', class: 'icon-btn scan-btn', title: 'Сложи координатите', html: ICONS.gps, onclick: () => {
            const p = parseLatLng(llInp.value);
            if (!p) { toast('Първо попълнете GPS координатите', 'error'); return; }
            target.value = fmtLatLng(p[0], p[1]);
            markDirty();
          } });
          main.appendChild(field(k, h('div', { class: 'row', style: { alignItems: 'center', gap: '6px' } }, h('div', { class: 'grow' }, inp), putBtn),
            'Няма адрес? Бутонът вдясно слага координатите.'));
        } else main.appendChild(field(k, inp));
      }
      // полета със стойност, които вече не са в списъка
      for (const k of Object.keys(node.f)) {
        if (fieldsList.includes(k) || !node.f[k]) continue;
        if (k === 'Сигнал (dBm)' && node.type === 'client') continue;
        const inp = textInput(node.f[k]);
        inputOf(inp).dataset.k = k;
        main.appendChild(field(k + ' (старо поле)', inp));
      }
      if (node.type === 'client') main.appendChild(Optics.rxField(node));
      wrap.appendChild(main);

      // --- OLT
      if (node.type === 'olt') wrap.appendChild(oltCard());

      // --- откъде взима
      if (t.net && node.type !== 'olt') wrap.appendChild(feedCard());

      // --- сплитери
      if (t.splitters) wrap.appendChild(splittersCard());

      // --- снимки
      wrap.appendChild(photosCard());

      if (existing) {
        wrap.appendChild(h('div', { class: 'card' },
          h('button', { class: 'btn danger block', html: ICONS.del + ' Изтрий обекта', onclick: async () => { if (await deleteNode(node.id)) page.close(true); } })));
      }
      return wrap;
    }

    function oltCard() {
      const ports = h('textarea', { rows: 5, placeholder: 'по един порт на ред, напр. 0/1/1' }, (node.ports || []).join('\n'));
      ports.dataset.ports = '1';
      const prefix = h('input', { type: 'text', value: '0/1/', placeholder: 'префикс' });
      const from = h('input', { type: 'number', value: '1', inputmode: 'numeric' });
      const to = h('input', { type: 'number', value: '16', inputmode: 'numeric' });
      const tx = h('input', { type: 'text', value: node.tx || '', inputmode: 'decimal', placeholder: 'напр. 3' });
      tx.dataset.tx = '1';
      return h('div', { class: 'card' },
        h('div', { class: 'card-title' }, 'PON портове'),
        h('div', { class: 'hint', style: { marginBottom: '8px' } }, 'Генерирайте бързо или пишете ръчно — по един порт на ред.'),
        h('div', { class: 'row' }, field('Префикс', prefix), field('От', from), field('До', to)),
        h('button', {
          class: 'btn block', type: 'button', onclick: () => {
            const a = parseInt(from.value, 10) || 1, b = parseInt(to.value, 10) || a;
            const list = [];
            for (let i = a; i <= Math.min(b, a + 255); i++) list.push(prefix.value + i);
            const cur = ports.value.trim() ? ports.value.trim().split('\n') : [];
            ports.value = Array.from(new Set(cur.concat(list))).join('\n');
            markDirty();
          }
        }, 'Генерирай портове'),
        h('div', { style: { height: '10px' } }),
        field('Портове', ports),
        field('Изходна мощност на PON порта (dBm)', tx, 'По желание — за изчисляване на очакваното ниво при клиента.'));
    }

    function feedCard() {
      const card = h('div', { class: 'card', id: 'feed-card' });
      card.appendChild(h('div', { class: 'card-title' }, 'Откъде взима сигнал'));
      const p = parentNode();
      const parentBtn = h('button', { type: 'button', class: 'picker' + (p ? '' : ' empty') },
        p ? h('span', { class: 'choose-icon', html: markerSvg(p.type) }) : null,
        h('span', { class: 'grow' }, p ? Model.nodeLabel(p) : 'Изберете кутия, муфа, OLT…', p ? h('small', null, Model.typeDef(p).label) : null));
      parentBtn.addEventListener('click', async () => {
        const excluded = new Set([node.id, ...Model.downstreamNodes(node.id).map(x => x.id)]);
        const cands = Store.nodes().filter(x => Model.isNet(x) && x.type !== 'client' && !excluded.has(x.id));
        const near = { lat: node.lat, lng: node.lng };
        const picked = await UI.pickNodeFromList('Откъде взима?', cands, near, feed.parentId);
        if (picked) setParent(picked);
      });
      const mapBtn = h('button', {
        type: 'button', class: 'btn', html: ICONS.gps + ' От картата', onclick: async () => {
          collect();
          const excluded = new Set([node.id, ...Model.downstreamNodes(node.id).map(x => x.id)]);
          const picked = await MapView.pickMode('Докоснете обекта, от който взима', (x) => {
            if (excluded.has(x.id)) return 'Не може да взима от себе си или от обект след него';
            if (!Model.isNet(x) || x.type === 'client') return 'Изберете кутия, муфа, шкаф, ODF или OLT';
            return true;
          });
          if (picked) setParent(picked);
        }
      });
      card.appendChild(field('Взима от', h('div', { class: 'row', style: { alignItems: 'stretch' } }, parentBtn, h('div', { style: { flex: '0 0 auto' } }, mapBtn))));
      if (p) {
        const excl = { cable: feed.cableId, fiber: feed.main };
        const srcBtn = sourceButton(parentNode, () => excl, () => feed.srcKey, (k) => { feed.srcKey = k; markDirty(); });
        card.appendChild(field(`Свързан в ${Model.nodeLabel(p)} към`, srcBtn,
          p.type === 'olt' ? 'PON порт на OLT' : 'Изход на сплитер или заварка към влакно на входящия кабел'));

        // кабел
        const fibersSel = h('select', null, FIBER_COUNTS.map(n => h('option', { value: n, selected: Number(feed.fibers) === n }, n + (n === 1 ? ' влакно' : ' влакна'))));
        if (!FIBER_COUNTS.includes(Number(feed.fibers))) fibersSel.appendChild(h('option', { value: feed.fibers, selected: true }, feed.fibers + ' влакна'));
        const mainSel = h('select');
        const fillMain = () => {
          mainSel.innerHTML = '';
          const n = Number(fibersSel.value) || 1;
          for (let i = 1; i <= n; i++) mainSel.appendChild(h('option', { value: i, selected: Number(feed.main) === i }, Model.fiberText(i, n).replace('влакно ', '')));
        };
        fillMain();
        fibersSel.addEventListener('change', () => { feed.fibers = Number(fibersSel.value); if (feed.main > feed.fibers) feed.main = 1; fillMain(); });
        mainSel.addEventListener('change', () => { feed.main = Number(mainSel.value); });
        const cname = textInput(feed.name, { placeholder: 'напр. ADSS 12, дроп кабел', suggest: suggestions('cable', '__name') });
        inputOf(cname).addEventListener('input', (e) => { feed.name = e.target.value; });
        const clen = h('input', { type: 'text', inputmode: 'decimal', value: feed.len, placeholder: 'по картата' });
        clen.addEventListener('input', () => { feed.len = clen.value; });
        const det = h('details', { open: !!(feed.cableId && (feed.name || Number(feed.fibers) > 1)) || null },
          h('summary', { style: { fontWeight: 600, padding: '6px 0', cursor: 'pointer' } }, 'Кабел и влакно (по желание)'),
          h('div', { style: { paddingTop: '8px' } },
            field('Име / тип на кабела', cname),
            h('div', { class: 'row' }, field('Брой влакна', fibersSel), field('Използвано влакно', mainSel)),
            field('Дължина на кабела (м)', clen, 'Ако е празно — изчислява се по картата.'),
            feed.cableId ? h('button', { type: 'button', class: 'btn block', onclick: () => { save(true).then(ok => { if (ok) fiberTable(feed.cableId); }); } }, 'Всички влакна на кабела…') : null));
        card.appendChild(det);
        card.appendChild(h('button', {
          type: 'button', class: 'btn ghost', onclick: () => { feed.parentId = ''; feed.srcKey = ''; markDirty(); collect(); page.render(); }
        }, 'Премахни връзката'));
      } else {
        card.appendChild(h('div', { class: 'hint' }, 'Изберете от списъка (подреден по разстояние) или докоснете обекта на картата.'));
      }
      return card;
    }

    function setParent(pid) {
      collect();
      if (pid !== feed.parentId) {
        feed.parentId = pid;
        const p = Store.get(pid);
        const st = p ? (p.type === 'olt' ? Model.oltPortStats(p) : Model.portStats(p)) : null;
        feed.srcKey = st && st.firstFree ? Model.srcKey(st.firstFree) : '';
        markDirty();
      }
      page.render();
    }

    function splittersCard() {
      const card = h('div', { class: 'card' }, h('div', { class: 'card-title' }, h('span', { class: 'grow' }, 'Сплитери'),
        h('button', {
          type: 'button', class: 'btn small primary', html: ICONS.plus + ' Сплитер', onclick: () => {
            collect();
            const n = node.splitters.length + 1;
            node.splitters.push({ id: uid('s'), name: (I18N.isEn() ? 'S' : 'С') + n, ratio: '8', _in: node.splitters.length ? '' : 'auto' });
            markDirty();
            page.render();
          }
        })));
      if (!node.splitters.length) card.appendChild(h('div', { class: 'hint' }, 'Няма сплитери. Добавете, ако в обекта има сплитер.'));
      node.splitters.forEach((sp, i) => {
        const nameInp = h('input', { type: 'text', value: sp.name || '' });
        nameInp.addEventListener('input', () => { sp.name = nameInp.value; });
        const ratioSel = h('select', null, SPLIT_RATIOS.map(r => h('option', { value: r.v, selected: String(sp.ratio) === r.v }, r.label)));
        ratioSel.addEventListener('change', () => {
          sp.ratio = ratioSel.value;
        });
        const feedCab = feed.cableId ? Store.get(feed.cableId) : null;
        const fakeNode = Object.assign({}, existing || node, { splitters: node.splitters.map(s => Object.assign({}, s)) });
        const inBtn = sourceButton(() => fakeNode, () => ({ splitter: sp.id }), () => sp._in, (k) => { sp._in = k; markDirty(); }, {
          title: `Вход на ${sp.name || 'сплитера'}`,
          extra: feed.parentId ? [{ key: 'auto', label: 'Входящия кабел — използваното влакно', sub: feedCab ? Model.fiberText(feed.main, feed.fibers) : 'влакното от „Откъде взима“' }] : [],
          extraLabel: (k) => k === 'auto' ? `Входящия кабел — ${Model.fiberText(feed.main, feed.fibers)}` : null,
          filter: (g) => !/^PON/.test(g.label),
          emptyText: 'Първо изберете „Откъде взима“ и запазете.',
        });
        card.appendChild(h('div', { class: 'sp-edit' },
          h('div', { class: 'row' }, field('Име', nameInp), field('Тип', ratioSel),
            h('div', { style: { flex: '0 0 auto' } }, h('button', {
              type: 'button', class: 'icon-btn', html: ICONS.del, 'aria-label': 'Изтрий сплитера', onclick: async () => {
                const used = existing ? Array.from({ length: Model.splitterPorts(sp) }, (_, k) => Model.consumers(existing, { t: 'sp', s: sp.id, p: k + 1 }).length).reduce((a, b) => a + b, 0) : 0;
                if (used && !(await confirmDialog(`Към този сплитер има свързани ${used} обекта. Да се изтрие ли?`, 'Изтрий', true))) return;
                removedSp.add(sp.id);
                collect();
                node.splitters.splice(i, 1);
                markDirty();
                page.render();
              }
            }))),
          field('Вход', inBtn)));
      });
      return card;
    }

    function photosCard() {
      const card = h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Снимки'));
      const strip = h('div', { class: 'photos' });
      node.photos.forEach((pid, i) => strip.appendChild(Photos.thumb(pid, () => UI.viewPhotos(node.photos, i), async () => {
        if (await confirmDialog('Да се премахне ли снимката?', 'Премахни', true)) { collect(); node.photos.splice(i, 1); markDirty(); page.render(); }
      })));
      if (node.photos.length) card.appendChild(strip);
      const cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', style: { display: 'none' } });
      const gal = h('input', { type: 'file', accept: 'image/*', multiple: true, style: { display: 'none' } });
      const onFiles = async (inp) => {
        const files = Array.from(inp.files || []);
        inp.value = '';
        if (!files.length) return;
        collect();
        toast('Обработка на снимката…');
        for (const f of files) {
          try { node.photos.push(await Photos.add(f)); } catch (e) { toast(e.message, 'error'); }
        }
        markDirty();
        page.render();
      };
      cam.addEventListener('change', () => onFiles(cam));
      gal.addEventListener('change', () => onFiles(gal));
      card.appendChild(h('div', { class: 'btns', style: { marginTop: node.photos.length ? '10px' : '0' } },
        h('button', { type: 'button', class: 'btn', html: ICONS.camera + ' Снимай', onclick: () => cam.click() }),
        h('button', { type: 'button', class: 'btn', html: ICONS.image + ' От галерията', onclick: () => gal.click() }),
        cam, gal));
      return card;
    }

    /** Прочита стойностите от полетата обратно в node */
    function collect() {
      if (!page) return;
      const root = page.body;
      $$('[data-k]', root).forEach(inp => {
        const k = inp.dataset.k;
        if (k === '__name') node.name = inp.value.trim();
        else {
          const v = inp.value;
          if (v.trim()) node.f[k] = v.trim(); else delete node.f[k];
        }
      });
      const ll = $('[data-ll]', root);
      llBad = false;
      if (ll && ll.value.trim() !== ll.dataset.ll) {
        const p = parseLatLng(ll.value);
        if (p) { node.lat = p[0]; node.lng = p[1]; ll.dataset.ll = ll.value.trim(); }
        else llBad = true;
      }
      const ports = $('[data-ports]', root);
      if (ports) node.ports = ports.value.split('\n').map(s => s.trim()).filter(Boolean);
      const tx = $('[data-tx]', root);
      if (tx) node.tx = tx.value.trim();
      if (node.type === 'client') Optics.applyRx(root, node, existing);
      applyStatus(root, node);
    }

    async function save(stay) {
      collect();
      if (node.type === 'client' && !node.name) {
        toast('Въведете име на клиента', 'error');
        return false;
      }
      if (llBad) { toast('Координатите не се разчитат. Пишете ги така: 42.346612, 27.180791', 'error'); return false; }
      if (typeof node.lat !== 'number') { toast('Липсва местоположение', 'error'); return false; }
      const t = Model.typeDef(node);
      const clean = JSON.parse(JSON.stringify(node));
      clean.splitters = (node.splitters || []).map(s => ({ id: s.id, name: s.name, ratio: s.ratio, in: s._in && s._in !== 'auto' ? Model.parseSrcKey(s._in) : null, _auto: s._in === 'auto' }));
      if (!t.splitters) clean.splitters = [];
      if (node.type !== 'olt') { delete clean.ports; delete clean.tx; }

      // връзки към изтрит сплитер, към изход над новия брой (1:8 → 1:4) или към махнат PON порт
      if (existing) {
        const stale = (src) => {
          if (!src) return false;
          if (src.t === 'sp') {
            const sp = clean.splitters.find(s => s.id === src.s);
            return !sp || Number(src.p) > Model.splitterPorts(sp);
          }
          if (src.t === 'olt') return node.type !== 'olt' || !(clean.ports || []).map(String).includes(String(src.p));
          return false;
        };
        const fix = [];
        let count = 0, onlyRemoved = true;
        for (const c of Model.outgoing(existing.id)) {
          const bad = Object.keys(c.map || {}).filter(f => stale(c.map[f]));
          if (!bad.length) continue;
          fix.push({ id: c.id, bad });
          count += bad.length;
          bad.forEach(f => { if (!(c.map[f].t === 'sp' && removedSp.has(c.map[f].s))) onlyRemoved = false; });
        }
        const badIn = clean.splitters.filter(s => stale(s.in));
        count += badIn.length;
        if (badIn.some(s => !removedSp.has(s.in.s))) onlyRemoved = false;
        if (count && !onlyRemoved &&
          !(await confirmDialog(`${count === 1 ? '1 връзка сочи' : count + ' връзки сочат'} към изход, който вече го няма (махнат сплитер, по-малък сплитер или махнат PON порт). Тези връзки ще се изчистят. Продължи?`, 'Продължи', true))) return false;
        fix.forEach(({ id, bad }) => {
          const c2 = JSON.parse(JSON.stringify(Store.get(id)));
          bad.forEach(f => delete c2.map[f]);
          Store.save(c2);
        });
        badIn.forEach(s => { s.in = null; });
      }

      // входящ кабел
      let cable = feed.cableId ? Store.get(feed.cableId) : null;
      if (t.net && node.type !== 'olt' && feed.parentId) {
        if (!cable) cable = { id: uid('c'), kind: 'cable', from: feed.parentId, to: node.id, map: {}, path: [], f: {}, status: clean.status === 'planned' ? 'planned' : undefined };
        else cable = JSON.parse(JSON.stringify(cable));
        if (!cable.status) delete cable.status;
        if (clean.status !== 'planned' && cable.status === 'planned') delete cable.status; // изграденият обект не може да е на планиран кабел
        if (cable.from !== feed.parentId) { cable.from = feed.parentId; cable.map = {}; cable.path = []; }
        cable.fibers = Number(feed.fibers) || 1;
        cable.main = Number(feed.main) || 1;
        cable.name = (feed.name || '').trim();
        cable.len = String(feed.len || '').trim();
        cable.map = cable.map || {};
        // премахни влакна извън броя
        for (const f of Object.keys(cable.map)) if (Number(f) > cable.fibers) delete cable.map[f];
        const src = Model.parseSrcKey(feed.srcKey);
        const old = Number(feed.main0);
        if (old && old !== cable.main && cable.map[old] && Model.srcKey(cable.map[old]) === feed.srcKey0) {
          // смяна на използваното влакно: връзката се мести на новото, не остава на две места
          delete cable.map[old];
        }
        if (src) cable.map[cable.main] = src; else delete cable.map[cable.main];
        Store.save(cable);
        feed.cableId = cable.id;
        feed.main0 = cable.main;
        feed.srcKey0 = feed.srcKey;
      } else if (cable && (!feed.parentId || !t.net || node.type === 'olt')) {
        Store.remove(cable.id, { batch: 'cab-' + node.id + '-' + Date.now() });
        cable = null;
        feed.cableId = null;
      }
      clean.splitters.forEach(s => {
        if (s._auto) s.in = cable ? { t: 'f', c: cable.id, f: cable.main } : null;
        delete s._auto;
      });
      // ако видът вече не е мрежов — махни кабелите
      if (!t.net && existing) {
        const batch = uid('del');
        for (const c of [...Model.incoming(node.id), ...Model.outgoing(node.id)]) Store.remove(c.id, { batch });
      }
      Store.save(clean);
      dirty = false;
      node.splitters.forEach(s => {
        const cs = clean.splitters.find(x => x.id === s.id);
        if (cs && cs.in && cable && cs.in.t === 'f' && cs.in.c === cable.id && Number(cs.in.f) === Number(cable.main)) s._in = 'auto';
      });
      if (!stay) {
        page.close(true);
        Panels.openNode(clean.id);
        toast('Запазено ✓');
      }
      return true;
    }

    page = UI.openPage({
      title: existing ? 'Редакция: ' + Model.nodeLabel(existing) : 'Нов обект: ' + TYPES[node.type].label,
      body: render,
      foot: h('div', { class: 'page-foot' },
        h('button', { class: 'btn', onclick: () => page.close() }, 'Отказ'),
        h('button', { class: 'btn primary', html: ICONS.check + ' Запази', onclick: () => save(false) })),
      confirmClose: async () => !dirty || await confirmDialog('Има незапазени промени. Да се затвори ли без запазване?', 'Затвори', true),
    });
    if (init.focusFeed) setTimeout(() => { const el = $('#feed-card'); if (el) el.scrollIntoView({ behavior: 'smooth' }); }, 120);
    return page;
  }

  // ------------------------------------------------------------ кабел
  function editCable(id) {
    const c0 = Store.get(id);
    if (!c0) return;
    const c = JSON.parse(JSON.stringify(c0));
    c.f = c.f || {};
    let dirty = false;
    let page;
    function render() {
      const cfg = Store.config();
      const wrap = h('div', { oninput: () => { dirty = true; }, onchange: () => { dirty = true; } });
      const from = Store.get(c.from), to = Store.get(c.to);
      const name = textInput(c.name || '', { placeholder: 'напр. ADSS 24', suggest: suggestions('cable', '__name') });
      inputOf(name).dataset.k = '__name';
      const fibersSel = h('select', null, FIBER_COUNTS.map(n => h('option', { value: n, selected: Number(c.fibers) === n }, String(n))));
      if (!FIBER_COUNTS.includes(Number(c.fibers))) fibersSel.appendChild(h('option', { value: c.fibers, selected: true }, String(c.fibers)));
      fibersSel.dataset.fibers = '1';
      const len = h('input', { type: 'text', inputmode: 'decimal', value: c.len || '', placeholder: fmtLen(Model.cableGeoLength(c)) + ' по картата' });
      len.dataset.len = '1';
      const card = h('div', { class: 'card' },
        h('div', { class: 'card-title' }, 'Кабел'),
        h('div', { class: 'kv', style: { marginBottom: '12px' } },
          h('div', { class: 'k' }, 'От'), h('div', { class: 'v' }, Model.nodeLabel(from)),
          h('div', { class: 'k' }, 'До'), h('div', { class: 'v' }, Model.nodeLabel(to))),
        field('Име / тип', name),
        h('div', { class: 'row' }, field('Брой влакна', fibersSel), field('Дължина (м)', len)),
        field('Състояние', statusSelect(c)));
      for (const k of cfg.fields.cable) {
        const inp = isLongField(k) ? h('textarea', { rows: 3 }, c.f[k] || '') : textInput(c.f[k] || '', { suggest: suggestions('cable', k) });
        inputOf(inp).dataset.k = k;
        card.appendChild(field(k, inp));
      }
      wrap.appendChild(card);
      wrap.appendChild(h('div', { class: 'card' },
        h('div', { class: 'card-title' }, 'Трасе'),
        h('div', { class: 'hint', style: { marginBottom: '8px' } }, (c.path || []).length ? `Начертано с ${(c.path || []).length} междинни точки.` : 'Права линия между двата обекта.'),
        h('div', { class: 'btns' },
          h('button', { class: 'btn', html: ICONS.route + ' Начертай трасе', onclick: async () => { collect(); const p = await MapView.routeMode(c); if (p) { c.path = p; dirty = true; page.render(); } } }),
          (c.path || []).length ? h('button', { class: 'btn', onclick: () => { collect(); c.path = []; dirty = true; page.render(); } }, 'Права линия') : null)));
      wrap.appendChild(h('div', { class: 'card' },
        h('button', { class: 'btn block', html: ICONS.list + ' Влакна на кабела…', onclick: async () => { if (await saveC(true)) fiberTable(c.id); } }),
        h('div', { style: { height: '8px' } }),
        h('button', { class: 'btn danger block', html: ICONS.del + ' Изтрий кабела', onclick: async () => { if (await deleteCable(c.id)) page.close(true); } })));
      return wrap;
    }
    function collect() {
      $$('[data-k]', page.body).forEach(inp => {
        const k = inp.dataset.k;
        if (k === '__name') c.name = inp.value.trim();
        else if (inp.value.trim()) c.f[k] = inp.value.trim(); else delete c.f[k];
      });
      const fs = $('[data-fibers]', page.body);
      if (fs) c.fibers = Number(fs.value) || 1;
      const ln = $('[data-len]', page.body);
      if (ln) c.len = ln.value.trim();
      applyStatus(page.body, c);
    }
    async function saveC(stay) {
      collect();
      const removed = Object.keys(c.map || {}).filter(f => Number(f) > c.fibers);
      if (removed.length && !(await confirmDialog(`Влакна ${removed.join(', ')} са свързани, но са над новия брой. Връзките им ще се изтрият. Продължи?`, 'Продължи', true))) return false;
      removed.forEach(f => delete c.map[f]);
      if (Number(c.main) > c.fibers) c.main = 1;
      Store.save(c);
      dirty = false;
      if (!stay) { page.close(true); Panels.openCable(c.id); toast('Запазено ✓'); }
      return true;
    }
    page = UI.openPage({
      title: 'Кабел: ' + Model.cableTitle(c0),
      body: render,
      foot: h('div', { class: 'page-foot' },
        h('button', { class: 'btn', onclick: () => page.close() }, 'Отказ'),
        h('button', { class: 'btn primary', html: ICONS.check + ' Запази', onclick: () => saveC(false) })),
      confirmClose: async () => !dirty || await confirmDialog('Има незапазени промени. Да се затвори ли?', 'Затвори', true),
    });
  }

  // ------------------------------------------------------------ влакна на кабел
  function fiberTable(id) {
    const c0 = Store.get(id);
    if (!c0) return;
    const c = JSON.parse(JSON.stringify(c0));
    c.map = c.map || {};
    let dirty = false;
    let page;
    const from = Store.get(c.from), to = Store.get(c.to);
    function render() {
      const n = Math.max(1, Number(c.fibers) || 1);
      const wrap = h('div');
      wrap.appendChild(h('div', { class: 'card' },
        h('div', { class: 'hint' }, `За всяко влакно изберете към какво е свързано в „${Model.nodeLabel(from)}“ (изход на сплитер, PON порт или заварка към входящ кабел). Вдясно е какво захранва в „${Model.nodeLabel(to)}“. Със ★ е влакното, което използва „${Model.nodeLabel(to)}“ — докоснете номера, за да го смените.`),
        h('div', { style: { height: '10px' } }),
        h('div', { class: 'btns' },
          h('button', { class: 'btn small', onclick: bulk }, 'Свържи по ред…'),
          h('button', { class: 'btn small', onclick: async () => { if (await confirmDialog('Да се изчистят ли всички връзки на влакната?', 'Изчисти', true)) { c.map = {}; dirty = true; page.render(); } } }, 'Изчисти всички'))));
      const card = h('div', { class: 'card' });
      for (let f = 1; f <= n; f++) {
        const key = Model.srcKey(c.map[f]);
        const btn = sourceButton(() => from, () => ({ cable: c.id, fiber: f }), () => Model.srcKey(c.map[f]), (k) => {
          const s = Model.parseSrcKey(k);
          if (s) c.map[f] = s; else delete c.map[f];
          dirty = true;
        });
        void key;
        let toTxt = '';
        if (to) {
          if (to.type === 'client') toTxt = c.map[f] ? 'ONT на клиента' : '';
          else {
            const u = Model.consumers(to, { t: 'f', c: c.id, f });
            toTxt = u.map(Model.consumerText).join(', ');
          }
        }
        const isMain = f === Number(c.main || 1);
        card.appendChild(h('div', { class: 'frow' },
          h('div', {
            class: 'fnum' + (isMain ? ' main' : ''), title: 'Използвано влакно', html: Model.fiberDot(f, n) + f + (isMain ? ' ★' : ''),
            onclick: () => { if (!isMain) { c.main = f; dirty = true; page.render(); } }
          }),
          h('div', { style: { flex: 1, minWidth: 0 } }, btn),
          h('div', { class: 'fto' }, toTxt)));
      }
      wrap.appendChild(card);
      return wrap;
    }
    async function bulk() {
      const groups = Model.sourceOptions(from, { cable: c.id, fiber: -1 });
      if (!groups.length) { toast('В началния обект няма портове, сплитери или входящи кабели', 'error'); return; }
      const gi = await chooseDialog('Свържи влакната по ред към:', groups.map((g, i) => ({ label: g.label, sub: `${g.items.length} позиции`, value: String(i) })));
      if (gi === null) return;
      const g = groups[Number(gi)];
      const n = Math.max(1, Number(c.fibers) || 1);
      const startF = await chooseDialog('От кое влакно на този кабел да започне?', Array.from({ length: n }, (_, i) => ({ label: Model.fiberText(i + 1, n), value: String(i + 1) })));
      if (startF === null) return;
      const startI = await chooseDialog('От коя позиция в „' + g.label + '“?', g.items.map((it, i) => ({ label: it.label, value: String(i) })));
      if (startI === null) return;
      let k = Number(startI);
      for (let f = Number(startF); f <= n && k < g.items.length; f++, k++) {
        c.map[f] = Model.parseSrcKey(g.items[k].key);
      }
      dirty = true;
      page.render();
    }
    page = UI.openPage({
      title: 'Влакна: ' + Model.cableTitle(c0),
      body: render,
      foot: h('div', { class: 'page-foot' },
        h('button', { class: 'btn', onclick: () => page.close() }, 'Отказ'),
        h('button', {
          class: 'btn primary', html: ICONS.check + ' Запази', onclick: () => {
            // ★ е на несвързано влакно, а друго е свързано → ★ отива на него
            if (!c.map[Number(c.main || 1)]) {
              const auto = Model.mainFiber(Object.assign({}, c, { main: -1 }));
              if (auto > 0) c.main = auto;
            }
            const oldMain = Number(c0.main || 1), newMain = Number(c.main || 1);
            if (oldMain !== newMain && to && (to.splitters || []).some(s => s.in && s.in.t === 'f' && s.in.c === c.id && Number(s.in.f) === oldMain)) {
              // сплитерът в крайния обект взимаше от старото влакно — местим го на новото
              const t2 = JSON.parse(JSON.stringify(to));
              t2.splitters.forEach(s => { if (s.in && s.in.t === 'f' && s.in.c === c.id && Number(s.in.f) === oldMain) s.in.f = newMain; });
              Store.save(t2);
            }
            Store.save(c);
            dirty = false;
            page.close(true);
            toast('Запазено ✓');
          }
        })),
      confirmClose: async () => !dirty || await confirmDialog('Има незапазени промени. Да се затвори ли?', 'Затвори', true),
    });
  }

  // ------------------------------------------------------------ бързи действия
  async function drawRoute(id) {
    const c0 = Store.get(id);
    if (!c0) return;
    const p = await MapView.routeMode(c0);
    if (!p) return;
    const c = JSON.parse(JSON.stringify(Store.get(id)));
    c.path = p;
    Store.save(c);
    Panels.openCable(id);
    toast(`Трасето е запазено · ${fmtLen(Model.cableGeoLength(c))}`);
  }

  async function moveNode(id) {
    const n0 = Store.get(id);
    if (!n0) return;
    const at = await MapView.placeMode({ at: { lat: n0.lat, lng: n0.lng }, title: 'Преместете картата до новото място' });
    if (!at) { Panels.openNode(id); return; }
    const n = JSON.parse(JSON.stringify(Store.get(id)));
    n.lat = at.lat; n.lng = at.lng;
    Store.save(n);
    Panels.openNode(id);
    toast('Преместено ✓');
  }

  async function deleteNode(id) {
    const n = Store.get(id);
    if (!n) return false;
    const cabs = [...Model.incoming(id), ...Model.outgoing(id)];
    const down = Model.downstreamClients(id).length;
    let msg = `Да се изтрие ли „${Model.nodeLabel(n)}“?`;
    if (cabs.length) msg += `\n\nЩе се изтрият и ${cabs.length} кабела към/от него.`;
    if (down) msg += `\n${down} клиента след него ще останат без връзка.`;
    if (!(await confirmDialog(msg, 'Изтрий', true))) return false;
    const batch = uid('del');
    cabs.forEach(c => Store.remove(c.id, { batch }));
    Store.remove(id, { batch });
    UI.closeSheet();
    Trash.undoToast(`„${Model.nodeLabel(n)}“ е изтрит`, batch);
    return true;
  }

  async function deleteCable(id) {
    const c = Store.get(id);
    if (!c) return false;
    const aff = Model.cableAffected(c).length;
    if (!(await confirmDialog(`Да се изтрие ли кабелът „${Model.cableTitle(c)}“?` + (aff ? `\n\n${aff} клиента ще останат без връзка.` : ''), 'Изтрий', true))) return false;
    const batch = uid('del');
    Store.remove(id, { batch });
    UI.closeSheet();
    Trash.undoToast('Кабелът е изтрит', batch);
    return true;
  }

  async function newCableFrom(id) {
    const n = Store.get(id);
    if (!n) return;
    const to = await MapView.pickMode(`Докоснете обекта, към който отива кабелът от ${Model.nodeLabel(n)}`, (x) => {
      if (x.id === n.id) return 'Изберете друг обект';
      if (!Model.isNet(x)) return 'Изберете кутия, муфа, клиент…';
      if (x.type === 'olt') return 'OLT не може да взима от друг обект';
      return true;
    });
    if (!to) { Panels.openNode(id); return; }
    const c = { id: uid('c'), kind: 'cable', from: n.id, to, fibers: 12, main: 1, map: {}, path: [], f: {}, name: '' };
    Store.save(c);
    Panels.openCable(c.id);
    editCable(c.id);
  }

  function quickPhoto(id) {
    const cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', style: { display: 'none' } });
    cam.addEventListener('change', async () => {
      const f = cam.files && cam.files[0];
      cam.remove();
      if (!f) return;
      try {
        const pid = await Photos.add(f);
        const n = JSON.parse(JSON.stringify(Store.get(id)));
        n.photos = (n.photos || []).concat(pid);
        Store.save(n);
        toast('Снимката е добавена ✓');
      } catch (e) { toast(e.message, 'error'); }
    });
    document.body.appendChild(cam);
    cam.click();
  }

  return { editNode, editCable, fiberTable, drawRoute, moveNode, deleteNode, deleteCable, newCableFrom, quickPhoto };
})();
