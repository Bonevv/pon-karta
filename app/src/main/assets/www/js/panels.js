'use strict';
/* Панели с информация: обект и кабел */

const Panels = (() => {

  function act(icon, label, onClick, cls) {
    return h('button', { class: 'act ' + (cls || ''), onclick: onClick },
      h('span', { class: 'ic', html: icon }), h('span', null, label));
  }

  function link(node, extra) {
    if (!node) return h('span', null, '(изтрит)');
    return h('a', { href: '#', class: 'hop-name', onclick: (e) => { e.preventDefault(); openNode(node.id, { fly: true }); } },
      Model.nodeLabel(node), extra ? h('small', null, ' ' + extra) : null);
  }

  function nodeLi(n, sub, onClick) {
    return h('li', { class: 'li', onclick: onClick || (() => openNode(n.id, { fly: true })) },
      h('span', { html: markerSvg(n.type) }),
      h('div', { class: 'grow' }, h('div', { class: 't1' }, Model.nodeLabel(n)), sub ? h('div', { class: 't2' }, sub) : null),
      h('span', { class: 'arrow' }, '›'));
  }

  function kvSection(n, fieldsList) {
    const rows = [];
    for (const k of fieldsList) {
      const v = (n.f || {})[k];
      if (v == null || String(v).trim() === '') continue;
      let val = String(v);
      let vEl;
      if (/телефон|тел\.|gsm/i.test(k)) {
        vEl = h('a', { href: 'tel:' + val.replace(/[^\d+]/g, ''), onclick: (e) => { e.preventDefault(); Native.open('tel:' + val.replace(/[^\d+]/g, '')); } }, val);
      } else vEl = val;
      rows.push(h('div', { class: 'k' }, k), h('div', { class: 'v' }, vEl));
    }
    // полета, които вече не са в настройките, но имат стойност
    for (const [k, v] of Object.entries(n.f || {})) {
      if (fieldsList.includes(k) || v == null || String(v).trim() === '') continue;
      if (k === 'Сигнал (dBm)' && n.type === 'client') continue;
      rows.push(h('div', { class: 'k' }, k), h('div', { class: 'v' }, String(v)));
    }
    if (!rows.length) return null;
    return h('div', { class: 'sec' }, h('div', { class: 'kv' }, rows));
  }

  function photosSection(n) {
    const ids = n.photos || [];
    if (!ids.length) return null;
    return h('div', { class: 'sec' },
      h('div', { class: 'sec-title' }, `Снимки (${ids.length})`),
      h('div', { class: 'photos' }, ids.map((id, i) => Photos.thumb(id, () => UI.viewPhotos(ids, i)))));
  }

  function metaLine(o) {
    const parts = [];
    if (o.createdAt) parts.push(`Добавен ${fmtDate(o.createdAt)}${o.createdBy ? ' от ' + o.createdBy : ''}`);
    if (o.updatedAt && o.updatedAt !== o.createdAt) parts.push(`променен ${fmtAgo(o.updatedAt)}${o.updatedBy ? ' от ' + o.updatedBy : ''}`);
    return parts.length ? h('div', { class: 'meta-line' }, parts.join(' · ')) : null;
  }

  // ------------------------------------------------------------ верига до OLT
  function traceSection(n, title) {
    const tr = Model.traceUp(n.id);
    if (tr.chain.length <= 1) return null;
    const chain = h('div', { class: 'chain' });
    for (const step of tr.chain) {
      if (step.node) {
        const cls = 'hop-node' + (step.node.type === 'olt' ? ' olt' : '') + (step.uncertain ? ' unc' : '');
        chain.appendChild(h('div', { class: 'hop' },
          h('div', { class: cls },
            step.node.id === n.id ? h('span', { class: 'hop-name' }, Model.nodeLabel(step.node), h('small', null, ' ' + Model.typeDef(step.node).label))
              : link(step.node, Model.typeDef(step.node).label),
            step.info.map(t => h('div', { class: 'hop-info' + (step.uncertain ? ' unc' : '') }, t)))));
      } else {
        const c = step.cable;
        const fib = step.fiber != null ? h('span', { html: Model.fiberDot(step.fiber, c.fibers) + esc(Model.fiberText(step.fiber, c.fibers)) }) : h('span', null, 'влакно ?');
        chain.appendChild(h('div', { class: 'hop' },
          h('div', { class: 'hop-cable' },
            h('a', { href: '#', onclick: (e) => { e.preventDefault(); openCable(c.id); } }, c.name || 'кабел'),
            ` · ${c.fibers || 1} вл. · `, fib, ` · ${fmtLen(Model.cableLength(c))}`)));
      }
    }
    const olt = tr.olt;
    const status = tr.complete
      ? h('div', { class: 'alert ok' }, h('span', { class: 'grow' }, `Пълен път до ${Model.nodeLabel(olt)}, PON порт ${tr.oltPort}`))
      : h('div', { class: 'alert' }, h('span', { class: 'grow' }, tr.olt ? 'Пътят е непълен — липсват данни за някои връзки (в оранжево).' : 'Пътят не стига до OLT — свържете горните обекти.'));
    return h('div', { class: 'sec' },
      h('div', { class: 'sec-title' }, h('span', { class: 'grow' }, title || 'Път до OLT'),
        h('button', { class: 'btn small ghost', html: ICONS.route + ' На картата', onclick: () => { MapView.highlight(tr); } })),
      chain, status, Optics.section(n, tr), h('div', { class: 'loss hint' }, `Общо ${fmtLen(tr.length)} оптика до OLT`));
  }

  // ------------------------------------------------------------ сплитери и портове
  function splittersSection(n) {
    const sps = n.splitters || [];
    if (!sps.length) return null;
    const ps = Model.portStats(n);
    const sec = h('div', { class: 'sec' },
      h('div', { class: 'sec-title' }, h('span', { class: 'grow' }, `Сплитери · свободни ${ps.free} от ${ps.total}`)));
    for (const sp of sps) {
      sec.appendChild(h('div', { class: 'sp-head' }, h('span', { class: 'grow' }, Model.splitterTitle(sp))));
      sec.appendChild(h('div', { class: 'sp-in' }, 'Вход: ' + Model.srcText(n, sp.in)));
      const grid = h('div', { class: 'ports' });
      for (let p = 1; p <= Model.splitterPorts(sp); p++) {
        const src = { t: 'sp', s: sp.id, p };
        const cons = Model.consumers(n, src);
        if (cons.length) {
          const c = cons[0];
          const target = c.kind === 'fiber' ? Store.get(c.cable.to) : null;
          grid.appendChild(h('button', {
            class: 'port used', onclick: () => {
              if (target) openNode(target.id, { fly: true });
            }
          }, h('b', null, `${p}`), h('span', null, target ? Model.nodeLabel(target) : Model.splitterTitle(c.splitter))));
        } else {
          grid.appendChild(h('button', {
            class: 'port', onclick: () => App.addFromNode(n, 'client', src)
          }, h('b', null, `${p}`), h('span', null, 'свободен +')));
        }
      }
      sec.appendChild(grid);
    }
    return sec;
  }

  function oltPortsSection(n) {
    const ports = n.ports || [];
    const sec = h('div', { class: 'sec' });
    const st = Model.oltPortStats(n);
    sec.appendChild(h('div', { class: 'sec-title' }, h('span', { class: 'grow' }, `PON портове · заети ${st.used} от ${st.total}`)));
    if (!ports.length) {
      sec.appendChild(h('div', { class: 'hint' }, 'Не са въведени портове. Натиснете „Редактирай“ и ги генерирайте.'));
      return sec;
    }
    const ul = h('ul', { class: 'list' });
    for (const p of ports) {
      const src = { t: 'olt', p };
      const cons = Model.consumers(n, src);
      const clients = cons.length ? Model.clientsOfSource(n, src) : [];
      const where = cons.map(c => c.kind === 'fiber' ? Model.nodeLabel(Store.get(c.cable.to)) : Model.splitterTitle(c.splitter)).join(', ');
      ul.appendChild(h('li', {
        class: 'li', onclick: () => clients.length ? showClientList(`Клиенти на PON порт ${p}`, clients) : App.addFromNode(n, null, src)
      },
        h('span', { class: 'tbadge', style: { background: cons.length ? '#6A1B9A' : '#9AA4B2' } }, 'PON'),
        h('div', { class: 'grow' }, h('div', { class: 't1' }, `Порт ${p}`),
          h('div', { class: 't2' }, cons.length ? `${where} · ${clients.length} клиента` : 'свободен — докоснете, за да свържете обект')),
        h('button', {
          class: 'btn small ghost', title: 'Мощност на порта', onclick: async (e) => {
            e.stopPropagation();
            const cur = (n.portTx || {})[p];
            const v = await promptDialog(`Мощност на порт ${p}, dBm`, cur != null ? String(cur) : (n.tx || ''), 'Запази', 'Ако е празно — важи общата за OLT.');
            if (v === null) return;
            const n2 = JSON.parse(JSON.stringify(Store.get(n.id)));
            n2.portTx = n2.portTx || {};
            const x = Optics.num(v);
            if (isNaN(x)) delete n2.portTx[p]; else n2.portTx[p] = x;
            Store.save(n2);
          }
        }, (n.portTx && n.portTx[p] != null ? fmtNum(n.portTx[p], 1) : (n.tx ? fmtNum(Optics.num(n.tx), 1) : '—')) + ' dBm'),
        h('span', { class: 'arrow' }, '›')));
    }
    sec.appendChild(ul);
    return sec;
  }

  function showClientList(title, clients) {
    UI.openPage({
      title,
      body: () => h('div', { class: 'card' },
        h('div', { class: 'hint' }, `${clients.length} клиента`),
        h('ul', { class: 'list' }, clients.map(c => {
          const fd = Store.config().fields.client;
          const sub = fd.slice(0, 2).map(k => (c.f || {})[k]).filter(Boolean).join(' · ');
          return nodeLi(c, sub, () => { UI.closeAllPages(); openNode(c.id, { fly: true }); });
        })))
    });
  }

  function feedSection(n) {
    const inc = Model.incoming(n.id);
    if (!inc.length) return null;
    const sec = h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, inc.length > 1 ? `Входящи кабели (${inc.length})` : 'Взима от'));
    for (const c of inc) {
      const from = Store.get(c.from);
      const f = Model.mainFiber(c);
      const src = Model.srcOf(c, f);
      sec.appendChild(h('div', { class: 'big-info', onclick: () => openCable(c.id) },
        h('div', { class: 'l1' }, Model.typeDef(from).label),
        h('div', { class: 'l2' }, Model.nodeLabel(from)),
        h('div', { class: 'l3' }, src ? Model.srcText(from, src) : 'Не е указано към какво е свързано в ' + Model.nodeLabel(from)),
        h('div', { class: 'l3', html: `${esc(c.name || 'кабел')} · ${c.fibers || 1} вл. · ${Model.fiberDot(f, c.fibers)}${esc(Model.fiberText(f, c.fibers))}` })));
    }
    return sec;
  }

  function outgoingSection(n) {
    const out = Model.outgoing(n.id);
    if (!out.length) return null;
    const nonClient = out.filter(c => { const t = Store.get(c.to); return t && t.type !== 'client'; });
    if (!nonClient.length) return null;
    const sec = h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, `Изходящи кабели (${nonClient.length})`));
    const ul = h('ul', { class: 'list' });
    for (const c of nonClient) {
      const to = Store.get(c.to);
      const used = Object.keys(c.map || {}).length;
      ul.appendChild(h('li', { class: 'li', onclick: () => openCable(c.id) },
        h('span', { html: markerSvg(to.type) }),
        h('div', { class: 'grow' }, h('div', { class: 't1' }, '→ ' + Model.nodeLabel(to)),
          h('div', { class: 't2' }, `${c.name || 'кабел'} · ${c.fibers || 1} вл. · свързани ${used} · ${fmtLen(Model.cableLength(c))}`)),
        h('span', { class: 'arrow' }, '›')));
    }
    sec.appendChild(ul);
    return sec;
  }

  function splicesSection(n) {
    // заварки (преминаващи влакна) в муфа/шкаф
    const rows = [];
    for (const c of Model.outgoing(n.id)) {
      for (const [f, s] of Object.entries(c.map || {})) {
        if (s && s.t === 'f') {
          const ci = Store.get(s.c);
          rows.push({ inC: ci, inF: s.f, outC: c, outF: Number(f) });
        }
      }
    }
    if (!rows.length) return null;
    const sec = h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, `Заварки (${rows.length})`));
    const ul = h('ul', { class: 'list' });
    rows.slice(0, 60).forEach(r => {
      ul.appendChild(h('li', { class: 'li', onclick: () => openCable(r.outC.id) },
        h('div', { class: 'grow' },
          h('div', { class: 't1', html: `${Model.fiberDot(r.inF, r.inC && r.inC.fibers)}${r.inF} от ${esc(r.inC ? Model.nodeLabel(Store.get(r.inC.from)) : '?')}  →  ${Model.fiberDot(r.outF, r.outC.fibers)}${r.outF} към ${esc(Model.nodeLabel(Store.get(r.outC.to)))}` }))));
    });
    sec.appendChild(ul);
    if (rows.length > 60) sec.appendChild(h('div', { class: 'hint' }, `… и още ${rows.length - 60}`));
    return sec;
  }

  function downstreamSection(n) {
    const list = Model.downstreamClients(n.id);
    if (!list.length) {
      if (n.type === 'client' || !Model.isNet(n)) return null;
      return h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, 'Клиенти'), h('div', { class: 'hint' }, 'Още няма свързани клиенти.'));
    }
    const sec = h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, h('span', { class: 'grow' }, `Клиенти след този обект (${list.length})`)));
    const ul = h('ul', { class: 'list' });
    const fd = Store.config().fields.client;
    const show = list.slice(0, 8);
    for (const c of show) {
      const feed = Model.feedCable(c);
      const from = feed ? Store.get(feed.from) : null;
      const src = feed ? Model.srcOf(feed, Model.mainFiber(feed)) : null;
      const sub = [from && from.id !== n.id ? Model.nodeLabel(from) : null, src && src.t === 'sp' ? Model.srcText(from, src) : null,
        (c.f || {})[fd[0]]].filter(Boolean).join(' · ');
      ul.appendChild(nodeLi(c, sub));
    }
    sec.appendChild(ul);
    if (list.length > show.length) {
      sec.appendChild(h('button', { class: 'btn block more-btn', onclick: () => showClientList(`Клиенти след ${Model.nodeLabel(n)}`, list) }, `Покажи всички ${list.length}`));
    }
    return sec;
  }

  // ------------------------------------------------------------ панел на обект
  function openNode(id, opts) {
    const n0 = Store.get(id);
    if (!n0) return;
    MapView.select(id);
    MapView.clearHighlight();
    UI.openSheet(() => renderNode(id), {
      kind: 'node', id,
      exists: () => !!Store.get(id),
      onClose: () => { MapView.select(null); MapView.clearHighlight(); },
    });
    if (opts && opts.fly) MapView.showNode(id);
    else MapView.ensureVisible(n0.lat, n0.lng);
  }

  function renderNode(id) {
    const n = Store.get(id);
    const t = Model.typeDef(n);
    const cfg = Store.config();
    const body = h('div', { class: 'panel' });

    body.appendChild(h('div', { class: 'p-head' },
      h('div', { class: 'p-icon', html: markerSvg(n.type) }),
      h('div', { class: 'p-title' }, h('div', { class: 'p-name' }, Model.nodeLabel(n)), h('div', { class: 'p-type' }, t.label, statusChip(n))),
      h('button', { class: 'icon-btn p-close', html: ICONS.close, 'aria-label': 'Затвори', onclick: () => UI.closeSheet() })));

    const actions = h('div', { class: 'p-actions' },
      act(ICONS.edit, 'Редактирай', () => Forms.editNode(n.id), 'primary'),
      act(ICONS.nav, 'Навигация', () => Native.open(`https://www.google.com/maps/dir/?api=1&destination=${n.lat},${n.lng}`)),
      Model.isNet(n) && n.type !== 'client' && n.type !== 'olt' ? act(ICONS.plus, 'Нов клиент', () => App.addFromNode(n, 'client')) : null,
      Model.isNet(n) && n.type !== 'client' ? act(ICONS.cable, 'Нов обект след', () => App.addFromNode(n, null)) : null,
      act(ICONS.camera, 'Снимка', () => Forms.quickPhoto(n.id)),
      act(ICONS.share, 'Сподели', () => Native.share(Model.nodeLabel(n),
        `${t.label} ${Model.nodeLabel(n)}\nhttps://www.google.com/maps/search/?api=1&query=${n.lat.toFixed(6)},${n.lng.toFixed(6)}`)),
      act(ICONS.print, 'Печат', () => printNode(n.id)),
      act(ICONS.move, 'Премести', () => Forms.moveNode(n.id)),
      Model.isNet(n) ? act(ICONS.link, 'Кабел към…', () => Forms.newCableFrom(n.id)) : null,
      Model.isNet(n) && n.type !== 'client' && (Model.incoming(n.id).length || Model.outgoing(n.id).length) ? act(ICONS.list, 'Схема', () => SpliceDiagram.open(n.id)) : null,
      Model.isNet(n) && n.type !== 'client' ? act(ICONS.alert, 'Авария', () => Outage.fromNode(n.id)) : null,
      act(ICONS.del, 'Изтрий', () => Forms.deleteNode(n.id), 'danger'));
    body.appendChild(actions);

    if (Model.isNet(n) && !Model.isConnected(n)) {
      body.appendChild(h('div', { class: 'alert' }, h('span', { class: 'grow' }, 'Не е указано откъде взима сигнал.'),
        h('button', { class: 'btn small primary', onclick: () => Forms.editNode(n.id, { focusFeed: true }) }, 'Свържи')));
    }

    if (n.type === 'client') {
      body.appendChild(feedSection(n) || h('div'));
      body.appendChild(kvSection(n, cfg.fields.client) || h('div'));
      body.appendChild(photosSection(n) || h('div'));
      body.appendChild(traceSection(n) || h('div'));
    } else if (n.type === 'olt') {
      body.appendChild(kvSection(n, cfg.fields.olt) || h('div'));
      if (n.tx) body.appendChild(h('div', { class: 'hint' }, `Мощност на PON портовете: ${n.tx} dBm (за отделен порт — докоснете „dBm“ до него)`));
      body.appendChild(photosSection(n) || h('div'));
      body.appendChild(oltPortsSection(n));
      body.appendChild(outgoingSection(n) || h('div'));
      body.appendChild(downstreamSection(n) || h('div'));
    } else if (Model.isNet(n)) {
      body.appendChild(kvSection(n, cfg.fields[n.type] || []) || h('div'));
      body.appendChild(photosSection(n) || h('div'));
      body.appendChild(splittersSection(n) || h('div'));
      body.appendChild(feedSection(n) || h('div'));
      body.appendChild(traceSection(n) || h('div'));
      body.appendChild(Optics.diagnosis(n) || h('div'));
      body.appendChild(outgoingSection(n) || h('div'));
      body.appendChild(splicesSection(n) || h('div'));
      body.appendChild(downstreamSection(n) || h('div'));
    } else {
      body.appendChild(kvSection(n, cfg.fields[n.type] || []) || h('div'));
      body.appendChild(photosSection(n) || h('div'));
      const near = Store.cables().filter(c => (c.path || []).some(p => Math.abs(p[0] - n.lat) < 1e-7 && Math.abs(p[1] - n.lng) < 1e-7));
      if (near.length) {
        const sec = h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, `Кабели през този обект (${near.length})`));
        const ul = h('ul', { class: 'list' });
        near.forEach(c => ul.appendChild(h('li', { class: 'li', onclick: () => openCable(c.id) },
          h('div', { class: 'grow' }, h('div', { class: 't1' }, Model.cableTitle(c)), h('div', { class: 't2' }, fibersTxt(c.fibers))), h('span', { class: 'arrow' }, '›'))));
        sec.appendChild(ul);
        body.appendChild(sec);
      }
    }
    body.appendChild(h('div', { class: 'sec' },
      h('div', { class: 'hint' }, `Координати: ${n.lat.toFixed(6)}, ${n.lng.toFixed(6)}`),
      metaLine(n)));
    return body;
  }

  // ------------------------------------------------------------ панел на кабел
  function openCable(id) {
    const c0 = Store.get(id);
    if (!c0) return;
    MapView.select(null);
    MapView.highlightCables([c0]);
    UI.openSheet(() => renderCable(id), {
      kind: 'cable', id,
      exists: () => !!Store.get(id),
      onClose: () => MapView.clearHighlight(),
    });
  }

  function renderCable(id) {
    const c = Store.get(id);
    const from = Store.get(c.from), to = Store.get(c.to);
    const body = h('div', { class: 'panel' });
    body.appendChild(h('div', { class: 'p-head' },
      h('div', { class: 'p-icon', html: ICONS.cable, style: { color: '#1565C0' } }),
      h('div', { class: 'p-title' }, h('div', { class: 'p-name' }, c.name || 'Кабел'),
        h('div', { class: 'p-type' }, `${fibersTxt(c.fibers)} · ${fmtLen(Model.cableLength(c))}${c.len ? '' : ' (по картата)'}`, statusChip(c))),
      h('button', { class: 'icon-btn p-close', html: ICONS.close, onclick: () => UI.closeSheet() })));

    body.appendChild(h('div', { class: 'p-actions' },
      act(ICONS.edit, 'Редактирай', () => Forms.editCable(c.id), 'primary'),
      act(ICONS.list, 'Влакна', () => Forms.fiberTable(c.id)),
      act(ICONS.route, 'Трасе', () => Forms.drawRoute(c.id)),
      act(ICONS.alert, 'Авария', () => Outage.open({ t: 'cable', id: c.id })),
      act(ICONS.del, 'Изтрий', () => Forms.deleteCable(c.id), 'danger')));

    body.appendChild(h('div', { class: 'sec' },
      h('div', { class: 'kv' },
        h('div', { class: 'k' }, 'От'), h('div', { class: 'v' }, link(from, Model.typeDef(from).label)),
        h('div', { class: 'k' }, 'До'), h('div', { class: 'v' }, link(to, Model.typeDef(to).label)),
        h('div', { class: 'k' }, 'Дължина'), h('div', { class: 'v' }, c.len ? `${c.len} м (въведена), по картата ${fmtLen(Model.cableGeoLength(c))}` : fmtLen(Model.cableGeoLength(c)) + ' (по картата)')
      )));
    const kv = kvSection(c, Store.config().fields.cable);
    if (kv) body.appendChild(kv);

    // използвани влакна
    const mapped = Object.entries(c.map || {}).map(([f, s]) => ({ f: Number(f), s })).sort((a, b) => a.f - b.f);
    const sec = h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, h('span', { class: 'grow' }, `Свързани влакна (${mapped.length} от ${c.fibers || 1})`),
      h('button', { class: 'btn small ghost', onclick: () => Forms.fiberTable(c.id) }, 'Всички')));
    if (!mapped.length) sec.appendChild(h('div', { class: 'hint' }, 'Не е указано кои влакна се използват.'));
    const ul = h('ul', { class: 'list' });
    for (const m of mapped.slice(0, 24)) {
      const usedAt = to ? Model.consumers(to, { t: 'f', c: c.id, f: m.f }) : [];
      const toTxt = to && to.type === 'client' ? 'към ONT' : usedAt.length ? usedAt.map(Model.consumerText).join(', ') : 'в ' + Model.nodeLabel(to) + ': не е свързано';
      ul.appendChild(h('li', { class: 'li', onclick: () => Forms.fiberTable(c.id) },
        h('div', { class: 'grow' },
          h('div', { class: 't1', html: Model.fiberDot(m.f, c.fibers) + esc(Model.fiberText(m.f, c.fibers)) }),
          h('div', { class: 't2' }, `от: ${Model.srcText(from, m.s)}  ·  ${toTxt}`))));
    }
    sec.appendChild(ul);
    body.appendChild(sec);

    body.appendChild(Optics.repairsSection(c));

    const aff = Model.cableAffected(c);
    const asec = h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, `При прекъсване остават без сигнал: ${aff.length} клиента`));
    if (aff.length) {
      const ul2 = h('ul', { class: 'list' });
      aff.slice(0, 6).forEach(cl => ul2.appendChild(nodeLi(cl, (cl.f || {})[Store.config().fields.client[0]] || '')));
      asec.appendChild(ul2);
      if (aff.length > 6) asec.appendChild(h('button', { class: 'btn block more-btn', onclick: () => showClientList('Засегнати клиенти', aff) }, `Покажи всички ${aff.length}`));
    }
    body.appendChild(asec);
    body.appendChild(h('div', { class: 'sec' }, metaLine(c)));
    return body;
  }

  /** Отпечатва картата на обекта: данни, сплитери, клиенти, път до OLT */
  function printNode(id) {
    const n = Store.get(id);
    if (!n) return;
    const body = renderNode(id);
    $$('.p-actions, .p-close, .btn', body).forEach(el => el.parentNode && el.parentNode.removeChild(el));
    // списъкът с клиенти се печата като таблица отдолу
    $$('.sec', body).forEach(sec => {
      const t = sec.querySelector('.sec-title');
      if (t && /^Клиенти след/.test(t.textContent) && sec.parentNode) sec.parentNode.removeChild(sec);
    });
    const clients = Model.downstreamClients(n.id);
    let extra = '';
    if (clients.length && n.type !== 'client') {
      const fd = Store.config().fields.client;
      extra = `<h2>Клиенти (${clients.length})</h2><table><thead><tr><th>№</th><th>Клиент</th><th>${esc(fd[0] || '')}</th><th>Взима от</th></tr></thead><tbody>` +
        clients.map((c, i) => {
          const feed = Model.feedCable(c);
          const from = feed ? Store.get(feed.from) : null;
          const src = feed ? Model.srcOf(feed, Model.mainFiber(feed)) : null;
          return `<tr><td>${i + 1}</td><td>${esc(c.name)}</td><td>${esc((c.f || {})[fd[0]] || '')}</td><td>${esc(from ? Model.nodeLabel(from) + (src ? ', ' + Model.srcText(from, src) : '') : '')}</td></tr>`;
        }).join('') + '</tbody></table>';
    }
    Printer.printHtml(`<div class="pr-meta">${esc(APP_NAME)} · ${esc(fmtDate(Date.now()))}</div>` + body.innerHTML + extra,
      `${Model.typeDef(n).label} ${Model.nodeLabel(n)}`);
  }

  return { openNode, openCable, showClientList, nodeLi, printNode };
})();
