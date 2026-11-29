'use strict';
/* Картата: маркери, кабели, GPS, режими за избор на място / обект / трасе */

const MapView = (() => {
  let map, tiles, markerLayer, cableLayer, hlLayer, focusLayer, tempLayer, meLayer, cableRenderer, hlRenderer;
  const overlayLayers = {};
  let ponLegend = [];
  const markers = new Map();
  const lines = new Map();
  let selectedId = null;
  const dots = new Map();          // клиенти като точки (при отдалечен изглед)
  let dotLayer = null, dotRenderer = null;
  const CLIENT_ICON_ZOOM = 17;     // от това приближение клиентите са иконки
  let nodeInfo = null;             // кеш: свободни портове и връзка за всеки обект (смята се при промяна на данните)
  let mode = null;
  let me = null;
  let meMarker = null, meCircle = null;
  let firstFix = true;

  const Z = { olt: 900, odf: 800, cabinet: 700, closure: 600, box: 500, client: 300, slack: 200, other: 150, manhole: 120, pole: 100 };
  const LABEL_ZOOM = 17;

  function init() {
    const v = Settings.get('view');
    map = L.map('map', {
      zoomControl: false,
      maxZoom: 21,
      minZoom: 3,
      worldCopyJump: true,
      tapTolerance: 20,
    });
    if (v && v.lat) map.setView([v.lat, v.lng], v.zoom || 16);
    else map.setView([42.7, 25.3], 7); // България

    setTiles();
    setOverlays();
    cableRenderer = L.svg({ padding: 0.1 });
    map.createPane('hl');
    map.getPane('hl').style.zIndex = 450;
    map.getPane('hl').style.pointerEvents = 'none';
    hlRenderer = L.svg({ pane: 'hl', padding: 0.1 });
    cableLayer = L.layerGroup().addTo(map);
    dotRenderer = L.svg({ padding: 0.1 });
    dotLayer = L.layerGroup().addTo(map);
    focusLayer = L.layerGroup().addTo(map);
    hlLayer = L.layerGroup().addTo(map);
    markerLayer = L.layerGroup().addTo(map);
    tempLayer = L.layerGroup().addTo(map);
    meLayer = L.layerGroup().addTo(map);

    map.on('moveend', debounce(() => {
      const c = map.getCenter();
      Settings.set('view', { lat: c.lat, lng: c.lng, zoom: map.getZoom() });
    }, 600));
    map.on('zoomend', updateLabels);
    // показваме само маркерите около видимата част — картата се мести по-леко
    map.on('moveend zoomend', debounce(renderMarkers, 60));
    map.on('click', onMapClick);
    updateLabels();
    startGps();

    if (!v || !v.lat) {
      setTimeout(() => { if (Store.nodes().length) fitAll(); }, 200);
    }
  }

  function setTiles() {
    if (tiles) map.removeLayer(tiles);
    const key = Settings.get('tiles') || 'osm';
    const src = TILE_SOURCES[key] || TILE_SOURCES.osm;
    const url = key === 'custom' ? (Settings.get('tileUrl') || TILE_SOURCES.osm.url) : src.url;
    tiles = L.tileLayer(url, {
      maxZoom: 21,
      maxNativeZoom: src.max || 19,
      subdomains: 'abc',
      attribution: src.attr || '',
      crossOrigin: false,
    }).addTo(map);
  }

  /** Слоеве от кадастъра върху картата */
  function setOverlays() {
    const on = Settings.get('overlays') || {};
    for (const [key, def] of Object.entries(OVERLAYS)) {
      if (on[key] && !overlayLayers[key]) {
        overlayLayers[key] = L.tileLayer.wms(def.url, {
          layers: def.layers, format: 'image/png', transparent: true, version: '1.3.0',
          minZoom: def.minZoom, maxZoom: 21, tileSize: 512, zIndex: def.opacity < 0.6 ? 6 : 5, opacity: def.opacity || 0.9,
          attribution: 'Кадастър © АГКК',
        }).addTo(map);
      } else if (!on[key] && overlayLayers[key]) {
        map.removeLayer(overlayLayers[key]);
        delete overlayLayers[key];
      }
    }
  }

  function updateLabels() {
    const show = map.getZoom() >= LABEL_ZOOM && Settings.get('layers').labels;
    map.getContainer().classList.toggle('show-labels', !!show);
  }

  // ------------------------------------------------------------ рисуване
  function iconFor(n, ps, warn, selected) {
    const svg = markerSvg(n.type, { warn });
    const m = svg.match(/width="(\d+)" height="(\d+)"/);
    const w = m ? +m[1] : 28, hh = m ? +m[2] : 28;
    const badge = ps && ps.total ? `<span class="mk-badge${ps.free ? '' : ' full'}">${ps.free}</span>` : '';
    const label = n.name ? `<span class="mk-label">${esc(n.name)}</span>` : '';
    return L.divIcon({
      className: 'mk mk-' + n.type + (selected ? ' selected' : ''),
      html: `<div class="mk-wrap">${svg}${badge}${label}</div>`,
      iconSize: [w, hh],
      iconAnchor: [w / 2, hh / 2],
    });
  }

  function isDrop(c) {
    const to = Store.get(c.to);
    return !!(to && to.type === 'client');
  }

  function cableWeight(c) {
    const n = Number(c.fibers) || 1;
    return n >= 96 ? 6 : n >= 48 ? 5 : n >= 12 ? 4 : 3;
  }

  /** Стил на кабела според режима. null = да не се рисува */
  function cableStyle(c, mode, ponColors) {
    const drop = isDrop(c);
    if (mode === 'hidden') return null;
    if (mode === 'all') {
      if (drop) return { color: '#2E7D32', weight: 2.5, opacity: 0.9, dashArray: '6 5' };
      return { color: '#1565C0', weight: cableWeight(c), opacity: 0.85 };
    }
    if (drop) return null;
    if (mode === 'pon') {
      const col = ponColors && ponColors.get(c.id);
      return { color: col || '#90A4AE', weight: cableWeight(c), opacity: col ? 0.9 : 0.5 };
    }
    return { color: '#5B7FB0', weight: Math.max(2, cableWeight(c) - 1), opacity: 0.45 };
  }

  /** Цвят на всеки кабел според PON порта, от който идва сигналът */
  function computePonColors() {
    const byCable = new Map();
    const ports = new Map();
    for (const cl of Store.nodes()) {
      if (cl.type !== 'client') continue;
      const tr = Model.traceUp(cl.id);
      if (!tr.olt || !tr.oltPort) continue;
      const key = tr.olt.id + '|' + tr.oltPort;
      if (!ports.has(key)) ports.set(key, { olt: tr.olt, port: tr.oltPort, color: PON_COLORS[ports.size % PON_COLORS.length], clients: 0 });
      const info = ports.get(key);
      info.clients++;
      for (const st of tr.chain) {
        if (!st.cable) continue;
        const cur = byCable.get(st.cable.id);
        if (!cur) byCable.set(st.cable.id, info.color);
        else if (cur !== info.color) byCable.set(st.cable.id, '#37474F'); // няколко порта в един кабел
      }
    }
    ponLegend = Array.from(ports.values());
    return byCable;
  }

  function paintLegend(mode) {
    const el = $('#legend');
    if (!el) return;
    if (mode !== 'pon' || !ponLegend.length) { el.hidden = true; return; }
    el.innerHTML = '';
    el.appendChild(h('div', { class: 'lg-title' }, 'PON портове'));
    ponLegend.slice().sort((a, b) => cmpName(a.olt.name + a.port, b.olt.name + b.port)).forEach(p => {
      el.appendChild(h('div', { class: 'lg-row' }, h('span', { class: 'lg-sw', style: { background: p.color } }),
        `${p.olt.name || 'OLT'} ${p.port}`, h('small', null, ` · ${p.clients}`)));
    });
    el.appendChild(h('div', { class: 'lg-row' }, h('span', { class: 'lg-sw', style: { background: '#37474F' } }), 'няколко порта'));
    el.hidden = false;
  }

  /** Маркерите: само тези около видимата част; клиентите — точки, докато картата е отдалечена */
  function renderMarkers() {
    if (!map) return;
    const layers = Settings.get('layers');
    const zoom = map.getZoom();
    const asDots = zoom < CLIENT_ICON_ZOOM;
    const view = map.getBounds().pad(0.5);
    const seen = new Set();
    const seenDots = new Set();
    if (!nodeInfo) {
      nodeInfo = new Map();
      for (const n of Store.nodes()) {
        const ps = TYPES[n.type] && TYPES[n.type].splitters && (n.splitters || []).length ? Model.portStats(n) : null;
        nodeInfo.set(n.id, { n, ps, warn: Model.isNet(n) && !Model.isConnected(n) });
      }
    }
    for (const info of nodeInfo.values()) {
      const n = info.n;
      if (!layers[n.type]) continue;
      if (typeof n.lat !== 'number' || typeof n.lng !== 'number') continue;
      const sel = n.id === selectedId;
      const warn = info.warn;
      if (n.type === 'client' && asDots && !sel) {
        seenDots.add(n.id);
        const dsig = n.lat + '|' + n.lng + '|' + warn;
        const d = dots.get(n.id);
        if (d && d.sig === dsig) continue;
        if (d) dotLayer.removeLayer(d.dot);
        const id = n.id;
        const dot = L.circleMarker([n.lat, n.lng], {
          renderer: dotRenderer, radius: zoom >= 15 ? 5 : 3.5, weight: 1.5,
          color: warn ? '#D50000' : '#FFFFFF', fillColor: TYPES.client.color, fillOpacity: 1,
        });
        dot.on('click', (e) => { L.DomEvent.stopPropagation(e); onMarkerClick(id); });
        dot.addTo(dotLayer);
        dots.set(id, { dot, sig: dsig });
        continue;
      }
      if (!sel && !view.contains([n.lat, n.lng])) continue;
      seen.add(n.id);
      const ps = info.ps;
      const sig = [n.type, n.name, n.lat, n.lng, ps ? ps.free + '/' + ps.total : '', warn, sel].join('|');
      const cur = markers.get(n.id);
      if (cur && cur.sig === sig) continue;
      const icon = iconFor(n, ps, warn, sel);
      if (cur) {
        cur.marker.setLatLng([n.lat, n.lng]);
        cur.marker.setIcon(icon);
        cur.marker.setZIndexOffset((Z[n.type] || 0) + (sel ? 5000 : 0));
        cur.sig = sig;
      } else {
        const id = n.id;
        const mk = L.marker([n.lat, n.lng], { icon, zIndexOffset: (Z[n.type] || 0) + (sel ? 5000 : 0), keyboard: false });
        mk.on('click', (e) => { L.DomEvent.stopPropagation(e); onMarkerClick(id); });
        mk.addTo(markerLayer);
        markers.set(id, { marker: mk, sig });
      }
    }
    for (const [id, m] of markers) {
      if (!seen.has(id)) { markerLayer.removeLayer(m.marker); markers.delete(id); }
    }
    for (const [id, d] of dots) {
      if (!seenDots.has(id)) { dotLayer.removeLayer(d.dot); dots.delete(id); }
    }
    // радиусът на точките според приближението
    if (asDots) {
      const r = zoom >= 15 ? 5 : 3.5;
      for (const d of dots.values()) if (d.dot.options.radius !== r) d.dot.setRadius(r);
    }
    applyFocusClasses();
  }

  function render() {
    if (!map) return;
    const layers = Settings.get('layers');
    nodeInfo = null; // данните може да са се променили
    renderMarkers();

    const seenC = new Set();
    const linkMode = Settings.get('links') || 'faded';
    const ponColors = linkMode === 'pon' ? computePonColors() : null;
    {
      for (const c of Store.cables()) {
        const pts = Model.cablePoints(c);
        if (!pts) continue;
        const to = Store.get(c.to), from = Store.get(c.from);
        if (!layers[to.type] && !layers[from.type]) continue;
        const st = cableStyle(c, linkMode, ponColors);
        if (!st) continue;
        seenC.add(c.id);
        const sig = JSON.stringify(pts) + JSON.stringify(st);
        const cur = lines.get(c.id);
        if (cur && cur.sig === sig) continue;
        if (cur) { cableLayer.removeLayer(cur.line); cableLayer.removeLayer(cur.hit); }
        const id = c.id;
        const line = L.polyline(pts, Object.assign({ renderer: cableRenderer, interactive: false }, st));
        const hit = L.polyline(pts, { renderer: cableRenderer, interactive: true, weight: 18, opacity: 0, color: '#000' });
        hit.on('click', (e) => { L.DomEvent.stopPropagation(e); onCableClick(id, e); });
        line.addTo(cableLayer);
        hit.addTo(cableLayer);
        lines.set(id, { line, hit, sig });
      }
    }
    for (const [id, l] of lines) {
      if (!seenC.has(id)) { cableLayer.removeLayer(l.line); cableLayer.removeLayer(l.hit); lines.delete(id); }
    }
    paintLegend(linkMode);
    applyFocus();
    updateLabels();
  }

  function select(id) {
    if (selectedId === id) return;
    selectedId = id;
    render();
  }

  /**
   * Осветява всичко, свързано с избрания обект:
   * червено — пътят до OLT, синьо — какво захранва, зелено — дроповете до клиентите.
   * Останалите обекти стават бледи.
   */
  function applyFocus() {
    focusLayer.clearLayers();
    const cont = map.getContainer();
    const n = selectedId ? Store.get(selectedId) : null;
    if (!n || !Model.isNet(n)) {
      cont.classList.remove('focus');
      focusRel = null;
      applyFocusClasses();
      return;
    }
    const rel = new Set([n.id]);
    const up = [];
    const tr = Model.traceUp(n.id);
    tr.chain.forEach(st => { if (st.cable) up.push(st.cable); if (st.node) rel.add(st.node.id); });
    const down = [];
    const seen = new Set([n.id]);
    const queue = [n.id];
    while (queue.length && down.length < 5000) {
      const id = queue.shift();
      for (const c of Model.outgoing(id)) {
        down.push(c);
        const t = Store.get(c.to);
        if (t && !seen.has(t.id)) { seen.add(t.id); rel.add(t.id); queue.push(t.id); }
      }
    }
    const draw = (c, color, weight, dash) => {
      const p = Model.cablePoints(c);
      if (!p) return;
      L.polyline(p, { color: '#FFFFFF', weight: weight + 4, opacity: 0.85, interactive: false, renderer: hlRenderer }).addTo(focusLayer);
      L.polyline(p, { color, weight, opacity: 0.95, dashArray: dash || null, interactive: false, renderer: hlRenderer }).addTo(focusLayer);
    };
    for (const c of down) {
      if (isDrop(c)) draw(c, '#2E7D32', 2.5, '6 5');
      else draw(c, '#1E63D6', Math.max(3, cableWeight(c)), null);
    }
    for (const c of up) draw(c, '#E53935', Math.max(3, cableWeight(c)), isDrop(c) ? '6 5' : null);
    cont.classList.add('focus');
    focusRel = rel;
    applyFocusClasses();
  }

  let focusRel = null;
  function applyFocusClasses() {
    const on = !!(selectedId && focusRel);
    for (const [id, m] of markers) {
      const el = m.marker.getElement();
      if (el) el.classList.toggle('rel', on && focusRel.has(id));
    }
    for (const [id, d] of dots) {
      const dim = on && !focusRel.has(id);
      const op = dim ? 0.3 : 1;
      if (d.dot.options.fillOpacity !== op) d.dot.setStyle({ fillOpacity: op, opacity: op });
    }
  }

  // ------------------------------------------------------------ осветяване на път
  function highlight(trace) {
    hlLayer.clearLayers();
    if (!trace) return;
    const pts = [];
    for (const step of trace.chain) {
      if (step.cable) {
        const p = Model.cablePoints(step.cable);
        if (p) {
          L.polyline(p, { color: '#FFFFFF', weight: 11, opacity: 0.9, interactive: false, renderer: hlRenderer }).addTo(hlLayer);
          L.polyline(p, { color: '#FF1744', weight: 6, opacity: 0.95, interactive: false, renderer: hlRenderer }).addTo(hlLayer);
          pts.push(...p);
        }
      }
    }
    if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 18, paddingBottomRight: [20, bottomPad()] });
  }

  function highlightCables(cables) {
    hlLayer.clearLayers();
    for (const c of cables) {
      const p = Model.cablePoints(c);
      if (!p) continue;
      L.polyline(p, { color: '#FFFFFF', weight: 11, opacity: 0.9, interactive: false, renderer: hlRenderer }).addTo(hlLayer);
      L.polyline(p, { color: '#FF6D00', weight: 6, opacity: 0.95, interactive: false, renderer: hlRenderer }).addTo(hlLayer);
    }
  }

  function clearHighlight() { hlLayer.clearLayers(); }

  function bottomPad() {
    const v = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--sheet-h'), 10) || 0;
    return v + 20;
  }

  // ------------------------------------------------------------ навигация по картата
  function flyTo(lat, lng, zoom) {
    const z = Math.max(map.getZoom(), zoom || 18);
    map.setView([lat, lng], z, { animate: true });
    // да не е скрит под панела
    setTimeout(() => {
      const pad = bottomPad();
      if (pad > 40 && window.innerWidth < 900) {
        const pt = map.latLngToContainerPoint([lat, lng]);
        const target = (window.innerHeight - pad) / 2;
        map.panBy([0, pt.y - target], { animate: true });
      }
    }, 260);
  }

  /** Ако точката е скрита под долния панел — премести картата */
  function ensureVisible(lat, lng) {
    setTimeout(() => {
      const wide = window.innerWidth >= 900;
      const pad = wide ? 0 : bottomPad();
      const left = wide ? 430 : 0;
      const pt = map.latLngToContainerPoint([lat, lng]);
      const limit = window.innerHeight - pad - 10;
      const badY = pt.y > limit || pt.y < 70;
      const badX = pt.x < left + 24 || pt.x > window.innerWidth - 24;
      if (badY || badX) {
        const ty = badY ? Math.max(90, (window.innerHeight - pad) / 2) : pt.y;
        const tx = badX ? left + (window.innerWidth - left) / 2 : pt.x;
        map.panBy([pt.x - tx, pt.y - ty], { animate: true });
      }
    }, 280);
  }

  function showNode(id) {
    const n = Store.get(id);
    if (!n) return;
    flyTo(n.lat, n.lng, 18);
  }

  function fitAll() {
    const ns = Store.nodes();
    if (!ns.length) { toast('Още няма обекти на картата'); return; }
    map.fitBounds(L.latLngBounds(ns.map(n => [n.lat, n.lng])), { padding: [40, 40], maxZoom: 18 });
  }

  /** Отива до район: по граници (ако има) или по център и приближение */
  function goToArea(a) {
    if (a.bbox && a.bbox.length === 4) {
      map.fitBounds([[a.bbox[0], a.bbox[1]], [a.bbox[2], a.bbox[3]]], { padding: [20, 20], maxZoom: 18 });
    } else {
      map.setView([a.lat, a.lng], a.zoom || 16);
    }
  }

  function bounds() {
    const b = map.getBounds();
    return [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()];
  }

  function center() { const c = map.getCenter(); return { lat: c.lat, lng: c.lng }; }

  // ------------------------------------------------------------ GPS
  function startGps() {
    if (!navigator.geolocation) return;
    try {
      navigator.geolocation.watchPosition(onPos, () => {}, { enableHighAccuracy: true, maximumAge: 5000, timeout: 60000 });
    } catch (e) { /* няма GPS */ }
  }

  function onPos(p) {
    me = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, at: Date.now() };
    if (!meMarker) {
      meCircle = L.circle([me.lat, me.lng], { radius: me.acc, color: '#1A73E8', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(meLayer);
      meMarker = L.marker([me.lat, me.lng], {
        icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }),
        interactive: false, zIndexOffset: 10000,
      }).addTo(meLayer);
    } else {
      meMarker.setLatLng([me.lat, me.lng]);
      meCircle.setLatLng([me.lat, me.lng]).setRadius(me.acc);
    }
    if (firstFix) {
      firstFix = false;
      if (!Settings.get('view') && !Store.nodes().length) map.setView([me.lat, me.lng], 17);
    }
  }

  function locate() {
    if (me && Date.now() - me.at < 120000) { map.setView([me.lat, me.lng], Math.max(map.getZoom(), 17)); return Promise.resolve(me); }
    toast('Търся GPS позиция…');
    return new Promise(resolve => {
      if (!navigator.geolocation) { toast('Няма GPS', 'error'); resolve(null); return; }
      navigator.geolocation.getCurrentPosition(p => {
        onPos(p);
        map.setView([me.lat, me.lng], Math.max(map.getZoom(), 17));
        resolve(me);
      }, (err) => {
        toast(err && err.code === 1 ? 'Няма разрешение за местоположение' : 'GPS позицията не е намерена', 'error');
        resolve(null);
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
    });
  }

  // ------------------------------------------------------------ кликове
  function onMarkerClick(id) {
    if (mode && mode.onMarker) { mode.onMarker(id); return; }
    if (mode) return;
    Panels.openNode(id);
  }

  function onCableClick(id, e) {
    if (mode && mode.onMap) { mode.onMap(e.latlng); return; }
    if (mode) return;
    Panels.openCable(id);
  }

  function onMapClick(e) {
    if (mode && mode.onMap) { mode.onMap(e.latlng); return; }
    if (mode) return;
    if (UI.sheetInfo()) UI.closeSheet();
  }

  // ------------------------------------------------------------ режими
  function enterMode(m) {
    mode = m;
    document.body.classList.add('mode');
    UI.hideSheetTemporarily(true);
    UI.pages().forEach(p => p.hide(true));
    const bar = $('#modebar');
    bar.innerHTML = '';
    bar.appendChild(m.bar);
    bar.hidden = false;
    $('#crosshair').hidden = !m.crosshair;
    UI.pushBack(m.cancel);
  }

  function exitMode() {
    if (!mode) return;
    UI.popBack(mode.cancel);
    mode = null;
    document.body.classList.remove('mode');
    UI.hideSheetTemporarily(false);
    UI.pages().forEach(p => p.hide(false));
    $('#modebar').hidden = true;
    $('#crosshair').hidden = true;
    tempLayer.clearLayers();
  }

  /** Избор на място с кръстчето. Връща Promise<{lat,lng}|null> */
  function placeMode(opts) {
    opts = opts || {};
    return new Promise(resolve => {
      if (opts.at) map.setView([opts.at.lat, opts.at.lng], Math.max(map.getZoom(), opts.zoom || 18), { animate: false });
      else if (map.getZoom() < 15) map.setZoom(17, { animate: false });
      const done = (v) => { exitMode(); resolve(v); };
      const bar = h('div', null,
        h('div', { class: 'mode-text' }, opts.title || 'Преместете картата така, че кръстчето да е на мястото'),
        h('div', { class: 'mode-btns' },
          h('button', { class: 'btn', onclick: () => done(null) }, 'Отказ'),
          h('button', { class: 'btn', html: ICONS.gps + ' GPS', onclick: async () => { await locate(); } }),
          h('button', { class: 'btn primary', html: ICONS.check + ' Тук', onclick: () => done(center()) })
        ));
      enterMode({ bar, crosshair: true, cancel: () => done(null) });
    });
  }

  /** Избор на обект от картата. filter(node) → true/текст за грешка */
  function pickMode(title, filter) {
    return new Promise(resolve => {
      const done = (v) => { exitMode(); resolve(v); };
      const bar = h('div', null,
        h('div', { class: 'mode-text' }, title || 'Докоснете обект на картата'),
        h('div', { class: 'mode-btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Отказ')));
      enterMode({
        bar, crosshair: false, cancel: () => done(null),
        onMarker: (id) => {
          const n = Store.get(id);
          const ok = filter ? filter(n) : true;
          if (ok === true) done(id);
          else toast(typeof ok === 'string' ? ok : 'Този обект не може да бъде избран', 'error');
        },
      });
    });
  }

  /** Чертане на трасе на кабел. Връща Promise<[[lat,lng],...]|null> */
  function routeMode(cable) {
    return new Promise(resolve => {
      const from = Store.get(cable.from), to = Store.get(cable.to);
      if (!from || !to) { resolve(null); return; }
      let pts = (cable.path || []).map(p => [p[0], p[1]]);
      const info = h('div', { class: 'mode-sub' });
      const draw = () => {
        tempLayer.clearLayers();
        const all = [[from.lat, from.lng], ...pts, [to.lat, to.lng]];
        L.polyline(all, { color: '#FF1744', weight: 5, opacity: 0.9, dashArray: '8 6', interactive: false, renderer: hlRenderer }).addTo(tempLayer);
        pts.forEach(p => L.circleMarker(p, { radius: 6, color: '#FF1744', fillColor: '#fff', fillOpacity: 1, weight: 3, interactive: false, renderer: hlRenderer }).addTo(tempLayer));
        let d = 0;
        for (let i = 1; i < all.length; i++) d += distance(all[i - 1][0], all[i - 1][1], all[i][0], all[i][1]);
        info.textContent = `${pts.length} точки · дължина ${fmtLen(d)}`;
      };
      const done = (v) => { exitMode(); resolve(v); };
      const snap = (ll) => {
        // прилепване към стълб/шахта наблизо
        const p0 = map.latLngToContainerPoint(ll);
        let best = null, bd = 28;
        for (const n of Store.nodes()) {
          if (Model.isNet(n)) continue;
          const p = map.latLngToContainerPoint([n.lat, n.lng]);
          const d = p.distanceTo(p0);
          if (d < bd) { bd = d; best = n; }
        }
        return best ? [best.lat, best.lng] : [ll.lat, ll.lng];
      };
      const bar = h('div', null,
        h('div', { class: 'mode-text' }, 'Докосвайте картата по пътя на кабела'),
        info,
        h('div', { class: 'mode-btns' },
          h('button', { class: 'btn', onclick: () => done(null) }, 'Отказ'),
          h('button', { class: 'btn', html: ICONS.undo, title: 'Назад', onclick: () => { pts.pop(); draw(); } }),
          h('button', { class: 'btn', onclick: () => { pts = []; draw(); } }, 'Изчисти'),
          h('button', { class: 'btn primary', html: ICONS.check + ' Готово', onclick: () => done(pts) })
        ));
      enterMode({
        bar, crosshair: false, cancel: () => done(null),
        onMap: (ll) => { pts.push(snap(ll)); draw(); },
        onMarker: (id) => {
          const n = Store.get(id);
          if (!n || n.id === from.id || n.id === to.id) return;
          pts.push([n.lat, n.lng]);
          draw();
        },
      });
      draw();
      const all = [[from.lat, from.lng], ...pts, [to.lat, to.lng]];
      map.fitBounds(L.latLngBounds(all), { padding: [60, 60], maxZoom: 19 });
    });
  }

  return {
    init, render, setTiles, setOverlays, select, highlight, highlightCables, clearHighlight,
    flyTo, showNode, ensureVisible, fitAll, center, goToArea, bounds, locate, placeMode, pickMode, routeMode,
    me: () => me,
    inMode: () => !!mode,
    map: () => map,
    updateLabels,
  };
})();
