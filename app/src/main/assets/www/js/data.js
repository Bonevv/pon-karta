'use strict';
/* Excel: износ по листове с избор на колони и внос на клиенти от Excel/CSV */

const Excel = (() => {

  function stamp() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  const r1 = (x) => (x == null || isNaN(x)) ? '' : Math.round(x * 10) / 10;
  const r6 = (x) => Math.round(x * 1e6) / 1e6;

  // ------------------------------------------------------------ данни за всеки обект (смятат се веднъж)
  function netInfo(n) {
    const feed = Model.isNet(n) && n.type !== 'olt' ? Model.feedCable(n) : null;
    const from = feed ? Store.get(feed.from) : null;
    const f = feed ? Model.mainFiber(feed) : null;
    const src = feed ? Model.srcOf(feed, f) : null;
    const tr = Model.traceUp(n.id);
    const b = tr.budget;
    const ps = (n.splitters || []).length ? Model.portStats(n) : null;
    return { feed, from, f, src, tr, b, ps };
  }

  const common = [
    { k: 'lat', t: 'Ширина', w: 11, v: (n) => r6(n.lat) },
    { k: 'lng', t: 'Дължина', w: 11, v: (n) => r6(n.lng) },
    { k: 'gps', t: 'GPS координати', w: 22, v: (n) => typeof n.lat === 'number' ? fmtLatLng(n.lat, n.lng) : '' },
    { k: 'updated', t: 'Променен', w: 16, v: (n) => fmtDate(n.updatedAt) },
    { k: 'by', t: 'От', w: 12, v: (n) => n.updatedBy || '' },
  ];

  function nodeCols(type) {
    const fields = Store.config().fields[type] || [];
    return [
      { k: 'name', t: 'Име', w: 12, v: (n) => n.name || '' },
      { k: 'status', t: 'Състояние', w: 12, v: (n) => STATUS_LABELS[Model.statusOf(n)] },
      ...(type === 'other-net' ? [{ k: 'type', t: 'Вид', w: 14, v: (n) => Model.typeDef(n).label }] : []),
      ...fields.map(f => ({ k: 'f:' + f, t: f, w: Math.min(30, Math.max(12, f.length + 4)), v: (n) => (n.f || {})[f] || '' })),
      { k: 'from', t: 'Взима от', w: 12, v: (n, i) => i.from ? Model.nodeLabel(i.from) : '' },
      { k: 'src', t: 'Свързан към', w: 24, v: (n, i) => i.src ? Model.srcText(i.from, i.src) : '' },
      { k: 'fiber', t: 'Влакно', w: 18, v: (n, i) => i.feed && (Number(i.feed.fibers) || 1) > 1 ? Model.fiberText(i.f, i.feed.fibers).replace('влакно ', '') : '' },
      { k: 'splitters', t: 'Сплитери', w: 16, v: (n) => (n.splitters || []).map(s => Model.ratioDef(s).label).join(', ') },
      { k: 'ports', t: 'Портове', w: 9, v: (n, i) => i.ps ? i.ps.total : '' },
      { k: 'used', t: 'Заети', w: 8, v: (n, i) => i.ps ? i.ps.used : '' },
      { k: 'free', t: 'Свободни', w: 9, v: (n, i) => i.ps ? i.ps.free : '' },
      { k: 'clients', t: 'Клиенти след нея', w: 10, v: (n) => Model.downstreamClients(n.id).length },
      { k: 'olt', t: 'OLT', w: 9, v: (n, i) => i.tr.olt ? Model.nodeLabel(i.tr.olt) : '' },
      { k: 'pon', t: 'PON порт', w: 10, v: (n, i) => i.tr.oltPort || '' },
      { k: 'rxTyp', t: 'Очаквано на входа, dBm (типично)', w: 14, v: (n, i) => i.b && !isNaN(i.b.tx) ? r1(i.b.rxTyp) : '' },
      { k: 'rxMax', t: 'Очаквано на входа, dBm (най-лошо)', w: 14, v: (n, i) => i.b && !isNaN(i.b.tx) ? r1(i.b.rxMax) : '' },
      { k: 'complete', t: 'Пълен път до OLT', w: 9, v: (n, i) => i.tr.complete ? 'да' : 'не' },
      ...common,
    ];
  }

  function clientCols() {
    const fields = Store.config().fields.client || [];
    return [
      { k: 'name', t: 'Клиент', w: 18, v: (n) => n.name || '' },
      { k: 'status', t: 'Състояние', w: 12, v: (n) => ({ built: 'активен', planned: 'планиран', off: 'спрян' })[Model.statusOf(n)] },
      ...fields.map(f => ({ k: 'f:' + f, t: f, w: Math.min(30, Math.max(12, f.length + 4)), v: (n) => (n.f || {})[f] || '' })),
      { k: 'box', t: 'Кутия', w: 10, v: (n, i) => i.from ? Model.nodeLabel(i.from) : '' },
      { k: 'port', t: 'Изход', w: 20, v: (n, i) => i.src ? Model.srcText(i.from, i.src) : '' },
      { k: 'olt', t: 'OLT', w: 9, v: (n, i) => i.tr.olt ? Model.nodeLabel(i.tr.olt) : '' },
      { k: 'pon', t: 'PON порт', w: 10, v: (n, i) => i.tr.oltPort || '' },
      { k: 'rxTyp', t: 'Очаквано, dBm (типично)', w: 13, v: (n, i) => i.b && !isNaN(i.b.tx) ? r1(i.b.rxTyp) : '' },
      { k: 'rxMax', t: 'Очаквано, dBm (най-лошо)', w: 13, v: (n, i) => i.b && !isNaN(i.b.tx) ? r1(i.b.rxMax) : '' },
      { k: 'meas', t: 'Измерено, dBm', w: 11, v: (n, i) => i.m ? r1(i.m.v) : '' },
      { k: 'measAt', t: 'Измерено на', w: 12, v: (n, i) => i.m && i.m.at ? fmtDate(i.m.at).slice(0, 10) : '' },
      { k: 'verdict', t: 'Оценка', w: 30, v: (n, i) => i.vd ? (i.vd.cls === 'ok' ? 'в норма' : i.vd.text) : '', style: (n, i) => i.vd ? ({ bad: 3, warn: 4 }[i.vd.cls] || 0) : 0 },
      { k: 'complete', t: 'Пълен път до OLT', w: 9, v: (n, i) => i.tr.complete ? 'да' : 'не' },
      ...common,
    ];
  }

  function cableCols() {
    return [
      { k: 'from', t: 'От', w: 12, v: (c) => Model.nodeLabel(Store.get(c.from)) },
      { k: 'to', t: 'До', w: 14, v: (c) => Model.nodeLabel(Store.get(c.to)) },
      { k: 'name', t: 'Име / тип', w: 16, v: (c) => c.name || '' },
      { k: 'status', t: 'Състояние', w: 12, v: (c) => STATUS_LABELS[Model.statusOf(c)] },
      { k: 'fibers', t: 'Влакна', w: 8, v: (c) => Number(c.fibers) || 1 },
      { k: 'mapped', t: 'Свързани влакна', w: 10, v: (c) => Object.keys(c.map || {}).length },
      { k: 'len', t: 'Дължина, м', w: 10, v: (c) => Math.round(Model.cableLength(c)) },
      { k: 'repairs', t: 'Снадки', w: 8, v: (c) => (c.repairs || []).length || '' },
      ...(Store.config().fields.cable || []).map(f => ({ k: 'f:' + f, t: f, w: 16, v: (c) => (c.f || {})[f] || '' })),
    ];
  }

  function repairCols() {
    return [
      { k: 'cable', t: 'Кабел', w: 24, v: (r, c) => Model.cableTitle(c) },
      { k: 'kind', t: 'Какво', w: 22, v: (r) => (REPAIR_KINDS[r.kind] || REPAIR_KINDS.other).label },
      { k: 'date', t: 'Дата', w: 12, v: (r) => r.date ? fmtDate(r.date).slice(0, 10) : '' },
      { k: 'by', t: 'Кой', w: 12, v: (r) => r.by || '' },
      { k: 'fibers', t: 'Влакна', w: 12, v: (r) => !r.fibers || r.fibers === 'all' ? 'всички' : r.fibers.join(', ') },
      { k: 'loss', t: 'Затихване, dB', w: 10, v: (r) => r.loss != null && r.loss !== '' ? Optics.num(r.loss) : '' },
      { k: 'note', t: 'Бележка', w: 30, v: (r) => r.note || '' },
      { k: 'lat', t: 'Ширина', w: 11, v: (r) => r6(r.lat) },
      { k: 'lng', t: 'Дължина', w: 11, v: (r) => r6(r.lng) },
    ];
  }

  /** Всички листове, които могат да се изнесат */
  const SHEETS = [
    { key: 'boxes', name: 'Кутии', kind: 'node', types: ['box'], cols: () => nodeCols('box') },
    { key: 'clients', name: 'Клиенти', kind: 'client', cols: clientCols },
    { key: 'closures', name: 'Муфи', kind: 'node', types: ['closure'], cols: () => nodeCols('closure') },
    { key: 'boxClients', name: 'Кутии с клиентите', kind: 'grouped' },
    { key: 'net', name: 'Шкафове, ODF, OLT', kind: 'node', types: ['cabinet', 'odf', 'olt'], cols: () => nodeCols('other-net'), off: true },
    { key: 'cables', name: 'Кабели', kind: 'cable', cols: cableCols, off: true },
    { key: 'repairs', name: 'Снадки и ремонти', kind: 'repair', cols: repairCols, off: true },
  ];

  function prefs() {
    const p = Settings.get('xlsx') || {};
    return { sheets: p.sheets || {}, hidden: p.hidden || {} };
  }
  function savePrefs(p) { Settings.set('xlsx', p); }
  function sheetOn(p, s) { return p.sheets[s.key] != null ? p.sheets[s.key] : !s.off; }

  function scopeFn(where) {
    if (where === 'view') { const b = MapView.bounds(); return (n) => Areas.inBox(n, b); }
    if (where && where.startsWith('a:')) {
      const a = Store.get(where.slice(2));
      if (a) { const b = Areas.areaBox(a); return (n) => Areas.inBox(n, b); }
    }
    return () => true;
  }

  function buildSheets(where) {
    const p = prefs();
    const inScope = scopeFn(where);
    const out = [];
    const sortN = (a, b) => cmpName(a.name, b.name);
    for (const s of SHEETS) {
      if (!sheetOn(p, s)) continue;
      if (s.kind === 'grouped') { out.push(groupedSheet(inScope)); continue; }
      const cols = s.cols().filter(c => !(p.hidden[s.key] || []).includes(c.k));
      const rows = [];
      if (s.kind === 'node') {
        Store.nodes().filter(n => s.types.includes(n.type) && inScope(n)).sort(sortN).forEach(n => {
          const i = netInfo(n);
          rows.push({ cells: cols.map(c => c.v(n, i)) });
        });
      } else if (s.kind === 'client') {
        Store.nodes().filter(n => n.type === 'client' && inScope(n)).sort(sortN).forEach(n => {
          const i = netInfo(n);
          i.m = Optics.measured(n);
          i.vd = Optics.verdict(i.b, i.m);
          rows.push({ cells: cols.map(c => c.v(n, i)), cellStyles: cols.map(c => c.style ? c.style(n, i) : null) });
        });
      } else if (s.kind === 'cable') {
        Store.cables().filter(c => { const a = Store.get(c.from); return a && inScope(a); }).forEach(c => rows.push(cols.map(col => col.v(c))));
      } else if (s.kind === 'repair') {
        Store.cables().forEach(c => (c.repairs || []).forEach(r => { if (inScope(r)) rows.push(cols.map(col => col.v(r, c))); }));
      }
      out.push({ name: s.name, cols: cols.map(c => ({ title: c.t, width: c.w })), rows });
    }
    return out;
  }

  /** Кутия (удебелен ред), под нея клиентите ѝ по изходи */
  function groupedSheet(inScope) {
    const cfg = Store.config();
    const extra = ['Адрес', 'Телефон', 'ONT сериен №'].filter(f => (cfg.fields.client || []).includes(f));
    const cols = [{ title: 'Кутия / клиент', width: 22 }, { title: 'Изход', width: 20 }, ...extra.map(f => ({ title: f, width: 22 })),
      { title: 'Измерено, dBm', width: 11 }, { title: 'Оценка', width: 26 }, { title: 'Заети / свободни', width: 14 }];
    const rows = [];
    const boxes = Store.nodes().filter(n => (n.type === 'box' || ((n.splitters || []).length && n.type !== 'olt')) && inScope(n))
      .sort((a, b) => cmpName(a.name, b.name));
    for (const box of boxes) {
      const ps = Model.portStats(box);
      const sp = (box.splitters || []).map(s => Model.ratioDef(s).label).join(' + ');
      const addr = (box.f || {})['Адрес'] || '';
      const cells = [`${Model.nodeLabel(box)}${sp ? ' · ' + sp : ''}`, Model.typeDef(box).label, ...extra.map((f, i) => i === 0 ? addr : ''), '', '', `${ps.used} / ${ps.free}`];
      rows.push({ cells, bold: true });
      const clients = Model.outgoing(box.id).map(c => ({ c, to: Store.get(c.to) })).filter(x => x.to && x.to.type === 'client');
      clients.sort((a, b) => {
        const sa = Model.srcOf(a.c, Model.mainFiber(a.c)), sb = Model.srcOf(b.c, Model.mainFiber(b.c));
        return Model.srcKey(sa).localeCompare(Model.srcKey(sb), undefined, { numeric: true }) || cmpName(a.to.name, b.to.name);
      });
      for (const { c, to } of clients) {
        const src = Model.srcOf(c, Model.mainFiber(c));
        const m = Optics.measured(to);
        const vd = m ? Optics.verdict(Model.traceUp(to.id).budget, m) : null;
        rows.push({
          level: 1,
          cells: ['    ' + Model.nodeLabel(to), src ? Model.srcText(box, src) : '', ...extra.map(f => (to.f || {})[f] || ''),
            m ? r1(m.v) : '', vd ? (vd.cls === 'ok' ? 'в норма' : vd.text.split('.')[0]) : '', ''],
          cellStyles: vd ? Array(3 + extra.length).fill(null).concat([{ bad: 3, warn: 4 }[vd.cls] || 0]) : null,
        });
      }
    }
    return { name: 'Кутии с клиентите', cols, rows };
  }

  async function save(where) {
    const sheets = buildSheets(where);
    if (!sheets.length) { toast('Изберете поне един лист', 'error'); return; }
    if (I18N.isEn()) {
      const T = (v) => typeof v === 'string' ? I18N.t(v) : v;
      sheets.forEach(s => {
        s.name = I18N.t(s.name);
        s.cols.forEach(c => { c.title = I18N.t(c.title); });
        s.rows.forEach((r, i) => { if (Array.isArray(r)) s.rows[i] = r.map(T); else r.cells = r.cells.map(T); });
      });
    }
    toast('Подготовка на файла…');
    await new Promise(r => setTimeout(r, 30));
    const bytes = await XLSX.buildSmall(sheets);
    const ok = await Native.saveBytes(`pon-karta_${stamp()}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes);
    if (ok) toast('Excel файлът е записан ✓');
  }

  // ------------------------------------------------------------ екран за износа
  function exportPage() {
    let where = 'all';
    let page;
    const body = () => {
      const p = prefs();
      const wrap = h('div');
      const card = h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Кои листове'));
      SHEETS.forEach(s => {
        const cb = h('input', { type: 'checkbox', checked: sheetOn(p, s) });
        cb.addEventListener('change', () => { const q = prefs(); q.sheets[s.key] = cb.checked; savePrefs(q); });
        const hiddenN = (p.hidden[s.key] || []).length;
        card.appendChild(h('div', { class: 'row', style: { alignItems: 'center' } },
          h('label', { class: 'check grow' }, cb, s.name),
          s.cols ? h('button', { class: 'btn small ghost', onclick: () => columnsDialog(s).then(() => page.render()) }, hiddenN ? `Колони (скрити ${hiddenN})` : 'Колони') : null));
      });
      wrap.appendChild(card);
      const whereSel = h('select', null,
        h('option', { value: 'all', selected: where === 'all' }, 'Цялата мрежа'),
        h('option', { value: 'view', selected: where === 'view' }, 'Това, което се вижда на картата'),
        ...Store.areas().map(a => h('option', { value: 'a:' + a.id, selected: where === 'a:' + a.id }, a.name)));
      whereSel.addEventListener('change', () => { where = whereSel.value; });
      wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Къде'), h('div', { class: 'field' }, whereSel)));
      wrap.appendChild(h('div', { class: 'card hint' }, 'Файлът се отваря с Excel, LibreOffice или Google Sheets. Първият ред е закрепен и има филтри. Изборът на листове и колони се помни.'));
      return wrap;
    };
    page = UI.openPage({
      title: 'Износ в Excel',
      body,
      foot: h('div', { class: 'page-foot' },
        h('button', { class: 'btn', onclick: () => page.close() }, 'Затвори'),
        h('button', { class: 'btn primary', html: ICONS.download + ' Запиши .xlsx', onclick: () => save(where) })),
    });
  }

  function columnsDialog(s) {
    return new Promise(resolve => {
      const p = prefs();
      const hidden = new Set(p.hidden[s.key] || []);
      const list = h('div', { class: 'choose-list' });
      s.cols().forEach(c => {
        const cb = h('input', { type: 'checkbox', checked: !hidden.has(c.k) });
        cb.addEventListener('change', () => { if (cb.checked) hidden.delete(c.k); else hidden.add(c.k); });
        list.appendChild(h('label', { class: 'check' }, cb, c.t));
      });
      const close = () => {
        const q = prefs();
        q.hidden[s.key] = Array.from(hidden);
        savePrefs(q);
        UI.popBack(close);
        wrap.remove();
        resolve();
      };
      const wrap = h('div', { class: 'dialog-wrap', onclick: (e) => { if (e.target === wrap) close(); } },
        h('div', { class: 'dialog' }, h('div', { class: 'dialog-title' }, `Колони: ${s.name}`), list,
          h('div', { class: 'dialog-btns' }, h('button', { class: 'btn primary', onclick: close }, 'Готово'))));
      document.body.appendChild(wrap);
      UI.pushBack(close);
    });
  }

  // ------------------------------------------------------------ внос на клиенти
  const SKIP = '';
  function targets() {
    const fields = Store.config().fields.client || [];
    return [
      { k: SKIP, t: '— не внасяй —' },
      { k: 'name', t: 'Име на клиента' },
      ...fields.map(f => ({ k: 'f:' + f, t: f })),
      { k: 'lat', t: 'Ширина (lat)' },
      { k: 'lng', t: 'Дължина (lng)' },
      { k: 'latlng', t: 'Координати „ширина, дължина“' },
      { k: 'box', t: 'Кутия (име)' },
      { k: 'port', t: 'Изход на сплитера (номер)' },
      { k: 'rx', t: 'Измерено ниво (dBm)' },
      { k: 'status', t: 'Състояние (активен / планиран / спрян)' },
    ];
  }

  function guess(header) {
    const h0 = norm(header || '');
    if (!h0) return SKIP;
    if (/очаквано|expected|оценка|verdict|променен|changed|пълен път|full path/.test(h0)) return SKIP;
    if (/^(състояние|статус|status)/.test(h0)) return 'status';
    const rules = [
      [/^(име|клиент|абонат|name|customer)/, 'name'],
      [/(ширина|^lat)/, 'lat'], [/(дължина|^lon|^lng)/, 'lng'], [/(координат|coord|gps)/, 'latlng'],
      [/(кутия|box|разпредел)/, 'box'], [/(изход|порт на сплит|port|output)/, 'port'],
      [/(сигнал|ниво|dbm|rx|signal|level)/, 'rx'],
    ];
    for (const f of Store.config().fields.client || []) if (norm(f) === h0) return 'f:' + f;
    for (const [re, k] of rules) if (re.test(h0)) return k;
    if (h0.length >= 4) for (const f of Store.config().fields.client || []) if (h0.includes(norm(f)) || norm(f).includes(h0)) return 'f:' + f;
    if (/адрес|address|улица/.test(h0)) return 'f:Адрес';
    if (/телефон|phone|gsm|тел/.test(h0)) return 'f:Телефон';
    if (/sn|сериен|serial|ont/.test(h0)) return 'f:ONT сериен №';
    return SKIP;
  }

  async function importPage() {
    const f = await pickFile('.xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv');
    if (!f) return;
    let sheets;
    try {
      if (/\.xlsx$/i.test(f.name)) sheets = await XLSX.read(await f.arrayBuffer());
      else sheets = [{ name: f.name, rows: XLSX.parseCsv(await f.text()) }];
    } catch (e) { toast(e.message || 'Файлът не може да се прочете', 'error'); return; }
    sheets = sheets.filter(s => s.rows.some(r => r && r.some(Boolean)));
    if (!sheets.length) { toast('Файлът е празен', 'error'); return; }
    let sheet = sheets[0];
    if (sheets.length > 1) {
      const i = await chooseDialog('Кой лист?', sheets.map((s, i) => ({ label: s.name, sub: `${s.rows.length} реда`, value: String(i) })));
      if (i === null) return;
      sheet = sheets[Number(i)];
    }
    const rows = sheet.rows.filter(r => r && r.some(x => String(x || '').trim()));
    const header = rows[0].map(x => String(x || '').trim());
    const data = rows.slice(1);
    const seen = new Set();
    const map = header.map(hd => { const k = guess(hd); if (k && seen.has(k)) return SKIP; seen.add(k); return k; });
    const opt = { update: true, connect: true };
    let page;
    const body = () => {
      const wrap = h('div');
      wrap.appendChild(h('div', { class: 'card hint' }, `${data.length} реда от „${sheet.name}“. За всяка колона изберете къде да отиде. Догадките са по заглавията — проверете ги.`));
      const card = h('div', { class: 'card' });
      header.forEach((hd, i) => {
        const sample = data.slice(0, 3).map(r => r[i]).filter(Boolean).join(' · ');
        const sel = h('select', null, targets().map(t => h('option', { value: t.k, selected: map[i] === t.k }, t.t)));
        sel.addEventListener('change', () => { map[i] = sel.value; });
        card.appendChild(h('div', { class: 'field' }, h('label', null, hd || `Колона ${i + 1}`), sel, sample ? h('div', { class: 'hint' }, 'напр. ' + sample.slice(0, 80)) : null));
      });
      wrap.appendChild(card);
      const up = h('input', { type: 'checkbox', checked: opt.update });
      up.addEventListener('change', () => { opt.update = up.checked; });
      const cn = h('input', { type: 'checkbox', checked: opt.connect });
      cn.addEventListener('change', () => { opt.connect = cn.checked; });
      wrap.appendChild(h('div', { class: 'card' },
        h('label', { class: 'check' }, up, 'Ако клиентът вече го има (същото име или сериен №) — обнови данните му'),
        h('label', { class: 'check' }, cn, 'Ако е посочена кутия — свържи клиента към нея (на посочения или първия свободен изход)'),
        h('div', { class: 'hint' }, 'Място: по координатите; ако ги няма — до кутията; ако и нея я няма — по адреса (търси се в OpenStreetMap, по 1 в секунда); иначе в средата на картата, за да ги наместите после.')));
      return wrap;
    };
    page = UI.openPage({
      title: 'Внос на клиенти',
      body,
      foot: h('div', { class: 'page-foot' },
        h('button', { class: 'btn', onclick: () => page.close() }, 'Отказ'),
        h('button', { class: 'btn primary', html: ICONS.upload + ' Внеси', onclick: async () => {
          if (!map.includes('name')) { toast('Изберете коя колона е името на клиента', 'error'); return; }
          const res = await runImport(data, map, opt);
          if (!res) return;
          page.close(true);
          const parts = [`нови ${res.added}`, res.updated ? `обновени ${res.updated}` : '', res.same ? `без промяна ${res.same}` : '', res.connected ? `свързани към кутия ${res.connected}` : '', res.unplaced ? `без място ${res.unplaced}` : ''].filter(Boolean);
          let msg = `Внасянето завърши: ${parts.join(', ')}.`;
          if (res.moved) msg += `\n\n${res.moved} клиента са на друг изход, защото посоченият беше зает или го няма.`;
          if (res.unplaced) msg += '\n\nКлиентите без място са сложени един до друг там, където гледа картата сега. Отворете всеки и натиснете „Премести“.';
          await infoDialog(msg);
        } })),
    });
  }

  async function runImport(data, map, opt) {
    const col = (k) => map.indexOf(k);
    const get = (r, k) => { const i = col(k); return i >= 0 ? String(r[i] == null ? '' : r[i]).trim() : ''; };
    const byName = new Map(), bySn = new Map();
    Store.nodes().filter(n => n.type === 'client').forEach(n => {
      if (n.name) byName.set(norm(n.name), n);
      const sn = (n.f || {})['ONT сериен №'];
      if (sn) bySn.set(norm(sn), n);
    });
    const boxes = new Map();
    Store.nodes().filter(n => (n.splitters || []).length).forEach(n => boxes.set(norm(n.name), n));
    const res = { added: 0, updated: 0, same: 0, connected: 0, unplaced: 0, moved: 0 };
    const center = MapView.center();
    const geoQueue = [];
    const work = [];
    for (const r of data) {
      const name = get(r, 'name');
      if (!name) continue;
      const f = {};
      map.forEach((k, i) => { if (k.startsWith('f:') && String(r[i] || '').trim()) f[k.slice(2)] = String(r[i]).trim(); });
      let lat = Optics.num(get(r, 'lat')), lng = Optics.num(get(r, 'lng'));
      const ll = get(r, 'latlng');
      if (ll) { const m = ll.match(/(-?\d+[.,]\d+)[^\d-]+(-?\d+[.,]\d+)/); if (m) { lat = Optics.num(m[1]); lng = Optics.num(m[2]); } }
      const box = get(r, 'box') ? boxes.get(norm(get(r, 'box'))) : null;
      const pt = get(r, 'port');
      const pm = pt.match(/С\s*(\d+)[^,]*,\s*изход\s*(\d+)/i) || pt.match(/^(?:)(\d+)$/);
      const port = pm ? (pm.length === 3 && pm[2] ? { sp: Number(pm[1]), p: Number(pm[2]) } : { p: Number(pm[1]) }) : null;
      const rx = Optics.num(get(r, 'rx'));
      const stx = norm(get(r, 'status'));
      const status = !stx ? null : /план|plan/.test(stx) ? 'planned' : /спр|неакт|изкл|off|inactive|stop|susp/.test(stx) ? 'off' : 'built';
      const existing = opt.update ? (byName.get(norm(name)) || (f['ONT сериен №'] && bySn.get(norm(f['ONT сериен №'])))) : null;
      work.push({ name, f, lat, lng, box, port, rx, status, existing });
    }
    if (!work.length) { toast('Няма редове с име', 'error'); return null; }
    // места по адрес (само за тези без координати и без кутия)
    for (const w of work) if ((isNaN(w.lat) || isNaN(w.lng)) && !w.box && !(w.existing) && w.f['Адрес']) geoQueue.push(w);
    if (geoQueue.length) {
      const go = await confirmDialog(`${geoQueue.length} клиента нямат координати и кутия. Да ги търся ли по адрес в OpenStreetMap? Отнема около ${Math.ceil(geoQueue.length * 1.1 / 60)} мин.`, 'Търси');
      if (go) {
        const town = Store.areas()[0] ? Store.areas()[0].name.replace(/^(гр\.|с\.)\s*/, '') : '';
        let i = 0;
        for (const w of geoQueue) {
          i++;
          toast(`Търсене на адрес ${i} от ${geoQueue.length}…`);
          try {
            const q = w.f['Адрес'] + (town && !norm(w.f['Адрес']).includes(norm(town)) ? ', ' + town : '');
            const r = await Areas.geocode(q);
            if (r && r[0]) { w.lat = Number(r[0].lat); w.lng = Number(r[0].lon); }
          } catch (e) { /* пропускаме */ }
          await new Promise(res => setTimeout(res, 1100));
        }
      }
    }
    // запис
    let spiral = 0;
    const usedPorts = new Map();
    for (const w of work) {
      let n;
      if (w.existing) {
        n = JSON.parse(JSON.stringify(Store.get(w.existing.id)));
        n.name = w.name;
        n.f = Object.assign({}, n.f, w.f);
        if (!isNaN(w.lat) && !isNaN(w.lng) && (Math.abs(n.lat - w.lat) > 2e-6 || Math.abs(n.lng - w.lng) > 2e-6)) { n.lat = w.lat; n.lng = w.lng; }
      } else {
        n = { id: uid('n'), kind: 'node', type: 'client', name: w.name, f: w.f, photos: [], splitters: [] };
        if (!isNaN(w.lat) && !isNaN(w.lng)) { n.lat = w.lat; n.lng = w.lng; }
        else if (w.box) {
          const a = (spiral++) * 2.4, d = 0.00008 + 0.00002 * spiral;
          n.lat = w.box.lat + Math.sin(a) * d; n.lng = w.box.lng + Math.cos(a) * d * 1.35;
        } else {
          const a = (spiral++) * 2.4, d = 0.00015 * Math.sqrt(spiral);
          n.lat = center.lat + Math.sin(a) * d; n.lng = center.lng + Math.cos(a) * d * 1.35;
          res.unplaced++;
        }
        res.added++;
      }
      if (!isNaN(w.rx)) {
        const v = -Math.abs(w.rx);
        const old = Optics.measured(n);
        if (!old || Math.abs(old.v - v) > 0.05) n.rx = { v, at: Date.now(), by: Settings.get('userName') || '' };
      }
      if (w.status) { if (w.status === 'built') delete n.status; else n.status = w.status; }
      if (w.existing) {
        const o = Store.get(w.existing.id);
        const same = (a, b) => JSON.stringify([a.name, a.f, a.lat, a.lng, a.rx, a.status || '']) === JSON.stringify([b.name, b.f, b.lat, b.lng, b.rx, b.status || '']);
        if (same(o, n)) res.same++;
        else { Store.save(n); res.updated++; }
      } else Store.save(n);
      if (opt.connect && w.box && !Model.feedCable(n)) {
        let src = null;
        const ports = [];
        (w.box.splitters || []).forEach(sp => { for (let p = 1; p <= Model.splitterPorts(sp); p++) ports.push({ t: 'sp', s: sp.id, p }); });
        const taken = usedPorts.get(w.box.id) || new Set();
        const free = (s) => !taken.has(Model.srcKey(s)) && !Model.consumers(w.box, s).length;
        let want = null;
        if (w.port && w.port.sp) { const sp = (w.box.splitters || [])[w.port.sp - 1]; if (sp) want = { t: 'sp', s: sp.id, p: w.port.p }; }
        else if (w.port) want = ports[w.port.p - 1] || null;
        if (want && w.port.p <= ports.length && free(want)) src = want;
        else { src = ports.find(free) || null; if (want) res.moved++; }
        const c = { id: uid('c'), kind: 'cable', from: w.box.id, to: n.id, fibers: 1, main: 1, map: src ? { 1: src } : {}, path: [], f: {}, name: '' };
        Store.save(c);
        if (src) { taken.add(Model.srcKey(src)); usedPorts.set(w.box.id, taken); }
        res.connected++;
      }
    }
    return res;
  }

  return { exportPage, importPage, buildSheets, runImport, guess };
})();
