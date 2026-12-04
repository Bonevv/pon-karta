'use strict';
/* Аварии, проверка на мрежата, схема на снаждането, свободни портове */

const STATUS_LABELS = { built: 'Изградено', planned: 'Планирано', off: 'Неактивно' };

function opsField(label, input, hint) {
  return h('div', { class: 'field' }, h('label', null, label), input, hint ? h('div', { class: 'hint' }, hint) : null);
}

function statusChip(o) {
  const s = Model.statusOf(o);
  if (s === 'built') return null;
  const txt = o.kind === 'cable' ? { planned: 'планиран', off: 'неактивен' }[s]
    : o.type === 'client' ? { planned: 'планиран', off: 'спрян' }[s] : { planned: 'планирано', off: 'неактивно' }[s];
  return h('span', { class: 'st-chip ' + s }, txt);
}

/** Падащо меню за състоянието (във формите) */
function statusSelect(o) {
  const client = o.type === 'client';
  const sel = h('select', null,
    h('option', { value: 'built', selected: Model.statusOf(o) === 'built' }, client ? 'Свързан / работи' : 'Изградено'),
    h('option', { value: 'planned', selected: Model.statusOf(o) === 'planned' }, client ? 'Планиран (още не е свързан)' : 'Планирано (още не е изградено)'),
    h('option', { value: 'off', selected: Model.statusOf(o) === 'off' }, client ? 'Спрян / неактивен' : 'Неактивно (изключено)'));
  sel.dataset.status = '1';
  return sel;
}
function applyStatus(root, o) {
  const sel = $('[data-status]', root);
  if (!sel) return;
  if (sel.value === 'built') delete o.status; else o.status = sel.value;
}

// ================================================================== АВАРИИ
const Outage = (() => {

  /** Пътищата на всички клиенти до OLT (смятат се веднъж за страницата) */
  function allTraces() {
    const m = new Map();
    for (const n of Store.nodes()) if (n.type === 'client') m.set(n.id, Model.traceUp(n.id));
    return m;
  }

  const stepKey = (st) => st.cable ? 'c:' + st.cable.id : 'n:' + st.node.id;

  /** Къде по пътя на клиента е повредата (индекс в chain) или -1 */
  function hitIndex(tr, tg) {
    for (let i = 0; i < tr.chain.length; i++) {
      const st = tr.chain[i];
      if (tg.t === 'cable') { if (st.cable && st.cable.id === tg.id) return i; continue; }
      if (!st.node || st.node.id !== tg.id) continue;
      if (tg.t === 'node') return i;
      if (tg.t === 'olt' && tr.olt && tr.olt.id === tg.id && String(tr.oltPort) === String(tg.p)) return i;
      if (tg.t === 'sp' && (st.sps || []).some(x => x.sp.id === tg.s && (tg.p == null || Number(x.p) === Number(tg.p)))) return i;
    }
    return -1;
  }

  function affected(tg, traces) {
    traces = traces || allTraces();
    const clients = [], other = [];
    const cables = new Map();
    for (const [id, tr] of traces) {
      const i = hitIndex(tr, tg);
      if (i < 0) continue;
      const n = Store.get(id);
      if (Model.statusOf(n) !== 'built') { other.push(n); continue; }
      clients.push(n);
      for (let k = 0; k <= i; k++) if (tr.chain[k].cable) cables.set(tr.chain[k].cable.id, tr.chain[k].cable);
    }
    clients.sort((a, b) => cmpName(a.name, b.name));
    return { clients, other, cables: Array.from(cables.values()) };
  }

  function exists(tg) {
    if (!tg) return false;
    if (tg.t === 'cable') return !!Store.get(tg.id);
    const n = Store.get(tg.id);
    if (!n) return false;
    if (tg.t === 'sp') return !!Model.findSplitter(n, tg.s);
    return true;
  }

  function describe(tg) {
    if (tg.t === 'cable') {
      const c = Store.get(tg.id);
      if (!c) return 'кабел (изтрит)';
      const a = Store.get(c.from), b = Store.get(c.to);
      return `кабел ${c.name ? c.name + ' ' : ''}${Model.nodeLabel(a)} → ${Model.nodeLabel(b)}`;
    }
    const n = Store.get(tg.id);
    if (!n) return '(изтрит обект)';
    const base = `${Model.typeDef(n).label} ${Model.nodeLabel(n)}`;
    if (tg.t === 'olt') return `${Model.nodeLabel(n)}, PON порт ${tg.p}`;
    if (tg.t === 'sp') {
      const sp = Model.findSplitter(n, tg.s);
      if (!sp) return base;
      return `${base}, ${Model.splitterTitle(sp)}${tg.p != null ? ', ' + Model.portLabel(sp, tg.p) : ''}`;
    }
    return base;
  }

  function placeOf(tg) {
    if (tg.t === 'cable') {
      const c = Store.get(tg.id);
      const p = c && Model.cablePoints(c);
      return p ? { cables: [c] } : {};
    }
    const n = Store.get(tg.id);
    return n ? { marks: [n] } : {};
  }

  // ------------------------------------------------------------ записани аварии (виждат ги всички)
  function records() {
    return Store.allRaw().filter(o => o.kind === 'outage' && !o.deleted)
      .sort((a, b) => (a.endedAt ? 1 : 0) - (b.endedAt ? 1 : 0) || (b.startedAt || 0) - (a.startedAt || 0));
  }
  function active() { return records().filter(r => !r.endedAt); }

  function paintBanner() {
    let el = $('#out-banner');
    if (!el) {
      el = h('button', { id: 'out-banner', class: 'out-banner', hidden: true, onclick: () => {
        const a = active();
        if (a.length === 1) open(a[0].target, { rec: a[0] }); else list();
      } });
      document.body.appendChild(el);
    }
    const a = active();
    el.hidden = !a.length;
    if (a.length) el.textContent = a.length === 1 ? `⚠ Авария: ${a[0].title} · ${a[0].count} кл.` : `⚠ ${a.length} аварии`;
  }

  function shareText(tg, res, rec) {
    const fd = Store.config().fields.client || [];
    const addrK = fd.find(f => /адрес/i.test(f)) || 'Адрес';
    const telK = fd.find(f => /телефон/i.test(f)) || 'Телефон';
    const lines = [`Авария — ${rec ? rec.title : describe(tg)}`,
      `Без връзка: ${res.clients.length} клиента (${fmtDate(rec ? rec.startedAt : Date.now())})`];
    if (rec && rec.note) lines.push(rec.note);
    lines.push('');
    res.clients.forEach((c, i) => lines.push(`${i + 1}. ${c.name}${c.f[addrK] ? ' · ' + c.f[addrK] : ''}${c.f[telK] ? ' · ' + c.f[telK] : ''}`));
    return lines.join('\n');
  }

  function phones(res) {
    const telK = (Store.config().fields.client || []).find(f => /телефон/i.test(f)) || 'Телефон';
    const set = new Set();
    res.clients.forEach(c => String(c.f[telK] || '').split(/[,;/]+/).map(s => s.trim()).filter(s => s.replace(/\D/g, '').length >= 6).forEach(s => set.add(s)));
    return Array.from(set);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Копирано ✓'); }
    catch (e) { Native.share('Авария', text); }
  }

  /**
   * Страницата на аварията.
   * opts.rec — записана авария; opts.callers — клиентите, които са се обадили (от „намери общото“)
   */
  function open(tg, opts) {
    opts = opts || {};
    let rec = opts.rec ? Store.get(opts.rec.id) || opts.rec : null;
    if (!exists(tg)) {
      if (rec) return recordOnlyPage(rec);
      toast('Обектът вече го няма', 'error');
      return;
    }
    let res = affected(tg);
    let page;
    const fd = Store.config().fields.client || [];
    const addrK = fd.find(f => /адрес/i.test(f)) || 'Адрес';
    const telK = fd.find(f => /телефон/i.test(f)) || 'Телефон';
    const callers = new Set(opts.callers || []);

    const body = () => {
      rec = rec ? Store.get(rec.id) : null;
      res = affected(tg);
      const wrap = h('div');
      const head = h('div', { class: 'card' },
        h('div', { class: 'out-head' },
          h('div', { class: 'out-num' + (res.clients.length ? '' : ' ok') }, String(res.clients.length)),
          h('div', { class: 'grow' }, h('div', { style: { fontWeight: 700 } }, res.clients.length === 1 ? 'клиент без връзка' : 'клиента без връзка'),
            h('div', { class: 'hint' }, describe(tg)))));
      if (res.other.length) head.appendChild(h('div', { class: 'hint', style: { marginTop: '6px' } }, `Още ${res.other.length} спрени или планирани клиента не са броени.`));
      if (rec) {
        const dur = (rec.endedAt || Date.now()) - rec.startedAt;
        head.appendChild(h('div', { class: 'hint', style: { marginTop: '6px' } },
          `Записана ${fmtDate(rec.startedAt)}${rec.by ? ' от ' + rec.by : ''}` +
          (rec.endedAt ? ` · отстранена ${fmtDate(rec.endedAt)}${rec.endedBy ? ' от ' + rec.endedBy : ''}` : '') + ` · ${fmtDuration(dur)}`));
      }
      head.appendChild(h('div', { class: 'btns', style: { marginTop: '12px' } },
        h('button', { class: 'btn', html: ICONS.eye + ' На картата', onclick: () => showOnMap() }),
        h('button', { class: 'btn', html: ICONS.share + ' Сподели списъка', onclick: () => Native.share('Авария', shareText(tg, res, rec)) }),
        h('button', { class: 'btn', onclick: () => { const p = phones(res); if (!p.length) toast('Няма въведени телефони', 'error'); else copy(p.join(', ')); } }, `Телефоните (${phones(res).length})`)));
      wrap.appendChild(head);

      if (callers.size) {
        const silent = res.clients.filter(c => !callers.has(c.id)).length;
        wrap.appendChild(h('div', { class: 'card' },
          h('div', { class: 'card-title' }, 'Защо точно тук'),
          h('div', { class: 'hint' }, `Това е последното общо място по пътя на ${callers.size} клиента, които сте посочили. ` +
            (silent ? `След него има още ${silent}, които не са се обадили — вероятно и те са без връзка. ` : '') +
            'Ако не е тук, проверете кабела непосредствено преди него.')));
      }

      // запис
      if (!rec) {
        const note = h('textarea', { rows: 2, placeholder: 'Бележка (по желание): какво се знае, кой е тръгнал…' });
        wrap.appendChild(h('div', { class: 'card' },
          h('div', { class: 'card-title' }, 'Запис'),
          h('div', { class: 'hint', style: { marginBottom: '8px' } }, 'Ако я запишете, на картата на всички таблети се появява червен надпис, докато не я отбележите като отстранена.'),
          opsField('Бележка', note),
          h('button', { class: 'btn primary block', onclick: () => {
            const r = { id: uid('o'), kind: 'outage', target: tg, title: describe(tg), count: res.clients.length, startedAt: Date.now(), by: Settings.get('userName') || '', note: note.value.trim() };
            Store.save(r);
            rec = r;
            toast('Аварията е записана');
            page.render();
          } }, 'Запиши аварията')));
      } else {
        const note = h('textarea', { rows: 2 }, rec.note || '');
        const card = h('div', { class: 'card' }, h('div', { class: 'card-title' }, rec.endedAt ? 'Отстранена' : 'Записана авария'), opsField('Бележка', note));
        const saveNote = () => { const r = JSON.parse(JSON.stringify(Store.get(rec.id))); r.note = note.value.trim(); Store.save(r); };
        if (!rec.endedAt) {
          card.appendChild(h('div', { class: 'btns' },
            h('button', { class: 'btn', onclick: () => { saveNote(); toast('Запазено'); } }, 'Запази бележката'),
            h('button', { class: 'btn primary', html: ICONS.check + ' Отстранена', onclick: () => {
              const r = JSON.parse(JSON.stringify(Store.get(rec.id)));
              r.note = note.value.trim(); r.endedAt = Date.now(); r.endedBy = Settings.get('userName') || '';
              Store.save(r);
              toast('Отбелязана като отстранена ✓');
              page.render();
            } })));
        } else {
          card.appendChild(h('div', { class: 'btns' },
            h('button', { class: 'btn', onclick: () => { saveNote(); toast('Запазено'); } }, 'Запази бележката'),
            h('button', { class: 'btn danger', onclick: async () => {
              if (!(await confirmDialog('Да се изтрие ли от списъка с аварии?', 'Изтрий', true))) return;
              Store.remove(rec.id, { noTrash: true });
              page.close(true);
            } }, 'Изтрий от списъка')));
        }
        wrap.appendChild(card);
      }

      // списък
      if (res.clients.length) {
        const ul = h('ul', { class: 'list' });
        res.clients.forEach(c => {
          const tel = c.f[telK];
          ul.appendChild(h('li', { class: 'li', onclick: () => { page.hide(true); MapView.showNode(c.id); Panels.openNode(c.id); UI.onSheetClose(() => page.hide(false)); } },
            h('span', { html: markerSvg('client') }),
            h('div', { class: 'grow' }, h('div', { class: 't1' }, c.name + (callers.has(c.id) ? ' · обади се' : '')), h('div', { class: 't2' }, [c.f[addrK], tel].filter(Boolean).join(' · '))),
            tel ? h('button', { class: 'icon-btn', title: 'Обади се', html: ICONS.phone, onclick: (e) => { e.stopPropagation(); Native.open('tel:' + String(tel).replace(/[^\d+]/g, '')); } }) : null));
        });
        wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Клиенти'), ul));
      }
      return wrap;
    };

    function showOnMap() {
      const pl = placeOf(tg);
      MapView.showGroup({
        title: `${describe(tg)}: ${res.clients.length} клиента без връзка`,
        cables: res.cables,
        nodes: res.clients,
        marks: pl.marks,
        onNode: (id) => toast(Model.nodeLabel(Store.get(id))),
      });
    }

    page = UI.openPage({ title: 'Авария', body });
    return page;
  }

  function recordOnlyPage(rec) {
    const page = UI.openPage({
      title: 'Авария',
      body: () => h('div', { class: 'card' },
        h('div', { class: 'card-title' }, rec.title),
        h('div', { class: 'hint' }, `${rec.count} клиента · записана ${fmtDate(rec.startedAt)}${rec.by ? ' от ' + rec.by : ''}${rec.endedAt ? ' · отстранена ' + fmtDate(rec.endedAt) : ''}`),
        rec.note ? h('p', null, rec.note) : null,
        h('div', { class: 'hint' }, 'Обектът вече го няма в мрежата.'),
        h('div', { class: 'btns' },
          !rec.endedAt ? h('button', { class: 'btn primary', onclick: () => { const r = JSON.parse(JSON.stringify(rec)); r.endedAt = Date.now(); r.endedBy = Settings.get('userName') || ''; Store.save(r); page.close(true); } }, 'Отстранена') : null,
          h('button', { class: 'btn danger', onclick: () => { Store.remove(rec.id, { noTrash: true }); page.close(true); } }, 'Изтрий от списъка'))),
    });
  }

  function fmtDuration(ms) {
    const m = Math.max(1, Math.round(ms / 60000));
    if (m < 60) return `${m} мин`;
    const hh = Math.floor(m / 60);
    if (hh < 48) return `${hh} ч ${m % 60} мин`;
    return `${Math.floor(hh / 24)} дни`;
  }

  function list() {
    const page = UI.openPage({
      title: 'Аварии',
      body: () => {
        const rs = records();
        if (!rs.length) return h('div', { class: 'card hint' }, 'Няма записани аварии.');
        const ul = h('ul', { class: 'list' });
        rs.forEach(r => ul.appendChild(h('li', { class: 'li', onclick: () => open(r.target, { rec: r }) },
          h('div', { class: 'grow' },
            h('div', { class: 't1' }, (r.endedAt ? '' : '⚠ ') + r.title),
            h('div', { class: 't2' }, `${r.count} кл. · ${fmtDate(r.startedAt)}${r.endedAt ? ' · отстранена след ' + fmtDuration(r.endedAt - r.startedAt) : ' · продължава'}${r.note ? ' · ' + r.note : ''}`)),
          h('span', { class: 'arrow' }, '›'))));
        return h('div', { class: 'card' }, ul);
      },
    });
    return page;
  }

  /** Повреда в обект: целият, PON порт или сплитер */
  async function fromNode(id) {
    const n = Store.get(id);
    if (!n) return;
    if (n.type === 'olt' && (n.ports || []).length) {
      const v = await chooseDialog('Какво не работи?', [
        { label: `Целият ${Model.nodeLabel(n)}`, value: '*' },
        ...n.ports.map(p => ({ label: `PON порт ${p}`, value: String(p) })),
      ]);
      if (v === null) return;
      return open(v === '*' ? { t: 'node', id } : { t: 'olt', id, p: v });
    }
    if ((n.splitters || []).length) {
      const v = await chooseDialog('Какво не работи?', [
        { label: `Цялата ${Model.typeDef(n).label.toLowerCase()} ${Model.nodeLabel(n)}`, value: '*' },
        ...n.splitters.map(sp => ({ label: Model.splitterTitle(sp), sub: 'всички изходи на сплитера', value: sp.id })),
      ]);
      if (v === null) return;
      return open(v === '*' ? { t: 'node', id } : { t: 'sp', id, s: v });
    }
    return open({ t: 'node', id });
  }

  async function start() {
    const act = active();
    const v = await chooseDialog('Авария', [
      { label: 'Посочи на картата', sub: 'прекъснат кабел или повреден обект', value: 'pick' },
      { label: 'Клиенти се обаждат — къде е проблемът?', sub: 'изберете ги и ще намеря общото по пътя им', value: 'callers' },
      { label: `Записани аварии${act.length ? ` (активни: ${act.length})` : ''}`, value: 'list' },
    ]);
    if (v === 'pick') {
      const r = await MapView.pickAny('Докоснете прекъснатия кабел или повредения обект', (n) => Model.isNet(n) || n.type === 'client' ? true : 'Изберете обект от мрежата или кабел');
      if (!r) return;
      if (r.kind === 'cable') open({ t: 'cable', id: r.id });
      else fromNode(r.id);
    } else if (v === 'callers') callersPage();
    else if (v === 'list') list();
  }

  // ------------------------------------------------------------ „Клиенти се обаждат“
  function callersPage() {
    const picked = new Set();
    let q = '';
    let page;
    const fd = Store.config().fields.client || [];
    const searchInp = h('input', { type: 'search', placeholder: 'Търси по име, адрес, телефон…' });
    searchInp.addEventListener('input', debounce(() => { q = norm(searchInp.value); renderList(); }, 200));
    const listEl = h('ul', { class: 'list pick-list' });
    const countBtn = h('button', { class: 'btn primary', onclick: () => analyse() }, 'Намери общото');
    function renderList() {
      listEl.innerHTML = '';
      const all = Store.nodes().filter(n => n.type === 'client' && Model.statusOf(n) === 'built');
      const sel = all.filter(n => picked.has(n.id)).sort((a, b) => cmpName(a.name, b.name));
      const rest = all.filter(n => !picked.has(n.id) && (!q || norm(n.name).includes(q) || Object.values(n.f || {}).some(v => norm(v).includes(q))))
        .sort((a, b) => cmpName(a.name, b.name)).slice(0, 80);
      for (const n of sel.concat(rest)) {
        const li = h('li', { class: 'li' + (picked.has(n.id) ? ' on' : ''), onclick: () => {
          if (picked.has(n.id)) picked.delete(n.id); else picked.add(n.id);
          renderList();
        } }, h('span', { class: 'tick' }),
          h('div', { class: 'grow' }, h('div', { class: 't1' }, n.name), h('div', { class: 't2' }, fd.slice(0, 2).map(k => n.f[k]).filter(Boolean).join(' · '))));
        listEl.appendChild(li);
      }
      countBtn.textContent = picked.size ? `Намери общото (${picked.size})` : 'Намери общото';
    }
    function analyse() {
      if (!picked.size) { toast('Изберете поне един клиент', 'error'); return; }
      const ids = Array.from(picked);
      const tg = commonPoint(ids);
      if (!tg) {
        infoDialog('Тези клиенти нямат обща точка в мрежата (или пътят им до OLT не е въведен докрай). Проблемът е при всеки поотделно, в OLT или в захранването.');
        return;
      }
      open(tg, { callers: ids });
    }
    page = UI.openPage({
      title: 'Кои се обаждат?',
      body: () => h('div', null,
        h('div', { class: 'card hint' }, 'Отбележете клиентите, които нямат интернет. Ще намеря последното общо място по пътя им — там най-вероятно е повредата.'),
        h('div', { class: 'card' }, searchInp, listEl)),
      foot: h('div', { class: 'page-foot' }, h('button', { class: 'btn', onclick: () => page.close() }, 'Отказ'), countBtn),
    });
    renderList();
  }

  /** Най-близкото до клиентите общо място в пътищата им */
  function commonPoint(ids) {
    const trs = ids.map(id => Model.traceUp(id)).filter(t => t.chain.length > 1);
    if (!trs.length) return null;
    const sets = trs.map(t => new Set(t.chain.map(stepKey)));
    const first = trs[0];
    for (let i = 1; i < first.chain.length; i++) {
      const st = first.chain[i];
      const key = stepKey(st);
      if (!sets.every(s => s.has(key))) continue;
      if (st.cable) return { t: 'cable', id: st.cable.id };
      // в обекта: ако всички минават през един и същ сплитер — той е по-точното място
      const hops = trs.map(t => t.chain.find(x => x.node && x.node.id === st.node.id));
      const sp0 = hops[0] && hops[0].sps && hops[0].sps[0];
      if (sp0 && hops.every(hp => hp && hp.sps && hp.sps.some(x => x.sp.id === sp0.sp.id))) {
        if (ids.length === 1) return { t: 'sp', id: st.node.id, s: sp0.sp.id, p: sp0.p };
        return { t: 'sp', id: st.node.id, s: sp0.sp.id };
      }
      if (st.node.type === 'olt' && trs.every(t => t.oltPort && String(t.oltPort) === String(first.oltPort))) return { t: 'olt', id: st.node.id, p: first.oltPort };
      return { t: 'node', id: st.node.id };
    }
    return null;
  }

  return { open, start, fromNode, list, paintBanner, affected, commonPoint, describe, records };
})();

// ================================================================== ПРОВЕРКА НА МРЕЖАТА
const NetCheck = (() => {

  function run() {
    const nodes = Store.nodes();
    const cables = Store.cables();
    const built = (o) => Model.statusOf(o) !== 'planned';
    const groups = [];
    const add = (key, title, level, hint) => { const g = { key, title, level, hint, items: [] }; groups.push(g); return g; };

    const gOrphan = add('orphan', 'Обекти без връзка нагоре', 'bad', 'Не е указано откъде взимат сигнал.');
    const gClientNoCable = add('nocable', 'Клиенти без кабел', 'bad', 'Клиентът не е свързан към кутия.');
    const gNoPort = add('noport', 'Клиенти без изход', 'warn', 'Кабелът към клиента не е вързан към изход на сплитер.');
    const gBreak = add('break', 'Прекъснат път до OLT', 'warn', 'Някъде по пътя не е указано към какво е свързано влакното. Докато не се оправи, затихването и авариите са приблизителни.');
    const gConflict = add('conflict', 'Един изход — две връзки', 'bad', 'Един и същ изход на сплитер, PON порт или влакно е вързан към две неща.');
    const gStale = add('stale', 'Връзки към несъществуващ изход', 'bad', 'Сочат към сплитер, PON порт или влакно, което вече го няма.');
    const gDangling = add('dangling', 'Кабели без край', 'bad', 'Обектът в единия край е изтрит.');
    const gNoFibers = add('nofibers', 'Кабели без указани влакна', 'info', 'Не е отбелязано кое влакно се ползва.');
    const gLevel = add('level', 'Слабо измерено ниво', 'warn', 'Измереното е по-лошо от очакваното.');
    const gFull = add('full', 'Пълни кутии', 'info', 'Нямат свободен изход.');
    const gDup = add('dup', 'Обекти един върху друг', 'info', 'Два обекта от мрежата на по-малко от 1 м — може да е двойно въведен.');

    const ids = new Set(nodes.map(n => n.id));
    // кабели без край
    for (const c of cables) if (!ids.has(c.from) || !ids.has(c.to)) gDangling.items.push({ cable: c, text: !ids.has(c.from) ? 'липсва началото' : 'липсва краят', fixable: true });

    for (const n of nodes) {
      const t = Model.typeDef(n);
      if (t.net && n.type !== 'olt' && n.type !== 'client' && !Model.feedCable(n) && built(n)) gOrphan.items.push({ node: n });
      if (n.type === 'client' && built(n)) {
        const feed = Model.feedCable(n);
        if (!feed) { gClientNoCable.items.push({ node: n }); continue; }
        const src = Model.srcOf(feed, Model.mainFiber(feed));
        if (!src) { gNoPort.items.push({ node: n, text: 'от ' + Model.nodeLabel(Store.get(feed.from)) }); continue; }
        const tr = Model.traceUp(n.id);
        if (!tr.complete) {
          const hop = tr.chain.find(x => x.node && x.uncertain);
          const where = hop ? hop.node : null;
          const key = where ? where.id : 'none';
          let it = gBreak.items.find(x => x.key === key);
          if (!it) { it = { key, node: where || n, count: 0, text: '' }; gBreak.items.push(it); }
          it.count++;
          it.text = `${hop ? hop.info[0] || 'не е указано' : 'няма път'} · ${it.count} ${it.count === 1 ? 'клиент минава' : 'клиента минават'} оттук`;
        }
        const m = Optics.measured(n);
        if (m) {
          const vd = Optics.verdict(tr.budget, m);
          if (vd && vd.cls === 'bad') gLevel.items.push({ node: n, text: `${fmtNum(m.v, 1)} dBm · ${vd.text.split('.')[0]}` });
        }
      }
      // конфликти и несъществуващи изходи
      if (t.net && n.type !== 'client') {
        const uses = new Map();
        const note = (src, what) => { if (!src) return; const k = Model.srcKey(src); if (!uses.has(k)) uses.set(k, { src, list: [] }); uses.get(k).list.push(what); };
        for (const c of Model.outgoing(n.id)) for (const [f, s] of Object.entries(c.map || {})) note(s, `→ ${Model.nodeLabel(Store.get(c.to))} (вл. ${f})`);
        for (const sp of n.splitters || []) note(sp.in, `→ ${Model.splitterTitle(sp)}`);
        const inIds = new Set(Model.incoming(n.id).map(c => c.id));
        for (const { src, list } of uses.values()) {
          if (list.length > 1) gConflict.items.push({ node: n, text: `${Model.srcText(n, src)}: ${list.join(', ')}` });
          let bad = false;
          if (src.t === 'sp') { const sp = Model.findSplitter(n, src.s); bad = !sp || Number(src.p) > Model.splitterPorts(sp); }
          else if (src.t === 'olt') bad = n.type !== 'olt' || !(n.ports || []).map(String).includes(String(src.p));
          else if (src.t === 'f') { const c = Store.get(src.c); bad = !c || !inIds.has(c.id) || Number(src.f) > (Number(c.fibers) || 1); }
          if (bad) gStale.items.push({ node: n, text: list.join(', ') });
        }
        if ((n.splitters || []).length && n.type !== 'olt' && built(n)) {
          const ps = Model.portStats(n);
          if (ps.total && !ps.free) gFull.items.push({ node: n, text: `${ps.used} от ${ps.total} заети` });
        }
      }
    }
    // кабели между обекти от мрежата без влакна
    for (const c of cables) {
      const to = Store.get(c.to), from = Store.get(c.from);
      if (!to || !from || to.type === 'client' || !built(c)) continue;
      if (!Object.keys(c.map || {}).length && Model.isNet(to)) gNoFibers.items.push({ cable: c, text: `${Model.nodeLabel(from)} → ${Model.nodeLabel(to)}` });
    }
    // един върху друг
    const net = nodes.filter(n => Model.isNet(n) && n.type !== 'client').sort((a, b) => a.lat - b.lat);
    for (let i = 0; i < net.length; i++) {
      for (let j = i + 1; j < net.length && net[j].lat - net[i].lat < 0.00001; j++) {
        if (Math.abs(net[j].lng - net[i].lng) < 0.000013) gDup.items.push({ node: net[i], text: `и ${Model.nodeLabel(net[j])} на същото място` });
      }
    }
    return groups;
  }

  function open() {
    let groups = run();
    const expanded = new Set();
    let page;
    const body = () => {
      const wrap = h('div');
      const bad = groups.filter(g => g.level !== 'info').reduce((a, g) => a + g.items.length, 0);
      const info = groups.filter(g => g.level === 'info').reduce((a, g) => a + g.items.length, 0);
      wrap.appendChild(h('div', { class: 'card' },
        h('div', { class: 'out-head' },
          h('div', { class: 'out-num' + (bad ? '' : ' ok') }, bad ? String(bad) : '✓'),
          h('div', { class: 'grow' },
            h('div', { style: { fontWeight: 700 } }, bad ? 'неща за оправяне' : 'Няма грешки в данните'),
            h('div', { class: 'hint' }, (info ? `${info} забележки. ` : '') + 'Планираните обекти не се проверяват.'))),
        h('button', { class: 'btn small ghost', style: { marginTop: '8px' }, onclick: () => { groups = run(); page.render(); toast('Проверено отново'); } }, 'Провери отново')));
      for (const g of groups) {
        if (!g.items.length) continue;
        const open = expanded.has(g.key);
        const sec = h('div', { class: 'card chk-sec' },
          h('div', { class: 'card-title' }, h('span', { class: 'grow' }, g.title), h('span', { class: 'chk-n ' + (g.level === 'info' ? 'info' : '') }, String(g.items.length))),
          h('div', { class: 'hint', style: { marginBottom: '6px' } }, g.hint));
        const ul = h('ul', { class: 'list' });
        (open ? g.items : g.items.slice(0, 5)).forEach(it => {
          const o = it.node || it.cable;
          ul.appendChild(h('li', { class: 'li', onclick: () => {
            if (it.cable && (!Store.get(it.cable.from) || !Store.get(it.cable.to))) return;
            page.hide(true);
            const back = () => page.hide(false);
            if (it.node) { MapView.showNode(it.node.id); Panels.openNode(it.node.id); }
            else Panels.openCable(it.cable.id);
            UI.onSheetClose(back);
          } },
            it.node ? h('span', { html: markerSvg(it.node.type) }) : h('span', { class: 'p-icon', html: ICONS.cable, style: { color: '#1565C0', width: '24px' } }),
            h('div', { class: 'grow' }, h('div', { class: 't1' }, it.node ? Model.nodeLabel(it.node) : Model.cableTitle(o)), it.text ? h('div', { class: 't2' }, it.text) : null),
            h('span', { class: 'arrow' }, '›')));
        });
        sec.appendChild(ul);
        if (!open && g.items.length > 5) sec.appendChild(h('button', { class: 'btn block more-btn', onclick: () => { expanded.add(g.key); page.render(); } }, `Покажи всички ${g.items.length}`));
        if (g.key === 'dangling') sec.appendChild(h('button', { class: 'btn danger block', style: { marginTop: '8px' }, onclick: async () => {
          if (!(await confirmDialog(`Да се изтрият ли ${g.items.length} кабела без край? Ще отидат в кошчето.`, 'Изтрий', true))) return;
          const batch = 'chk-' + Date.now();
          g.items.forEach(it => Store.remove(it.cable.id, { batch }));
          groups = run(); page.render();
        } }, 'Изтрий ги'));
        wrap.appendChild(sec);
      }
      return wrap;
    };
    page = UI.openPage({ title: 'Проверка на мрежата', body });
  }

  return { run, open };
})();

// ================================================================== СХЕМА НА СНАЖДАНЕТО
const SpliceDiagram = (() => {
  const RH = 22, HEAD = 30, GAP = 14;
  const XL = 215, XM1 = 285, XM2 = 355, XR = 425, W = 650;

  function light(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return false;
    const v = parseInt(m[1], 16);
    const r = v >> 16, g = (v >> 8) & 255, b = v & 255;
    return (r * 299 + g * 587 + b * 114) / 1000 > 200;
  }
  const short = (f, total) => Model.fiberText(f, total).replace('влакно ', '');

  function build(n, allFibers) {
    const ins = Model.incoming(n.id);
    const outs = Model.outgoing(n.id).slice().sort((a, b) => cmpName(Model.nodeLabel(Store.get(a.to)), Model.nodeLabel(Store.get(b.to))));
    const sps = n.splitters || [];
    const left = [], mid = [], right = [];
    const pinL = new Map(), pinSpIn = new Map(), pinSpOut = new Map(), pinR = [];
    let y = 10;
    // ляво: PON портове на OLT
    if (n.type === 'olt' && (n.ports || []).length) {
      left.push({ head: true, y, text: 'PON портове' }); y += HEAD;
      n.ports.forEach(p => { left.push({ y, text: String(p), hex: '#1565C0' }); pinL.set('olt|' + p, { x: XL, y: y + RH / 2, hex: '#1565C0' }); y += RH; });
      y += GAP;
    }
    // ляво: входящите кабели
    for (const c of ins) {
      const from = Store.get(c.from);
      const total = Number(c.fibers) || 1;
      left.push({ head: true, y, text: `от ${Model.nodeLabel(from)} · ${c.name || 'кабел'} (${total} вл.)` }); y += HEAD;
      let shown = 0;
      for (let f = 1; f <= total; f++) {
        const used = Model.consumers(n, { t: 'f', c: c.id, f }).length > 0;
        const lit = !!(c.map || {})[f];
        if (!allFibers && !used && !lit) continue;
        const col = Model.fiberColor(f, total);
        left.push({ y, text: short(f, total), hex: col.hex, tubeHex: col.tubeHex, dim: !used, note: !used && lit ? 'идва, не продължава' : '' });
        pinL.set(`f|${c.id}|${f}`, { x: XL, y: y + RH / 2, hex: col.hex });
        y += RH; shown++;
      }
      if (!shown) { left.push({ y, text: 'няма използвани влакна', dim: true }); y += RH; }
      y += GAP;
    }
    const hL = y;
    // среда: сплитерите
    y = 10;
    for (const sp of sps) {
      const ports = Model.splitterPorts(sp);
      const hgt = Math.max(2, ports) * RH;
      mid.push({ sp, y, hgt, ports });
      pinSpIn.set(sp.id, { x: XM1, y: y + hgt / 2 });
      for (let p = 1; p <= ports; p++) pinSpOut.set(sp.id + '|' + p, { x: XM2, y: y + (p - 0.5) * (hgt / ports) });
      y += hgt + GAP + 10;
    }
    const hM = y;
    // дясно: изходящите кабели
    y = 10;
    for (const c of outs) {
      const to = Store.get(c.to);
      const total = Number(c.fibers) || 1;
      right.push({ head: true, y, text: `към ${Model.nodeLabel(to)} · ${to && to.type === 'client' ? 'абонат' : (c.name || 'кабел') + ` (${total} вл.)`}` }); y += HEAD;
      let shown = 0;
      for (let f = 1; f <= total; f++) {
        const src = (c.map || {})[f];
        if (!allFibers && !src) continue;
        const col = Model.fiberColor(f, total);
        right.push({ y, text: short(f, total), hex: col.hex, tubeHex: col.tubeHex, dim: !src });
        if (src) pinR.push({ src, x: XR, y: y + RH / 2, cable: c, f });
        y += RH; shown++;
      }
      if (!shown) { right.push({ y, text: 'не е указано кое влакно', dim: true }); y += RH; }
      y += GAP;
    }
    const hR = y;
    const H = Math.max(hL, hM, hR, 60) + 10;

    // линии
    const lines = [];
    const srcPin = (src) => {
      if (!src) return null;
      if (src.t === 'f') return pinL.get(`f|${src.c}|${src.f}`) || null;
      if (src.t === 'olt') return pinL.get('olt|' + src.p) || null;
      if (src.t === 'sp') { const p = pinSpOut.get(src.s + '|' + src.p); return p ? Object.assign({ hex: '#546E7A' }, p) : null; }
      return null;
    };
    for (const sp of sps) {
      const a = srcPin(sp.in), b = pinSpIn.get(sp.id);
      if (a && b) lines.push({ a, b, hex: a.hex });
    }
    for (const r of pinR) {
      const a = srcPin(r.src);
      if (a) lines.push({ a, b: r, hex: a.hex });
    }

    // SVG
    const t = (x, yy, s, extra) => `<text x="${x}" y="${yy}" ${extra || ''}>${esc(s)}</text>`;
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Roboto, Arial, sans-serif" font-size="12" style="width:100%;height:auto;min-width:${Math.round(W * 0.8)}px;max-width:${W * 1.4}px">`;
    svg += `<rect width="${W}" height="${H}" fill="#fff"/>`;
    const dot = (x, yy, hex, tubeHex) => (tubeHex ? `<rect x="${x - 16}" y="${yy - 5}" width="8" height="10" rx="2" fill="${tubeHex}" stroke="#555" stroke-width=".6"/>` : '') +
      `<circle cx="${x}" cy="${yy}" r="5.5" fill="${hex}" stroke="${light(hex) ? '#555' : hex}" stroke-width="1"/>`;
    for (const it of left) {
      if (it.head) { svg += t(8, it.y + 19, it.text, 'font-weight="700" fill="#0B3C8C"'); continue; }
      const cy = it.y + RH / 2;
      if (it.hex) svg += dot(XL - 12, cy, it.hex, it.tubeHex);
      svg += t(XL - 24 - (it.tubeHex ? 10 : 0), cy + 4, it.text + (it.note ? ' · ' + it.note : ''), `text-anchor="end" fill="${it.dim ? '#9E9E9E' : '#212121'}"`);
    }
    for (const it of right) {
      if (it.head) { svg += t(XR - 4, it.y + 19, it.text, 'font-weight="700" fill="#0B3C8C"'); continue; }
      const cy = it.y + RH / 2;
      if (it.hex) svg += dot(XR + 12 + (it.tubeHex ? 10 : 0), cy, it.hex, it.tubeHex);
      svg += t(XR + 26 + (it.tubeHex ? 10 : 0), cy + 4, it.text, `fill="${it.dim ? '#9E9E9E' : '#212121'}"`);
    }
    for (const m of mid) {
      svg += `<rect x="${XM1}" y="${m.y}" width="${XM2 - XM1}" height="${m.hgt}" rx="6" fill="#ECEFF1" stroke="#546E7A" stroke-width="1.2"/>`;
      svg += t((XM1 + XM2) / 2, m.y + m.hgt / 2 - 2, m.sp.name || 'Сплитер', 'text-anchor="middle" font-weight="700" fill="#37474F"');
      svg += t((XM1 + XM2) / 2, m.y + m.hgt / 2 + 13, Model.ratioDef(m.sp).label, 'text-anchor="middle" fill="#546E7A"');
      for (let p = 1; p <= m.ports; p++) {
        const pp = pinSpOut.get(m.sp.id + '|' + p);
        svg += t(XM2 - 6, pp.y + 4, String(p), 'text-anchor="end" font-size="10" fill="#78909C"');
      }
    }
    for (const l of lines) {
      const dx = Math.max(40, (l.b.x - l.a.x) / 2);
      const d = `M${l.a.x} ${l.a.y} C${l.a.x + dx} ${l.a.y} ${l.b.x - dx} ${l.b.y} ${l.b.x} ${l.b.y}`;
      svg += `<path d="${d}" fill="none" stroke="#455A64" stroke-width="4" stroke-opacity=".55"/>`;
      svg += `<path d="${d}" fill="none" stroke="${l.hex || '#546E7A'}" stroke-width="2.4"/>`;
    }
    const pins = [...pinL.values(), ...pinSpIn.values(), ...pinSpOut.values(), ...pinR];
    for (const p of pins) svg += `<circle cx="${p.x}" cy="${p.y}" r="2.6" fill="#37474F"/>`;
    svg += '</svg>';

    // таблица
    const rows = [];
    for (const sp of sps) rows.push([`${Model.splitterTitle(sp)} (вход)`, sp.in ? Model.srcText(n, sp.in) : '— не е указано —']);
    for (const r of pinR) rows.push([`${Model.nodeLabel(Store.get(r.cable.to))}, ${short(r.f, r.cable.fibers)}`, Model.srcText(n, r.src)]);
    const table = rows.length ? `<table class="splice-tbl"><thead><tr><th>Към</th><th>Идва от</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('')}</tbody></table>` : '';
    return { svg, table, empty: !ins.length && !outs.length };
  }

  function open(id) {
    const n = Store.get(id);
    if (!n) return;
    let all = false;
    let page;
    const body = () => {
      const r = build(Store.get(id) || n, all);
      const wrap = h('div');
      if (r.empty) { wrap.appendChild(h('div', { class: 'card hint' }, 'Към този обект няма кабели.')); return wrap; }
      const cb = h('input', { type: 'checkbox', checked: all });
      cb.addEventListener('change', () => { all = cb.checked; page.render(); });
      wrap.appendChild(h('div', { class: 'card' },
        h('label', { class: 'check' }, cb, 'Покажи всички влакна (и неизползваните)'),
        h('div', { class: 'hint' }, 'Вляво — какво влиза, в средата — сплитерите, вдясно — какво излиза. Линиите са в цвета на влакното, от което идва сигналът. Плъзнете настрани, ако схемата е широка.')));
      wrap.appendChild(h('div', { class: 'card splice-wrap', html: r.svg }));
      if (r.table) wrap.appendChild(h('div', { class: 'card', html: r.table }));
      return wrap;
    };
    page = UI.openPage({
      title: `Схема: ${Model.nodeLabel(n)}`,
      body,
      actions: [{ icon: ICONS.print, label: 'Печат', onClick: () => print(id, all) }],
    });
  }

  function print(id, all) {
    const n = Store.get(id);
    const r = build(n, all);
    const fields = Store.config().fields[n.type] || [];
    const addr = fields.find(f => /адрес/i.test(f));
    Printer.printHtml(`<div class="pr-meta">${esc(APP_NAME)} · ${esc(fmtDate(Date.now()))}</div>` +
      `<h1>${esc(Model.typeDef(n).label)} ${esc(Model.nodeLabel(n))}</h1>` +
      (addr && n.f[addr] ? `<p>${esc(n.f[addr])}</p>` : '') +
      `<div class="splice-wrap">${r.svg}</div>` + r.table, `Схема ${Model.nodeLabel(n)}`);
  }

  return { open, print, build };
})();

// ================================================================== СВОБОДНИ ПОРТОВЕ
const FreePorts = (() => {
  function dist(a, b) {
    const R = 6371000, toR = Math.PI / 180;
    const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  function open(initial) {
    let where = initial || 'all';
    let sort = MapView.me() ? 'near' : 'free';
    let onlyFree = true;
    let page;
    const boxesIn = (w) => {
      let test = () => true;
      if (w === 'view') { const b = MapView.bounds(); test = (n) => Areas.inBox(n, b); }
      else if (w.startsWith('a:')) { const a = Store.get(w.slice(2)); if (a) { const b = Areas.areaBox(a); test = (n) => Areas.inBox(n, b); } }
      return Store.nodes().filter(n => n.type !== 'olt' && n.type !== 'client' && (n.splitters || []).length && Model.statusOf(n) !== 'off' && test(n))
        .map(n => ({ n, ps: Model.portStats(n) })).filter(x => x.ps.total);
    };
    const body = () => {
      const wrap = h('div');
      const sel = h('select', null,
        h('option', { value: 'all', selected: where === 'all' }, 'Цялата мрежа'),
        h('option', { value: 'view', selected: where === 'view' }, 'Това, което се вижда на картата'),
        ...Store.areas().map(a => h('option', { value: 'a:' + a.id, selected: where === 'a:' + a.id }, a.name)));
      sel.addEventListener('change', () => { where = sel.value; page.render(); });
      const list = boxesIn(where);
      const free = list.reduce((a, x) => a + x.ps.free, 0), total = list.reduce((a, x) => a + x.ps.total, 0);
      const withFree = list.filter(x => x.ps.free);
      wrap.appendChild(h('div', { class: 'card' },
        h('div', { class: 'field' }, sel),
        h('div', { class: 'out-head' },
          h('div', { class: 'out-num ok' }, String(free)),
          h('div', { class: 'grow' }, h('div', { style: { fontWeight: 700 } }, `свободни изхода от ${total}`),
            h('div', { class: 'hint' }, `${withFree.length} кутии със свободни места · ${list.length - withFree.length} пълни`))),
        h('div', { class: 'btns', style: { marginTop: '10px' } },
          h('button', { class: 'btn', html: ICONS.eye + ' На картата', onclick: () => MapView.showGroup({
            title: `${withFree.length} кутии със свободни изходи (зелено)`, nodes: withFree.map(x => x.n), color: '#2E7D32',
          }) }))));
      // по райони
      if (where === 'all' && Store.areas().length) {
        const ul = h('ul', { class: 'list' });
        Store.areas().forEach(a => {
          const l = boxesIn('a:' + a.id);
          const f = l.reduce((s, x) => s + x.ps.free, 0), tt = l.reduce((s, x) => s + x.ps.total, 0);
          ul.appendChild(h('li', { class: 'li', onclick: () => { where = 'a:' + a.id; page.render(); } },
            h('div', { class: 'grow' }, h('div', { class: 't1' }, a.name), h('div', { class: 't2' }, `${f} свободни от ${tt} · ${l.length} кутии`),
              h('div', { class: 'free-bar' }, h('i', { style: { width: (tt ? Math.round(f / tt * 100) : 0) + '%' } }))),
            h('span', { class: 'arrow' }, '›')));
        });
        wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'По райони'), ul));
      }
      // кутиите
      const me = MapView.me();
      const chips = h('div', { class: 'seg', style: { marginBottom: '8px' } },
        [['free', 'Най-много свободни'], ['name', 'По име'], me ? ['near', 'Най-близо'] : null].filter(Boolean).map(([k, l]) =>
          h('button', { class: 'btn small' + (sort === k ? ' on' : ''), onclick: () => { sort = k; page.render(); } }, l)));
      const of = h('input', { type: 'checkbox', checked: onlyFree });
      of.addEventListener('change', () => { onlyFree = of.checked; page.render(); });
      let rows = (onlyFree ? withFree : list).slice();
      if (sort === 'near' && me) rows.forEach(x => { x.d = dist(me, x.n); });
      rows.sort(sort === 'name' ? (a, b) => cmpName(a.n.name, b.n.name) : sort === 'near' && me ? (a, b) => a.d - b.d : (a, b) => b.ps.free - a.ps.free || cmpName(a.n.name, b.n.name));
      const ul = h('ul', { class: 'list' });
      const addrK = (Store.config().fields.box || []).find(f => /адрес/i.test(f));
      rows.slice(0, 200).forEach(x => {
        const sp = (x.n.splitters || []).map(s => Model.ratioDef(s).label).join(' + ');
        ul.appendChild(h('li', { class: 'li', onclick: () => { page.hide(true); MapView.showNode(x.n.id); Panels.openNode(x.n.id); UI.onSheetClose(() => page.hide(false)); } },
          h('span', { html: markerSvg(x.n.type) }),
          h('div', { class: 'grow' },
            h('div', { class: 't1' }, `${Model.nodeLabel(x.n)} · ${x.ps.free ? x.ps.free + ' свободни' : 'пълна'}`),
            h('div', { class: 't2' }, [`${x.ps.used}/${x.ps.total} заети`, sp, addrK ? x.n.f[addrK] : '', x.d != null ? fmtLen(x.d) : ''].filter(Boolean).join(' · ')),
            h('div', { class: 'free-bar' }, h('i', { style: { width: Math.round(x.ps.free / x.ps.total * 100) + '%' } }))),
          h('span', { class: 'arrow' }, '›')));
      });
      wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Кутии'), chips, h('label', { class: 'check' }, of, 'Само тези със свободни изходи'), ul));
      return wrap;
    };
    page = UI.openPage({ title: 'Свободни изходи', body });
  }
  return { open };
})();
