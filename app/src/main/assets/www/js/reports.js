'use strict';
/* Справки и списъци: клиенти по улица, по кутия, по PON порт, по район. Excel и печат. */

const Reports = (() => {

  const KINDS = {
    clients: 'Клиенти',
    boxes: 'Кутии, муфи, шкафове',
    cables: 'Кабели',
    all: 'Всички обекти',
  };

  const GROUPS = {
    clients: { street: 'по улица', box: 'по кутия', pon: 'по PON порт', none: 'без групиране' },
    boxes: { street: 'по улица', type: 'по вид', none: 'без групиране' },
    cables: { none: 'без групиране', type: 'по вид кабел' },
    all: { type: 'по вид', street: 'по улица', none: 'без групиране' },
  };

  const ONLY = {
    clients: { all: 'всички', unconnected: 'без връзка', incomplete: 'с непълен път', weak: 'със слаб сигнал (под −27 dBm)' },
    boxes: { all: 'всички', free: 'със свободни портове', full: 'пълни', nosp: 'без сплитер' },
    cables: { all: 'всички' },
    all: { all: 'всички', unconnected: 'без връзка' },
  };

  // ------------------------------------------------------------ помощни
  function addressOf(n) {
    const f = n.f || {};
    const key = Object.keys(f).find(k => /адрес/i.test(k) && f[k]);
    return key ? String(f[key]) : '';
  }

  /** „ул. Шипка 12, ет. 2“ → „ул. Шипка“ */
  function streetOf(addr) {
    if (!addr) return '(без адрес)';
    let s = String(addr).split(',')[0].trim();
    const m = s.match(/^(.*\D)\s+(?:№\s*)?\d+\s*[а-яa-z]?(?:[\s/-].*)?$/i);
    if (m) s = m[1];
    s = s.replace(/[\s,.-]+$/, '').replace(/\s+/g, ' ').trim();
    if (/\.$/.test(s) === false && /^(ул|бул|кв|ж\.к|пл)$/i.test(s)) s += '.';
    return s || '(без адрес)';
  }

  function feedInfo(n) {
    const feed = Model.isNet(n) ? Model.feedCable(n) : null;
    if (!feed) return { from: null, src: '' };
    const from = Store.get(feed.from);
    const src = Model.srcOf(feed, Model.mainFiber(feed));
    return { from, src: src ? Model.srcText(from, src) : '' };
  }

  function areaFilter(areaKey) {
    if (!areaKey) return () => true;
    if (areaKey === '__view') { const b = MapView.bounds(); return (n) => Areas.inBox(n, b); }
    const a = Store.get(areaKey);
    if (!a) return () => true;
    const b = Areas.areaBox(a);
    return (n) => Areas.inBox(n, b);
  }

  function signal(n, tr) {
    const olt = tr.olt;
    const tx = olt && olt.tx !== '' && olt.tx != null ? parseFloat(String(olt.tx).replace(',', '.')) : NaN;
    const measured = Object.entries(n.f || {}).find(([k, v]) => /сигнал|dbm/i.test(k) && v);
    if (measured) { const v = parseFloat(String(measured[1]).replace(',', '.')); if (!isNaN(v)) return v; }
    return !isNaN(tx) && tr.complete ? tx - tr.loss : NaN;
  }

  // ------------------------------------------------------------ построяване на справката
  function build(opt) {
    const inArea = areaFilter(opt.area);
    const q = norm(opt.q);
    const rows = [];
    let columns = [];

    if (opt.kind === 'clients') {
      columns = ['Клиент', 'Адрес', 'Телефон', 'Взима от', 'Порт', 'OLT / PON порт', 'Ниво (dBm)'];
      for (const n of Store.nodes()) {
        if (n.type !== 'client' || !inArea(n)) continue;
        const fi = feedInfo(n);
        const tr = Model.traceUp(n.id);
        const sig = signal(n, tr);
        if (opt.only === 'unconnected' && Model.isConnected(n)) continue;
        if (opt.only === 'incomplete' && (tr.complete || !Model.isConnected(n))) continue;
        if (opt.only === 'weak' && !(sig < -27)) continue;
        const phoneKey = Object.keys(n.f || {}).find(k => /телефон/i.test(k));
        const row = {
          node: n,
          cells: [n.name, addressOf(n), phoneKey ? n.f[phoneKey] : '', fi.from ? Model.nodeLabel(fi.from) : '', fi.src,
            tr.olt && tr.oltPort ? `${Model.nodeLabel(tr.olt)} ${tr.oltPort}` : '', isNaN(sig) ? '' : fmtNum(sig, 1)],
        };
        if (opt.group === 'street') row.group = streetOf(addressOf(n));
        else if (opt.group === 'box') row.group = fi.from ? Model.nodeLabel(fi.from) : '(без връзка)';
        else if (opt.group === 'pon') row.group = tr.olt && tr.oltPort ? `${Model.nodeLabel(tr.olt)} · PON ${tr.oltPort}` : '(неизвестен порт)';
        rows.push(row);
      }
    } else if (opt.kind === 'boxes') {
      columns = ['Име', 'Вид', 'Адрес', 'Сплитери', 'Свободни', 'Клиенти', 'Взима от'];
      for (const n of Store.nodes()) {
        if (!TYPES[n.type] || !TYPES[n.type].splitters || !inArea(n)) continue;
        const ps = Model.portStats(n);
        if (opt.only === 'free' && !(ps.free > 0)) continue;
        if (opt.only === 'full' && !(ps.total && ps.free === 0)) continue;
        if (opt.only === 'nosp' && (n.splitters || []).length) continue;
        const fi = feedInfo(n);
        const row = {
          node: n,
          cells: [n.name, Model.typeDef(n).label, addressOf(n), (n.splitters || []).map(Model.splitterTitle).join(', '),
            ps.total ? `${ps.free} от ${ps.total}` : '', String(Model.downstreamClients(n.id).length), fi.from ? Model.nodeLabel(fi.from) : ''],
        };
        if (opt.group === 'street') row.group = streetOf(addressOf(n));
        else if (opt.group === 'type') row.group = Model.typeDef(n).plural;
        rows.push(row);
      }
    } else if (opt.kind === 'cables') {
      columns = ['Кабел', 'От', 'До', 'Влакна', 'Свързани', 'Дължина'];
      for (const c of Store.cables()) {
        const a = Store.get(c.from), b = Store.get(c.to);
        if (!a || !b || !(inArea(a) || inArea(b))) continue;
        const row = {
          cable: c,
          cells: [c.name || '', Model.nodeLabel(a), Model.nodeLabel(b), String(c.fibers || 1), String(Object.keys(c.map || {}).length), fmtLen(Model.cableLength(c))],
        };
        if (opt.group === 'type') row.group = b.type === 'client' ? 'Дропове до клиенти' : (c.name || 'Без име');
        rows.push(row);
      }
    } else {
      columns = ['Име', 'Вид', 'Адрес', 'Взима от'];
      for (const n of Store.nodes()) {
        if (!inArea(n)) continue;
        if (opt.only === 'unconnected' && !(Model.isNet(n) && !Model.isConnected(n))) continue;
        const fi = feedInfo(n);
        const row = { node: n, cells: [n.name, Model.typeDef(n).label, addressOf(n), fi.from ? Model.nodeLabel(fi.from) : ''] };
        if (opt.group === 'type') row.group = Model.typeDef(n).plural;
        else if (opt.group === 'street') row.group = streetOf(addressOf(n));
        rows.push(row);
      }
    }

    const filtered = q ? rows.filter(r => r.cells.some(c => norm(c).includes(q)) || norm(r.group).includes(q)) : rows;
    filtered.sort((a, b) => cmpName(a.group || '', b.group || '') || cmpName(a.cells[0], b.cells[0]));
    const groups = [];
    for (const r of filtered) {
      const g = r.group || '';
      if (!groups.length || groups[groups.length - 1].name !== g) groups.push({ name: g, rows: [] });
      groups[groups.length - 1].rows.push(r);
    }
    return { columns, rows: filtered, groups };
  }

  function title(opt) {
    const parts = [KINDS[opt.kind]];
    if (opt.only && opt.only !== 'all') parts.push(ONLY[opt.kind][opt.only]);
    if (opt.area === '__view') parts.push('в изгледа на картата');
    else if (opt.area) { const a = Store.get(opt.area); if (a) parts.push(a.name); }
    if (opt.group && opt.group !== 'none') parts.push(GROUPS[opt.kind][opt.group]);
    if (opt.q) parts.push(`„${opt.q}“`);
    return parts.join(' · ');
  }

  // ------------------------------------------------------------ екран
  function open(init) {
    const opt = Object.assign({ kind: 'clients', group: 'street', only: 'all', area: '', q: '' }, init || {});
    let page;
    const sel = (options, value, onChange) => {
      const s = h('select', null, Object.entries(options).map(([k, v]) => h('option', { value: k, selected: k === value }, v)));
      s.addEventListener('change', () => onChange(s.value));
      return s;
    };
    function render() {
      const wrap = h('div');
      const areaOpts = { '': 'Навсякъде', '__view': 'Това, което се вижда на картата' };
      Store.areas().forEach(a => { areaOpts[a.id] = a.name; });
      if (!GROUPS[opt.kind][opt.group]) opt.group = Object.keys(GROUPS[opt.kind])[0];
      if (!ONLY[opt.kind][opt.only]) opt.only = 'all';
      const qInp = h('input', { type: 'search', value: opt.q, placeholder: 'напр. Шипка, К-15, 0888…' });
      qInp.addEventListener('input', debounce(() => { opt.q = qInp.value.trim(); paintResult(); }, 300));
      const controls = h('div', { class: 'card' },
        h('div', { class: 'row' },
          h('div', { class: 'field' }, h('label', null, 'Какво'), sel(KINDS, opt.kind, v => { opt.kind = v; page.render(); })),
          h('div', { class: 'field' }, h('label', null, 'Къде'), sel(areaOpts, opt.area, v => { opt.area = v; paintResult(); }))),
        h('div', { class: 'row' },
          h('div', { class: 'field' }, h('label', null, 'Групирай'), sel(GROUPS[opt.kind], opt.group, v => { opt.group = v; paintResult(); })),
          h('div', { class: 'field' }, h('label', null, 'Покажи'), sel(ONLY[opt.kind], opt.only, v => { opt.only = v; paintResult(); }))),
        h('div', { class: 'field', style: { marginBottom: 0 } }, h('label', null, 'Търси в справката'), qInp));
      wrap.appendChild(controls);
      const result = h('div', { id: 'report-result' });
      wrap.appendChild(result);
      setTimeout(paintResult, 0);
      return wrap;
    }
    function paintResult() {
      const el = page.body.querySelector('#report-result');
      if (!el) return;
      const rep = build(opt);
      el.innerHTML = '';
      el.appendChild(h('div', { class: 'card' },
        h('div', { class: 'card-title' }, h('span', { class: 'grow' }, `${rep.rows.length} реда`),
          h('button', { class: 'btn small', html: ICONS.download + ' Excel', onclick: () => exportCsv(opt, rep) }),
          h('button', { class: 'btn small', html: ICONS.print + ' Печат', onclick: () => printReport(opt, rep) })),
        rep.rows.length ? null : h('div', { class: 'hint' }, 'Няма нищо по тези условия.')));
      for (const g of rep.groups.slice(0, 300)) {
        const card = h('div', { class: 'card rep-group' });
        if (g.name) card.appendChild(h('div', { class: 'card-title' }, h('span', { class: 'grow' }, g.name), h('span', { class: 'hint' }, String(g.rows.length))));
        const ul = h('ul', { class: 'list' });
        g.rows.slice(0, 500).forEach(r => {
          const sub = r.cells.slice(1).filter(Boolean).join(' · ');
          ul.appendChild(h('li', {
            class: 'li', onclick: () => {
              UI.closeAllPages();
              if (r.node) Panels.openNode(r.node.id, { fly: true });
              else if (r.cable) Panels.openCable(r.cable.id);
            }
          },
            r.node ? h('span', { html: markerSvg(r.node.type) }) : h('span', { html: ICONS.cable, style: { color: '#1565C0' } }),
            h('div', { class: 'grow' }, h('div', { class: 't1' }, r.cells[0] || '(без име)'), h('div', { class: 't2' }, sub)),
            h('span', { class: 'arrow' }, '›')));
        });
        card.appendChild(ul);
        el.appendChild(card);
      }
    }
    page = UI.openPage({ title: 'Справки', body: render });
  }

  // ------------------------------------------------------------ Excel и печат
  function exportCsv(opt, rep) {
    const head = (rep.groups.some(g => g.name) ? ['Група'] : []).concat(rep.columns);
    const rows = [head];
    rep.rows.forEach(r => rows.push((rep.groups.some(g => g.name) ? [r.group || ''] : []).concat(r.cells)));
    Export.saveCsv('pon-karta-spravka', rows);
  }

  function reportHtml(opt, rep) {
    const t = title(opt);
    let html = `<h1>${esc(t)}</h1><div class="pr-meta">${esc(APP_NAME)} · ${esc(fmtDate(Date.now()))} · ${rep.rows.length} реда</div>`;
    for (const g of rep.groups) {
      if (g.name) html += `<h2>${esc(g.name)} <small>(${g.rows.length})</small></h2>`;
      html += '<table><thead><tr><th>№</th>' + rep.columns.map(c => `<th>${esc(c)}</th>`).join('') + '</tr></thead><tbody>';
      g.rows.forEach((r, i) => { html += `<tr><td>${i + 1}</td>` + r.cells.map(c => `<td>${esc(c)}</td>`).join('') + '</tr>'; });
      html += '</tbody></table>';
    }
    return html;
  }

  function printReport(opt, rep) {
    Printer.printHtml(reportHtml(opt, rep), title(opt));
  }

  return { open, build, streetOf, title };
})();

/* ---------------------------------------------------------------- печат / PDF */
const Printer = (() => {
  let restoreTimer = null;

  function cleanup() {
    clearTimeout(restoreTimer);
    document.body.classList.remove('printing', 'printing-map');
    document.documentElement.classList.remove('printing');
    const el = $('#print-area');
    if (el) el.remove();
    const hd = $('#print-map-head');
    if (hd) hd.remove();
    const ps = $('#print-page-style');
    if (ps) ps.remove();
    UI.popBack(cleanup);
  }

  function start(title) {
    UI.pushBack(cleanup);
    setTimeout(() => {
      const native = Native.print(title);
      if (!native) cleanup(); // в браузър печатът е синхронен
      else {
        // връщаме нормалния изглед, когато потребителят се върне от прозореца за печат
        const prev = window.onAppResume;
        window.onAppResume = () => {
          window.onAppResume = prev;
          restoreTimer = setTimeout(cleanup, 1200);
          if (prev) prev();
        };
      }
    }, 350);
  }

  /** Печат на справка (таблица) */
  function printHtml(html, title, cls) {
    cleanup();
    const area = h('div', { id: 'print-area', class: cls || null, html });
    area.prepend(h('button', { class: 'btn primary print-close', onclick: cleanup }, 'Готово, назад'));
    document.body.appendChild(area);
    document.body.classList.add('printing');
    document.documentElement.classList.add('printing');
    start(title);
  }

  /** Печат на текущия изглед на картата */
  function printMap(title) {
    cleanup();
    UI.closeSheet();
    const head = h('div', { id: 'print-map-head' },
      h('div', { class: 'pm-title' }, title || APP_NAME),
      h('div', { class: 'pm-meta' }, `${fmtDate(Date.now())}`),
      h('button', { class: 'btn primary print-close', onclick: cleanup }, 'Готово, назад'));
    document.body.appendChild(head);
    document.body.classList.add('printing-map');
    setTimeout(() => MapView.map().invalidateSize(), 50);
    start(title || APP_NAME);
  }

  return { printHtml, printMap, cleanup };
})();
