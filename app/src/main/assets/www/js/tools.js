'use strict';
/* Допълнителни инструменти: кошче и други неща от менюто */

/* ---------------------------------------------------------------- кошче */
const Trash = (() => {

  /** Групи: нещата, изтрити заедно (обект + кабелите му) */
  function groups() {
    const by = new Map();
    for (const o of Store.trash()) {
      const k = o.batch || o.id;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(o);
    }
    const list = [];
    by.forEach((items, batch) => {
      // главният запис: обект, ако има; иначе кабел или район
      const main = items.find(o => o.kind === 'node') || items.find(o => o.kind === 'area') || items[0];
      const at = Math.max(...items.map(o => o.deletedAt || o.updatedAt || 0));
      // ако нещо от групата вече е върнато/създадено наново — показваме само останалото
      const named = items.find(o => o.batchLabel);
      list.push({ batch, items, main, at, by: main.deletedBy || main.updatedBy || '', label: named ? named.batchLabel : '' });
    });
    return list.sort((a, b) => b.at - a.at);
  }

  function title(o) {
    const t = o.trash || o;
    if (o.kind === 'node') return `${Model.nodeLabel(t)} · ${Model.typeDef(t).label}`;
    if (o.kind === 'cable') {
      const a = Store.getRaw(t.from), b = Store.getRaw(t.to);
      const name = (x) => x ? Model.nodeLabel(x.trash || x) : '?';
      return `Кабел ${name(a)} → ${name(b)}`;
    }
    if (o.kind === 'area') return `Район „${t.name}“`;
    return o.id;
  }

  function describe(g) {
    const cables = g.items.filter(o => o.kind === 'cable' && o !== g.main).length;
    const parts = [];
    if (g.label) {
      const nodes = g.items.filter(o => o.kind === 'node').length;
      parts.push(`${nodes} обекта`, `${g.items.length - nodes} кабела`);
    } else if (cables) parts.push(cables === 1 ? '+ 1 кабел' : `+ ${cables} кабела`);
    parts.push(fmtDate(g.at));
    if (g.by) parts.push(g.by);
    return parts.join(' · ');
  }

  /** Връщане на група. Кабел не се връща, ако някой от краищата му липсва. */
  function restoreGroup(g, quiet) {
    // първо обектите и районите, после кабелите
    const order = g.items.slice().sort((a, b) => (a.kind === 'cable') - (b.kind === 'cable'));
    let ok = 0, skipped = 0, focus = null;
    for (const o of order) {
      const cur = Store.getRaw(o.id);
      if (!cur || !cur.deleted || !cur.trash) continue;
      if (o.kind === 'cable') {
        const t = cur.trash;
        if (!Store.get(t.from) || !Store.get(t.to)) { skipped++; continue; }
      }
      const r = Store.restore(o.id);
      if (r) { ok++; if (!focus && r.kind === 'node') focus = r; }
    }
    if (!quiet) {
      let msg = ok === 1 ? 'Върнато' : `Върнати ${ok} записа`;
      if (skipped) msg += ` · ${skipped} кабела не са върнати (липсва обект в края им)`;
      toast(msg, skipped ? 'error' : '');
    }
    return { ok, skipped, focus };
  }

  /** Бутон „Върни“ веднага след изтриване */
  function undoToast(msg, batch) {
    toast(msg, '', {
      label: 'Върни', onClick: () => {
        const g = groups().find(x => x.batch === batch);
        if (!g) return;
        const r = restoreGroup(g);
        if (r.focus && !g.label) { MapView.showNode(r.focus.id); Panels.openNode(r.focus.id); }
      }
    });
  }

  function open() {
    const page = UI.openPage({
      title: 'Кошче',
      live: true,
      body: () => {
        const wrap = h('div');
        const list = groups();
        wrap.appendChild(h('div', { class: 'card hint' },
          `Тук стои всичко, изтрито през последните ${TRASH_DAYS} дни — от всички таблети. Обект се връща заедно с кабелите си. След ${TRASH_DAYS} дни изчезва само.`));
        if (!list.length) {
          wrap.appendChild(h('div', { class: 'card' }, h('p', null, 'Кошчето е празно.')));
          return wrap;
        }
        const card = h('div', { class: 'card' });
        const ul = h('ul', { class: 'list' });
        list.slice(0, 300).forEach(g => {
          const t = g.main.trash || g.main;
          ul.appendChild(h('li', { class: 'li trash-item' },
            g.label ? h('span', { html: ICONS.area, style: { color: '#D32F2F' } })
              : g.main.kind === 'node' ? h('span', { html: markerSvg(t.type) }) : h('span', { html: g.main.kind === 'area' ? ICONS.area : ICONS.route, style: { color: '#607D8B' } }),
            h('div', { class: 'grow' },
              h('div', { class: 't1' }, g.label || title(g.main)),
              h('div', { class: 't2' }, describe(g))),
            h('button', {
              class: 'btn small', onclick: () => {
                const r = restoreGroup(g);
                if (r.focus && !g.label) { page.close(true); UI.closeAllPages(); MapView.showNode(r.focus.id); Panels.openNode(r.focus.id); }
              }
            }, 'Върни')));
        });
        card.appendChild(ul);
        wrap.appendChild(card);
        if (list.length > 300) wrap.appendChild(h('div', { class: 'card hint' }, `Показани са последните 300 от ${list.length}.`));
        return wrap;
      }
    });
    return page;
  }

  return { open, groups, restoreGroup, undoToast, count: () => groups().length };
})();

/* ---------------------------------------------------------------- скенер за QR и баркодове */
const Scanner = (() => {
  const PREFIX = 'PONKARTA:';
  let seq = 0;
  const waiting = new Map();
  window.__scanDone = (id, value, err) => {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    if (err && err !== 'cancel') toast('Сканирането не стана: ' + err, 'error');
    w(value || null);
  };

  function hasNative() { return !!(window.AndroidBridge && window.AndroidBridge.scanCode); }

  /** Сканира код. Връща Promise<string|null>. Без скенер — поле за ръчно писане. */
  function scan(title) {
    if (hasNative()) {
      return new Promise(resolve => {
        const id = 's' + (++seq);
        waiting.set(id, resolve);
        window.AndroidBridge.scanCode(id);
      });
    }
    if ('BarcodeDetector' in window && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) return webScan(title);
    return promptDialog(title || 'Въведете кода', '', 'Готово', 'Тук няма камера за сканиране — напишете кода ръчно.');
  }

  /** Сканиране в браузъра (компютър с камера, телефон с Chrome) */
  function webScan(title) {
    return new Promise(async resolve => {
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); }
      catch (e) { resolve(await promptDialog(title || 'Въведете кода', '', 'Готово', 'Камерата не е достъпна — напишете кода ръчно.')); return; }
      const video = h('video', { autoplay: true, playsinline: true, muted: true, class: 'scan-video' });
      video.srcObject = stream;
      let done = false;
      const close = (v) => {
        if (done) return;
        done = true;
        stream.getTracks().forEach(t => t.stop());
        UI.popBack(back);
        wrap.remove();
        resolve(v);
      };
      const back = () => close(null);
      const wrap = h('div', { class: 'scan-wrap' },
        video, h('div', { class: 'scan-frame' }),
        h('div', { class: 'scan-title' }, title || 'Насочете камерата към кода'),
        h('button', { class: 'btn scan-cancel', onclick: () => close(null) }, 'Отказ'));
      document.body.appendChild(wrap);
      UI.pushBack(back);
      let det;
      try { det = new window.BarcodeDetector(); } catch (e) { close(null); return; }
      const loop = async () => {
        if (done) return;
        try {
          if (video.readyState >= 2) {
            const r = await det.detect(video);
            if (r && r.length) { close(r[0].rawValue); return; }
          }
        } catch (e) { /* следващ кадър */ }
        setTimeout(loop, 180);
      };
      loop();
    });
  }

  function codeFor(node) { return PREFIX + node.id; }

  /** Какво е сканирано: наш етикет, име на обект или сериен номер на ONT */
  function find(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    if (t.toUpperCase().startsWith(PREFIX)) {
      const n = Store.get(t.slice(PREFIX.length).trim());
      if (n) return n;
    }
    const low = t.toLowerCase();
    const nodes = Store.nodes();
    return nodes.find(n => (n.name || '').toLowerCase() === low) ||
      nodes.find(n => Object.entries(n.f || {}).some(([k, v]) => /сериен|serial|sn/i.test(k) && String(v).trim().toLowerCase() === low)) || null;
  }

  /** От менюто: сканира и отваря обекта */
  async function scanAndOpen() {
    const t = await scan('Сканирайте етикета на кутията или ONT');
    if (!t) return;
    const n = find(t);
    if (!n) { toast(`Няма обект с код „${t.length > 40 ? t.slice(0, 40) + '…' : t}“`, 'error'); return; }
    UI.closeAllPages();
    MapView.showNode(n.id);
    Panels.openNode(n.id);
  }

  return { scan, scanAndOpen, find, codeFor, hasNative, PREFIX };
})();

/* ---------------------------------------------------------------- QR етикети за печат */
const Labels = (() => {
  const SIZES = {
    s24: { label: '24 на лист (70 × 37 мм)', cols: 3, rows: 8, w: 70, h: 37.1, qr: 30 },
    s14: { label: '14 на лист (105 × 42 мм)', cols: 2, rows: 7, w: 105, h: 42.4, qr: 36 },
    s8:  { label: '8 на лист (105 × 74 мм)', cols: 2, rows: 4, w: 105, h: 74.25, qr: 56 },
  };

  function qrSvg(text, sizeMm) {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n + 4} ${n + 4}" style="width:${sizeMm}mm;height:${sizeMm}mm" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }

  function open(preset) {
    const st = Object.assign({ types: ['box', 'closure'], where: 'view', size: 's24', company: Settings.get('labelText') || '' }, preset || {});
    let page;
    const body = () => {
      const wrap = h('div');
      const card = h('div', { class: 'card' });
      card.appendChild(h('div', { class: 'hint', style: { marginBottom: '8px' } },
        'Етикет с QR код за всяка кутия/муфа. Залепя се на капака. Със „Сканирай QR“ от менюто отваряте обекта веднага, без търсене.'));
      card.appendChild(h('div', { class: 'card-title' }, 'Кои обекти'));
      const chips = h('div', { class: 'only-row' });
      TYPE_ORDER.filter(k => k !== 'client').forEach(k => {
        const on = st.types.includes(k);
        chips.appendChild(h('button', { class: 'area-chip' + (on ? ' filter' : ''), onclick: () => {
          st.types = on ? st.types.filter(x => x !== k) : st.types.concat(k);
          page.render();
        } }, TYPES[k].plural));
      });
      card.appendChild(chips);
      card.appendChild(h('div', { class: 'card-title' }, 'Къде'));
      const whereSel = h('select', null,
        h('option', { value: 'view', selected: st.where === 'view' }, 'Това, което се вижда на картата'),
        h('option', { value: 'all', selected: st.where === 'all' }, 'Цялата мрежа'),
        ...Store.areas().map(a => h('option', { value: 'a:' + a.id, selected: st.where === 'a:' + a.id }, a.name)));
      whereSel.addEventListener('change', () => { st.where = whereSel.value; page.render(); });
      card.appendChild(whereSel);
      card.appendChild(h('div', { class: 'card-title', style: { marginTop: '10px' } }, 'Размер'));
      const sizeSel = h('select', null, Object.entries(SIZES).map(([k, v]) => h('option', { value: k, selected: st.size === k }, v.label)));
      sizeSel.addEventListener('change', () => { st.size = sizeSel.value; });
      card.appendChild(sizeSel);
      const comp = h('input', { type: 'text', value: st.company, placeholder: 'напр. името на фирмата и телефон' });
      comp.addEventListener('input', () => { st.company = comp.value; Settings.set('labelText', comp.value); });
      card.appendChild(h('div', { class: 'field', style: { marginTop: '10px' } }, h('label', null, 'Текст отдолу (по желание)'), comp));
      wrap.appendChild(card);
      const list = pick(st);
      wrap.appendChild(h('div', { class: 'card' },
        h('div', { class: 't1', style: { marginBottom: '8px' } }, `${list.length} етикета · ${Math.ceil(list.length / (SIZES[st.size].cols * SIZES[st.size].rows)) || 0} листа A4`),
        h('button', { class: 'btn primary block', html: ICONS.print + ' Печат', disabled: !list.length || null, onclick: () => print(list, st) })));
      return wrap;
    };
    page = UI.openPage({ title: 'QR етикети', body });
  }

  function pick(st) {
    let box = null;
    if (st.where === 'view') { const b = MapView.bounds(); box = b; }
    else if (st.where.startsWith('a:')) { const a = Store.get(st.where.slice(2)); if (a) box = Areas.areaBox(a); }
    return Store.nodes().filter(n => st.types.includes(n.type) && (!box || Areas.inBox(n, box)))
      .sort((a, b) => cmpName(a.name, b.name));
  }

  function print(list, st) {
    const S = SIZES[st.size];
    const per = S.cols * S.rows;
    let html = '';
    for (let i = 0; i < list.length; i += per) {
      html += `<div class="lbl-sheet" style="grid-template-columns:repeat(${S.cols},${S.w}mm);grid-auto-rows:${S.h}mm">`;
      for (const n of list.slice(i, i + per)) {
        const t = Model.typeDef(n);
        const addr = (n.f || {})['Адрес'] || '';
        html += `<div class="lbl">${qrSvg(Scanner.codeFor(n), S.qr)}<div class="lbl-txt">` +
          `<div class="lbl-type">${esc(t.label)}</div><div class="lbl-name">${esc(Model.nodeLabel(n))}</div>` +
          (addr ? `<div class="lbl-sub">${esc(addr)}</div>` : '') +
          (st.company ? `<div class="lbl-sub">${esc(st.company)}</div>` : '') + '</div></div>';
      }
      html += '</div>';
    }
    Printer.printHtml(html, 'QR етикети', 'labels');
    // етикетите са точно по листа — без бели полета
    document.head.appendChild(h('style', { id: 'print-page-style' }, '@page { size: A4; margin: 0; }'));
  }

  return { open, qrSvg };
})();

/* ---------------------------------------------------------------- наблизо */
const Nearby = (() => {
  const DIRS = ['С', 'СИ', 'И', 'ЮИ', 'Ю', 'ЮЗ', 'З', 'СЗ'];
  function bearing(a, b) {
    const toR = Math.PI / 180;
    const y = Math.sin((b.lng - a.lng) * toR) * Math.cos(b.lat * toR);
    const x = Math.cos(a.lat * toR) * Math.sin(b.lat * toR) - Math.sin(a.lat * toR) * Math.cos(b.lat * toR) * Math.cos((b.lng - a.lng) * toR);
    return (Math.atan2(y, x) / toR + 360) % 360;
  }

  function open() {
    let filter = 'net';
    let page;
    const body = () => {
      const me = MapView.me();
      const fresh = me && Date.now() - me.at < 120000;
      const from = fresh ? me : MapView.center();
      const wrap = h('div');
      wrap.appendChild(h('div', { class: 'card hint' }, fresh
        ? `От вашето място (GPS ±${Math.round(me.acc)} м).`
        : 'Няма GPS — разстоянията са от средата на картата. Включете местоположението за по-точно.'));
      const chips = h('div', { class: 'only-row', style: { padding: '0 12px' } });
      [['net', 'Кутии и муфи'], ['client', 'Клиенти'], ['all', 'Всичко']].forEach(([k, l]) => {
        chips.appendChild(h('button', { class: 'area-chip' + (filter === k ? ' filter' : ''), onclick: () => { filter = k; page.render(); } }, l));
      });
      wrap.appendChild(chips);
      const list = Store.nodes().filter(n => filter === 'all' ? true : filter === 'client' ? n.type === 'client' : Model.isNet(n) && n.type !== 'client')
        .map(n => ({ n, d: distance(from.lat, from.lng, n.lat, n.lng) }))
        .sort((a, b) => a.d - b.d).slice(0, 60);
      const card = h('div', { class: 'card' });
      const ul = h('ul', { class: 'list' });
      list.forEach(({ n, d }) => {
        const ps = TYPES[n.type].splitters && (n.splitters || []).length ? Model.portStats(n) : null;
        const dir = DIRS[Math.round(bearing(from, n) / 45) % 8];
        ul.appendChild(h('li', { class: 'li', onclick: () => { page.close(true); MapView.showNode(n.id); Panels.openNode(n.id); } },
          h('span', { html: markerSvg(n.type) }),
          h('div', { class: 'grow' }, h('div', { class: 't1' }, Model.nodeLabel(n)),
            h('div', { class: 't2' }, [Model.typeDef(n).label, ps ? `свободни ${ps.free} от ${ps.total}` : '', (n.f || {})['Адрес'] || ''].filter(Boolean).join(' · '))),
          h('div', { class: 'near-d' }, h('b', null, fmtLen(d)), h('small', null, dir))));
      });
      card.appendChild(ul);
      wrap.appendChild(card);
      return wrap;
    };
    page = UI.openPage({ title: 'Наблизо', body, live: true, actions: [{ icon: ICONS.locate, label: 'Обнови', onClick: async () => { await MapView.locate(); page.render(); } }] });
  }
  return { open };
})();

/* ---------------------------------------------------------------- снимка с GPS → нов обект */
const PhotoAdd = (() => {

  /** GPS от снимката (EXIF), ако камерата го е записала */
  async function exifGps(file) {
    try {
      const buf = await file.slice(0, 256 * 1024).arrayBuffer();
      const v = new DataView(buf);
      if (v.getUint16(0) !== 0xFFD8) return null;
      let off = 2;
      while (off + 4 < v.byteLength) {
        const marker = v.getUint16(off);
        const len = v.getUint16(off + 2);
        if (marker === 0xFFE1 && v.getUint32(off + 4) === 0x45786966) return parseTiff(v, off + 10);
        off += 2 + len;
      }
    } catch (e) { /* няма EXIF */ }
    return null;
  }

  function parseTiff(v, t) {
    const le = v.getUint16(t) === 0x4949;
    const u16 = (o) => v.getUint16(t + o, le), u32 = (o) => v.getUint32(t + o, le);
    const ifd = (o) => {
      const n = u16(o), tags = {};
      for (let i = 0; i < n; i++) { const e = o + 2 + i * 12; tags[u16(e)] = e; }
      return tags;
    };
    const ifd0 = ifd(u32(4));
    if (!ifd0[0x8825]) return null;
    const g = ifd(u32(ifd0[0x8825] + 8));
    const rat3 = (tag) => {
      const p = u32(g[tag] + 8);
      const r = (i) => u32(p + i * 8) / (u32(p + i * 8 + 4) || 1);
      return r(0) + r(1) / 60 + r(2) / 3600;
    };
    if (!g[2] || !g[4]) return null;
    let lat = rat3(2), lng = rat3(4);
    if (String.fromCharCode(v.getUint8(t + g[1] + 8)) === 'S') lat = -lat;
    if (String.fromCharCode(v.getUint8(t + g[3] + 8)) === 'W') lng = -lng;
    if (!lat && !lng) return null;
    return { lat, lng, acc: null, src: 'снимката' };
  }

  /** Текущото място: свежо от GPS или ново засичане */
  function gpsNow() {
    const me = MapView.me();
    if (me && Date.now() - me.at < 30000 && me.acc < 50) return Promise.resolve({ lat: me.lat, lng: me.lng, acc: me.acc, src: 'GPS' });
    return new Promise(resolve => {
      if (!navigator.geolocation) { resolve(null); return; }
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, src: 'GPS' }),
        () => resolve(me ? { lat: me.lat, lng: me.lng, acc: me.acc, src: 'GPS' } : null),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 });
    });
  }

  function start() {
    // GPS започва да се търси веднага — докато снимате, вече има място
    const gps = gpsNow();
    const cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', style: { display: 'none' } });
    cam.addEventListener('change', async () => {
      const f = cam.files && cam.files[0];
      cam.remove();
      if (!f) return;
      const [fromExif, fromGps] = await Promise.all([exifGps(f), gps]);
      const at = fromExif || fromGps;
      let pid;
      try { pid = await Photos.add(f); } catch (e) { toast(e.message, 'error'); return; }
      const type = await App.chooseType('Какво снимахте?');
      if (!type) return;
      UI.closeSheet();
      const accTxt = at ? (at.acc ? ` (GPS ±${Math.round(at.acc)} м)` : ` (от ${at.src})`) : '';
      const pos = await MapView.placeMode({ at: at || MapView.center(), zoom: 19,
        title: at ? `Мястото е взето в момента на снимката${accTxt}. Поправете, ако трябва.` : 'Няма GPS — покажете мястото с кръстчето.' });
      if (!pos) return;
      Forms.editNode(null, { type, lat: pos.lat, lng: pos.lng, photos: [pid] });
    });
    document.body.appendChild(cam);
    cam.click();
  }
  return { start, exifGps };
})();
