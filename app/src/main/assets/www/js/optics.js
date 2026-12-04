'use strict';
/*
 * Оптичен бюджет: колко сигнал стига до клиента.
 * Смята се два пъти — с типичните стойности и с най-лошите (по каталог),
 * затова резултатът е диапазон, напр. „−17,2 … −19,8 dBm“.
 * Всичко се брои поотделно: влакно по дължина, заварки, конектори, сплитери, снадки и ремонти.
 */

const OPTICS_DEFAULTS = {
  wl: '1490',                                   // дължина на вълната към клиента (GPON)
  km: { '1310': 0.35, '1490': 0.25, '1550': 0.22, '1577': 0.22 },  // dB/км
  splice: [0.05, 0.1],                          // заварка: типично, най-лошо
  mech: [0.3, 0.5],                             // механична снадка
  conn: [0.25, 0.5],                            // конекторна връзка (два конектора с адаптер)
  fast: [0.5, 1.0],                             // два бързи конектора с адаптер
  oltConn: 1,                                   // конекторни връзки при OLT (патч корд)
  ontConn: 1,                                   // при клиента (ONT)
  boxConn: 1,                                   // в кутия: дропът е вързан с конектор на изхода на сплитера
  sens: -28,                                    // чувствителност на ONT (клас B+)
  warnDb: 2.5,                                  // разлика от очакваното, над която се показва предупреждение
  split: {                                      // сплитери (PLC): типично, най-лошо
    '2': [3.6, 4.0], '4': [7.0, 7.4], '8': [10.2, 10.7], '16': [13.4, 13.9], '32': [16.6, 17.3], '64': [20.0, 20.8],
  },
};

const REPAIR_KINDS = {
  splice: { label: 'Заварка', sub: 'сплайс с машина' },
  mech:   { label: 'Механична снадка', sub: 'без машина' },
  fast:   { label: 'Два бързи конектора и адаптер', sub: 'фаст конектори + снадка' },
  conn:   { label: 'Конектори с адаптер', sub: 'готови пачове' },
  other:  { label: 'Друго', sub: 'затихването се пише ръчно' },
};

const Optics = (() => {

  function field(label, input, hint) {
    return h('div', { class: 'field' }, h('label', null, label), input, hint ? h('div', { class: 'hint' }, hint) : null);
  }

  function num(v) {
    if (v == null || v === '') return NaN;
    return parseFloat(String(v).replace(',', '.').replace(/[^\d.+-]/g, ''));
  }
  const r1 = (x) => Math.round(x * 10) / 10;

  /** Настройките (общи за екипа), допълнени със стойностите по подразбиране */
  function conf() {
    const saved = Store.config().raw.optics || {};
    const c = JSON.parse(JSON.stringify(OPTICS_DEFAULTS));
    for (const k of Object.keys(saved)) {
      if (k === 'km' || k === 'split') Object.assign(c[k], saved[k] || {});
      else c[k] = saved[k];
    }
    return c;
  }

  function pair(v) {
    if (Array.isArray(v)) return [num(v[0]) || 0, num(v[1]) || num(v[0]) || 0];
    const x = num(v) || 0;
    return [x, x];
  }

  /** Мощност на PON порт: отделна за порта или общата на OLT */
  function oltTx(olt, port) {
    if (!olt) return NaN;
    const per = olt.portTx && port != null ? num(olt.portTx[port]) : NaN;
    return !isNaN(per) ? per : num(olt.tx);
  }

  function splitLoss(sp, p, cfg) {
    const r = Model.ratioDef(sp);
    if (r.pct) {
      const pct = r.pct[(p || 1) - 1] || r.pct[0];
      const base = -10 * Math.log10(pct / 100);
      return [base + 0.3, base + 0.6];
    }
    return pair(cfg.split[r.v] || [r.loss, r.loss]);
  }

  function repairLoss(r, cfg) {
    const own = num(r.loss);
    if (!isNaN(own)) return [own, own];     // измерено (напр. с рефлектометър) или ръчно
    if (r.kind === 'other') return [0, 0];
    return pair(cfg[r.kind] || 0);
  }

  function repairsOn(cable, fiber) {
    return (cable && cable.repairs || []).filter(r => !r.fibers || r.fibers === 'all' ||
      (Array.isArray(r.fibers) && r.fibers.map(Number).includes(Number(fiber))));
  }

  /**
   * Сметката по пътя до OLT (резултатът от Model.traceUp).
   * Връща { typ, max, tx, rxTyp, rxMax, items:[{key,label,n,typ,max}], km }
   */
  function budget(tr) {
    const cfg = conf();
    const kmLoss = num(cfg.km[cfg.wl]) || 0.25;
    const acc = new Map();
    const add = (key, label, n, lossPair) => {
      if (!n) return;
      const cur = acc.get(key) || { key, label, n: 0, typ: 0, max: 0 };
      cur.n += n;
      cur.typ += lossPair[0] * n;
      cur.max += lossPair[1] * n;
      acc.set(key, cur);
    };
    const addSplit = (x) => {
      const l = splitLoss(x.sp, x.p, cfg);
      add('sp:' + Model.ratioDef(x.sp).label, 'Сплитер ' + Model.ratioDef(x.sp).label, 1, l);
    };
    const splice = pair(cfg.splice), conn = pair(cfg.conn);
    let len = 0;
    const start = tr.chain[0] && tr.chain[0].node;
    if (start && start.type === 'client') add('conn', 'Конекторни връзки', Number(cfg.ontConn) || 0, conn);
    if (tr.chain[0]) (tr.chain[0].sps || []).forEach(addSplit);

    for (let i = 1; i < tr.chain.length; i++) {
      const st = tr.chain[i];
      if (st.cable) {
        len += Model.cableLength(st.cable);
        for (const r of repairsOn(st.cable, st.fiber)) {
          const k = REPAIR_KINDS[r.kind] ? r.kind : 'other';
          add('rep:' + k, (REPAIR_KINDS[k].label) + ' (ремонт)', 1, repairLoss(r, cfg));
        }
        continue;
      }
      const node = st.node;
      if (!node) continue;
      if (node.type === 'olt') { add('conn', 'Конекторни връзки', Number(cfg.oltConn) || 0, conn); continue; }
      const sps = st.sps || [];
      if (sps.length) {
        sps.forEach(addSplit);
        add('splice', 'Заварки', sps.length, splice);              // входът на всеки сплитер
        if (node.type === 'box' && Number(cfg.boxConn)) add('conn', 'Конекторни връзки', Number(cfg.boxConn), conn);
        else add('splice', 'Заварки', 1, splice);                  // изходът към кабела
      } else if (st.inFiber && node.type === 'odf') {
        add('conn', 'Конекторни връзки', 1, conn);
      } else {
        add('splice', 'Заварки', 1, splice);                        // преминава през муфа/шкаф
      }
    }
    if (len) add('fiber', `Влакно ${fmtLen(len)} при ${cfg.wl} nm (${fmtNum(kmLoss, 2)} dB/км)`, 1, [len / 1000 * kmLoss, len / 1000 * kmLoss]);

    const items = Array.from(acc.values()).sort((a, b) => b.max - a.max);
    let typ = 0, max = 0;
    items.forEach(it => { typ += it.typ; max += it.max; });
    const tx = oltTx(tr.olt, tr.oltPort);
    return { typ, max, tx, rxTyp: tx - typ, rxMax: tx - max, items, km: len / 1000, cfg };
  }

  // ------------------------------------------------------------ измерено ниво
  function measured(n) {
    if (!n) return null;
    if (n.rx && n.rx.v !== '' && n.rx.v != null && !isNaN(num(n.rx.v))) return { v: num(n.rx.v), at: n.rx.at || null, by: n.rx.by || '' };
    const old = num((n.f || {})['Сигнал (dBm)']);
    return isNaN(old) ? null : { v: old, at: null, by: '', old: true };
  }

  /** Сравнение на измереното с очакваното */
  function verdict(b, m) {
    if (!b || !m || isNaN(b.tx)) return null;
    const cfg = b.cfg;
    const lo = b.rxMax, hi = b.rxTyp, w = num(cfg.warnDb) || 2.5;
    if (m.v < num(cfg.sens)) return { cls: 'bad', diff: m.v - lo, text: `Под чувствителността на ONT (${fmtNum(num(cfg.sens), 1)} dBm). Връзката ще е нестабилна.` };
    if (m.v < lo - w) return { cls: 'bad', diff: m.v - lo, text: `С ${fmtNum(lo - m.v, 1)} dB по-слабо от най-лошия очакван случай. Нещо по пътя губи — конектор, снадка, огънат кабел.` };
    if (m.v < lo) return { cls: 'warn', diff: m.v - lo, text: `Малко под очакваното (с ${fmtNum(lo - m.v, 1)} dB).` };
    if (m.v > hi + w) return { cls: 'warn', diff: m.v - hi, text: `С ${fmtNum(m.v - hi, 1)} dB по-силно от очакваното — проверете данните: дължини, сплитери, мощност на порта.` };
    return { cls: 'ok', diff: 0, text: 'В очаквания диапазон.' };
  }

  function rangeText(b) {
    if (isNaN(b.tx)) return `затихване ${fmtNum(b.typ, 1)} … ${fmtNum(b.max, 1)} dB`;
    return `${fmtNum(b.rxTyp, 1)} … ${fmtNum(b.rxMax, 1)} dBm`;
  }

  // ------------------------------------------------------------ за панела на обекта
  function section(n, tr) {
    const b = tr.budget || budget(tr);
    const wrap = h('div', { class: 'optics' });
    const where = n.type === 'client' ? 'при клиента' : 'на входа';
    if (isNaN(b.tx)) {
      wrap.appendChild(h('div', { class: 'opt-main' },
        h('div', { class: 'opt-l' }, 'Затихване до OLT'),
        h('div', { class: 'opt-v' }, `${fmtNum(b.typ, 1)} … ${fmtNum(b.max, 1)} dB`),
        h('div', { class: 'hint' }, tr.olt ? 'Въведете мощността на PON порта в OLT, за да се смята и нивото.' : '')));
    } else {
      wrap.appendChild(h('div', { class: 'opt-main' },
        h('div', { class: 'opt-l' }, `Очаквано ниво ${where}`),
        h('div', { class: 'opt-v' }, rangeText(b)),
        h('div', { class: 'hint' }, `типично … най-лошо · порт ${fmtNum(b.tx, 1)} dBm · затихване ${fmtNum(b.typ, 1)} … ${fmtNum(b.max, 1)} dB`)));
    }
    if (n.type === 'client') {
      const m = measured(n);
      if (m) {
        const v = verdict(b, m);
        wrap.appendChild(h('div', { class: 'opt-meas ' + (v ? v.cls : '') },
          h('div', { class: 'opt-l' }, 'Измерено' + (m.at ? ' на ' + fmtDate(m.at).slice(0, 10) : '') + (m.by ? ' · ' + m.by : '')),
          h('div', { class: 'opt-v' }, `${fmtNum(m.v, 1)} dBm`),
          v ? h('div', { class: 'opt-verdict' }, v.text) : null));
      }
    }
    // как е сметнато
    const det = h('details', { class: 'opt-det' }, h('summary', null, 'Как е сметнато'));
    const tbl = h('table', { class: 'opt-tbl' },
      h('tr', null, h('th', null, ''), h('th', null, 'бр.'), h('th', null, 'типично'), h('th', null, 'най-лошо')));
    b.items.forEach(it => tbl.appendChild(h('tr', null,
      h('td', null, it.label), h('td', null, it.key === 'fiber' ? '' : String(it.n)), h('td', null, fmtNum(it.typ, 2)), h('td', null, fmtNum(it.max, 2)))));
    tbl.appendChild(h('tr', { class: 'sum' }, h('td', null, 'Общо, dB'), h('td', null, ''), h('td', null, fmtNum(b.typ, 2)), h('td', null, fmtNum(b.max, 2))));
    det.appendChild(tbl);
    det.appendChild(h('div', { class: 'hint' }, 'Стойностите се сменят от Настройки → Оптичен бюджет.' + (tr.complete ? '' : ' Пътят е непълен — сметката е приблизителна.')));
    wrap.appendChild(det);
    return wrap;
  }

  /** Кутия/муфа: кои клиенти след нея са със слаб сигнал и къде е вероятно проблемът */
  function diagnosis(n) {
    const clients = Model.downstreamClients(n.id);
    const rows = [];
    for (const c of clients) {
      const m = measured(c);
      if (!m) continue;
      const tr = Model.traceUp(c.id);
      const v = verdict(tr.budget, m);
      if (v) rows.push({ c, m, v });
    }
    if (!rows.length) return null;
    const bad = rows.filter(r => r.v.cls === 'bad');
    const sec = h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, `Измерени нива след ${Model.nodeLabel(n)} (${rows.length} от ${clients.length})`));
    let msg, cls;
    if (!bad.length) { msg = 'Всички измерени нива са в норма.'; cls = 'ok'; }
    else if (bad.length === 1 && rows.length >= 2) {
      msg = `Само ${Model.nodeLabel(bad[0].c)} е със слаб сигнал — проблемът е вероятно в неговия дроп или конектор.`; cls = 'warn';
    } else if (bad.length >= 2 && bad.length / rows.length >= 0.6) {
      msg = `${bad.length} от ${rows.length} клиента са със слаб сигнал — проблемът е вероятно преди тях: в сплитера или в кабела към ${Model.nodeLabel(n)}.`; cls = 'bad';
    } else {
      msg = `${bad.length} от ${rows.length} клиента са със слаб сигнал. Проверете ги поотделно.`; cls = 'warn';
    }
    sec.appendChild(h('div', { class: 'alert ' + (cls === 'ok' ? 'ok' : cls === 'bad' ? 'err' : '') }, h('span', { class: 'grow' }, msg)));
    const ul = h('ul', { class: 'list' });
    rows.sort((a, b) => a.v.diff - b.v.diff).slice(0, 30).forEach(r => {
      ul.appendChild(h('li', { class: 'li', onclick: () => Panels.openNode(r.c.id) },
        h('span', { class: 'opt-dot ' + r.v.cls }),
        h('div', { class: 'grow' }, h('div', { class: 't1' }, Model.nodeLabel(r.c)),
          h('div', { class: 't2' }, `${fmtNum(r.m.v, 1)} dBm · ${r.v.cls === 'ok' ? 'в норма' : r.v.text.split('.')[0]}`)),
        h('span', { class: 'arrow' }, '›')));
    });
    sec.appendChild(ul);
    return sec;
  }

  // ------------------------------------------------------------ снадки и ремонти по кабела
  function repairsSection(c) {
    const list = c.repairs || [];
    const sec = h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, h('span', { class: 'grow' }, `Снадки и ремонти (${list.length})`),
      h('button', { class: 'btn small ghost', html: ICONS.plus + ' Добави', onclick: () => editRepair(c.id) })));
    if (!list.length) {
      sec.appendChild(h('div', { class: 'hint' }, 'Ако кабелът е бил скъсан и е снаждан — запишете го тук. Затихването се добавя към сметката на сигнала.'));
      return sec;
    }
    const cfg = conf();
    const ul = h('ul', { class: 'list' });
    list.slice().sort((a, b) => (b.date || 0) - (a.date || 0)).forEach(r => {
      const k = REPAIR_KINDS[r.kind] || REPAIR_KINDS.other;
      const l = repairLoss(r, cfg);
      ul.appendChild(h('li', { class: 'li', onclick: () => editRepair(c.id, r.id) },
        h('span', { class: 'rep-ic', html: ICONS.repair }),
        h('div', { class: 'grow' },
          h('div', { class: 't1' }, k.label),
          h('div', { class: 't2' }, [r.date ? fmtDate(r.date).slice(0, 10) : '', r.by, fibersText(r, c), l[0] === l[1] ? `${fmtNum(l[0], 2)} dB` : `${fmtNum(l[0], 2)}–${fmtNum(l[1], 2)} dB`, r.note].filter(Boolean).join(' · '))),
        (r.photos || []).length ? h('span', { class: 'hint' }, '📷') : null,
        h('span', { class: 'arrow' }, '›')));
    });
    sec.appendChild(ul);
    return sec;
  }

  function fibersText(r, c) {
    if ((Number(c.fibers) || 1) === 1) return '';
    if (!r.fibers || r.fibers === 'all') return 'всички влакна';
    return 'влакна ' + r.fibers.join(', ');
  }

  async function editRepair(cableId, repairId) {
    const c0 = Store.get(cableId);
    if (!c0) return;
    const cur = repairId ? (c0.repairs || []).find(r => r.id === repairId) : null;
    const r = cur ? JSON.parse(JSON.stringify(cur)) : { id: uid('r'), kind: 'splice', date: Date.now(), by: Settings.get('userName') || '', fibers: 'all', photos: [] };
    if (!cur) {
      const kind = await chooseDialog('Какво е направено?', Object.entries(REPAIR_KINDS).map(([k, v]) => ({ label: v.label, sub: v.sub, value: k })));
      if (!kind) return;
      r.kind = kind;
      // мястото — по подразбиране средата на кабела
      const pts = Model.cablePoints(c0);
      const mid = pts ? midPoint(pts) : null;
      UI.closeSheet();
      const at = await MapView.placeMode({ at: mid, title: 'Къде е снадката? Преместете картата така, че кръстчето да е на мястото.' });
      if (!at) { Panels.openCable(cableId); return; }
      r.lat = at.lat; r.lng = at.lng;
    }
    const n = Math.max(1, Number(c0.fibers) || 1);
    let page;
    const kindSel = h('select', null, Object.entries(REPAIR_KINDS).map(([k, v]) => h('option', { value: k, selected: r.kind === k }, v.label)));
    const date = h('input', { type: 'date', value: r.date ? new Date(r.date - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) : '' });
    const by = h('input', { type: 'text', value: r.by || '' });
    const loss = h('input', { type: 'text', inputmode: 'decimal', value: r.loss != null ? r.loss : '', placeholder: 'по подразбиране от настройките' });
    const note = h('textarea', { rows: 3 }, r.note || '');
    const fib = h('input', { type: 'text', value: Array.isArray(r.fibers) ? r.fibers.join(', ') : '', placeholder: 'всички' });
    const body = () => h('div', null,
      h('div', { class: 'card' },
        field('Какво е направено', kindSel),
        h('div', { class: 'row' }, field('Дата', date), field('Кой', by)),
        n > 1 ? field('Кои влакна', fib, 'Празно = всички. Или номера, напр. 1, 2, 5') : null,
        field('Затихване, dB (по желание)', loss, 'Ако сте го мерили. Иначе се взима типичното от настройките.'),
        field('Бележка', note)),
      h('div', { class: 'card' },
        h('div', { class: 'btns' },
          h('button', { class: 'btn', html: ICONS.gps + ' Покажи на картата', onclick: () => { page.close(true); UI.closeAllPages(); MapView.flyTo(r.lat, r.lng, 19); } }),
          h('button', { class: 'btn', html: ICONS.move + ' Премести', onclick: async () => {
            page.hide(true);
            const at = await MapView.placeMode({ at: { lat: r.lat, lng: r.lng }, title: 'Новото място на снадката' });
            page.hide(false);
            if (at) { r.lat = at.lat; r.lng = at.lng; toast('Мястото е сменено — запазете'); }
          } }),
          cur ? h('button', { class: 'btn danger', html: ICONS.del + ' Изтрий', onclick: async () => {
            if (!(await confirmDialog('Да се изтрие ли записът за снадката?', 'Изтрий', true))) return;
            const c = JSON.parse(JSON.stringify(Store.get(cableId)));
            c.repairs = (c.repairs || []).filter(x => x.id !== r.id);
            Store.save(c);
            page.close(true);
            Panels.openCable(cableId);
          } }) : null)));
    page = UI.openPage({
      title: cur ? 'Снадка / ремонт' : 'Нова снадка / ремонт',
      body,
      foot: h('div', { class: 'page-foot' },
        h('button', { class: 'btn', onclick: () => page.close() }, 'Отказ'),
        h('button', { class: 'btn primary', html: ICONS.check + ' Запази', onclick: () => {
          r.kind = kindSel.value;
          r.date = date.value ? new Date(date.value + 'T12:00:00').getTime() : null;
          r.by = by.value.trim();
          const lv = loss.value.trim();
          if (lv === '') delete r.loss; else r.loss = lv;
          r.note = note.value.trim();
          const fl = fib.value.split(/[,; ]+/).map(Number).filter(x => x >= 1 && x <= n);
          r.fibers = fl.length ? Array.from(new Set(fl)).sort((a, b) => a - b) : 'all';
          const c = JSON.parse(JSON.stringify(Store.get(cableId)));
          c.repairs = (c.repairs || []).filter(x => x.id !== r.id);
          c.repairs.push(r);
          Store.save(c);
          page.close(true);
          Panels.openCable(cableId);
          toast('Запазено ✓');
        } })),
    });
  }

  function midPoint(pts) {
    let total = 0;
    const seg = [];
    for (let i = 1; i < pts.length; i++) { const d = distance(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]); seg.push(d); total += d; }
    let half = total / 2;
    for (let i = 0; i < seg.length; i++) {
      if (half <= seg[i] && seg[i] > 0) {
        const t = half / seg[i];
        return { lat: pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, lng: pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t };
      }
      half -= seg[i];
    }
    return { lat: pts[0][0], lng: pts[0][1] };
  }

  // ------------------------------------------------------------ измерено ниво (във формата на клиента)
  function rxField(node) {
    const m = measured(node);
    const inp = h('input', { type: 'text', inputmode: 'decimal', value: m ? String(m.v).replace('.', ',') : '', placeholder: 'напр. -19,5' });
    inp.dataset.rx = '1';
    const hint = m && m.at ? `Последно мерено на ${fmtDate(m.at).slice(0, 10)}${m.by ? ' от ' + m.by : ''}.` : 'Каквото показва ONT или измервателният уред. Датата се записва сама.';
    return field('Измерено ниво (dBm)', inp, hint);
  }

  /** При запис на клиента: ако нивото е сменено — нова дата */
  function applyRx(root, node, existing) {
    const inp = $('[data-rx]', root);
    if (!inp) return;
    const raw = inp.value.trim();
    const v = num(raw);
    const before = measured(existing || {});
    if (raw === '') { delete node.rx; if (node.f) delete node.f['Сигнал (dBm)']; return; }
    if (isNaN(v)) return;
    const val = -Math.abs(v); // нивата при клиента винаги са отрицателни
    if (!before || Math.abs(before.v - val) > 0.001 || before.old) {
      node.rx = { v: val, at: Date.now(), by: Settings.get('userName') || '' };
      if (node.f) delete node.f['Сигнал (dBm)'];
    }
  }

  // ------------------------------------------------------------ настройки
  function settingsPage() {
    const c = conf();
    const inputs = {};
    const numIn = (key, val, sub) => {
      const i = h('input', { type: 'text', inputmode: 'decimal', value: String(val).replace('.', ',') });
      inputs[key + (sub != null ? ':' + sub : '')] = i;
      return i;
    };
    const pairRow = (label, key, hint) => h('div', null,
      h('div', { class: 'row' }, field(label + ' — типично', numIn(key, c[key][0], 0)), field('най-лошо', numIn(key, c[key][1], 1))),
      hint ? h('div', { class: 'hint', style: { marginTop: '-4px', marginBottom: '8px' } }, hint) : null);
    const wlSel = h('select', null, Object.keys(c.km).map(w => h('option', { value: w, selected: c.wl === w }, w + ' nm' + (w === '1490' ? ' (GPON към клиента)' : w === '1577' ? ' (XGS-PON)' : w === '1310' ? ' (от клиента към OLT)' : ''))));
    let page;
    const body = () => h('div', null,
      h('div', { class: 'card hint' }, 'Сигналът се смята два пъти — с типичните и с най-лошите стойности. Така се вижда диапазон, а не едно число. Настройките са общи за целия екип.'),
      h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Влакно'),
        field('Дължина на вълната', wlSel),
        h('div', { class: 'row' }, ...Object.keys(c.km).map(w => field(w + ' nm, dB/км', numIn('km', c.km[w], w))))),
      h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Връзки, dB'),
        pairRow('Заварка', 'splice'),
        pairRow('Механична снадка', 'mech'),
        pairRow('Конекторна връзка', 'conn', 'Два конектора с адаптер (SC/APC).'),
        pairRow('Бързи конектори', 'fast', 'Два бързи (фаст) конектора с адаптер.')),
      h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Конектори по пътя'),
        h('div', { class: 'row' },
          field('При OLT', numIn('oltConn', c.oltConn)),
          field('В кутията', numIn('boxConn', c.boxConn)),
          field('При клиента', numIn('ontConn', c.ontConn))),
        h('div', { class: 'hint' }, 'Колко конекторни връзки има на всяко място. „В кутията“ — дропът е с конектор на изхода на сплитера (0, ако е заварен). Заварките в муфите и на входа на сплитерите се броят сами.')),
      h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Сплитери, dB'),
        ...Object.keys(c.split).map(k => h('div', { class: 'row' },
          h('div', { style: { flex: '0 0 52px', paddingTop: '30px', fontWeight: 700 } }, '1:' + k),
          field('типично', numIn('split', c.split[k][0], k + ':0')), field('най-лошо', numIn('split', c.split[k][1], k + ':1')))),
        h('div', { class: 'hint' }, 'Несиметричните (напр. 30/70) се смятат по процентите.')),
      h('div', { class: 'card' }, h('div', { class: 'card-title' }, 'Предупреждения'),
        h('div', { class: 'row' },
          field('Чувствителност на ONT, dBm', numIn('sens', c.sens)),
          field('Разлика за тревога, dB', numIn('warnDb', c.warnDb))),
        h('div', { class: 'hint' }, 'Клас B+ е −28 dBm, C+ е −30 dBm. Ако измереното е по-слабо от най-лошия случай с повече от „разликата“, клиентът се оцветява в червено.')),
      h('div', { class: 'card' }, h('button', { class: 'btn block', onclick: async () => {
        if (!(await confirmDialog('Да се върнат ли стойностите по подразбиране?', 'Върни'))) return;
        Store.saveConfig({ optics: null });
        page.close(true);
        settingsPage();
      } }, 'Стойностите по подразбиране')));
    page = UI.openPage({
      title: 'Оптичен бюджет',
      body,
      foot: h('div', { class: 'page-foot' },
        h('button', { class: 'btn', onclick: () => page.close() }, 'Отказ'),
        h('button', { class: 'btn primary', html: ICONS.check + ' Запази', onclick: () => {
          const out = JSON.parse(JSON.stringify(c));
          out.wl = wlSel.value;
          for (const [k, inp] of Object.entries(inputs)) {
            const v = num(inp.value);
            if (isNaN(v)) continue;
            const p = k.split(':');
            if (p[0] === 'km') out.km[p[1]] = v;
            else if (p[0] === 'split') out.split[p[1]][Number(p[2])] = v;
            else if (p.length === 2) out[p[0]][Number(p[1])] = v;
            else out[p[0]] = v;
          }
          delete out.cfg;
          Store.saveConfig({ optics: out });
          page.close(true);
          toast('Запазено ✓');
        } })),
    });
  }

  return { conf, budget, measured, verdict, rangeText, section, diagnosis, repairsSection, editRepair, rxField, applyRx, settingsPage, oltTx, num, r1 };
})();
