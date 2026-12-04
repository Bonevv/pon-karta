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
  const bubbles = new Map();       // групи клиенти: кръгче с брой
  let bubbleLayer = null;
  let repairLayer = null;          // снадки и ремонти по кабелите
  const REPAIR_ZOOM = 15;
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
    repairLayer = L.layerGroup().addTo(map);
    bubbleLayer = L.layerGroup().addTo(map);
    markerLayer = L.layerGroup().addTo(map);
    tempLayer = L.layerGroup().addTo(map);
    meLayer = L.layerGroup().addTo(map);

    map.on('moveend', debounce(() => {
      const c = map.getCenter();
      Settings.set('view', { lat: c.lat, lng: c.lng, zoom: map.getZoom() });
    }, 600));
    map.on('zoomend', updateLabels);
    map.on('zoomend', () => paintRepairs());
    // показваме само маркерите около видимата част — картата се мести по-леко
    map.on('moveend zoomend', debounce(renderMarkers, 60));
    map.on('click', onMapClick);
    updateLabels();
    startGps();

    if (!v || !v.lat) {
      setTimeout(() => { if (Store.nodes().length) fitAll(); }, 200);
    }
  }

  let tilesReq = 0;
  function setTiles() {
    const req = ++tilesReq;
    const key = Settings.get('tiles') || 'osm';
    if (key === 'vector') {
      OfflineMap.layer().then(l => {
        if (req !== tilesReq) return;
        if (tiles) map.removeLayer(tiles);
        tiles = l.addTo(map);
      }).catch(e => {
        if (req !== tilesReq) return;
        toast(e.message + '. Показвам обикновената карта.', 'error');
        rasterTiles('osm');
      });
      return;
    }
    rasterTiles(key);
  }

  function rasterTiles(key) {
    if (tiles) map.removeLayer(tiles);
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
      className: 'mk mk-' + n.type + (selected ? ' selected' : '') + (n.status === 'planned' ? ' st-planned' : n.status === 'off' ? ' st-off' : ''),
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
    const st = cableStyle0(c, mode, ponColors);
    if (!st) return null;
    const status = Model.statusOf(c);
    if (status === 'planned') return Object.assign({}, st, { dashArray: isDrop(c) ? '2 6' : '10 8', opacity: Math.min(0.8, st.opacity + 0.1) });
    if (status === 'off') return Object.assign({}, st, { color: '#9E9E9E', opacity: 0.6 });
    return st;
  }

  function cableStyle0(c, mode, ponColors) {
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
    // групиране на клиентите: отдалечено — по квадрати 64 px; отблизо — само тези, които се застъпват
    const clusterOn = layers.cluster !== false;
    const cell = !clusterOn ? 0 : zoom < 15 ? 80 : asDots ? 64 : zoom < 20 ? 26 : 0;
    const groups = new Map();
    const singles = [];
    if (clusterOn) {
      for (const info of nodeInfo.values()) {
        const n = info.n;
        if (n.type !== 'client' || !layers.client || n.id === selectedId) continue;
        if (layers.planned === false && n.status === 'planned') continue;
        if (typeof n.lat !== 'number' || typeof n.lng !== 'number') continue;
        if (!view.contains([n.lat, n.lng])) continue;
        let key;
        if (cell) {
          const p = map.project([n.lat, n.lng], zoom);
          key = Math.floor(p.x / cell) + ':' + Math.floor(p.y / cell);
        } else {
          key = n.lat.toFixed(6) + ',' + n.lng.toFixed(6); // съвсем на едно място (напр. блок)
        }
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(info);
      }
      for (const list of groups.values()) if (list.length === 1) singles.push(list[0].n.id);
    }
    const singleSet = new Set(singles);
    const seenBubbles = new Set();
    if (clusterOn) {
      for (const [key, list] of groups) {
        if (list.length < 2) continue;
        let lat = 0, lng = 0, warn = false;
        for (const i of list) { lat += i.n.lat; lng += i.n.lng; if (i.warn) warn = true; }
        lat /= list.length; lng /= list.length;
        const bkey = zoom + '|' + key;
        seenBubbles.add(bkey);
        const sig = list.length + '|' + warn + '|' + lat.toFixed(6) + '|' + lng.toFixed(6);
        const cur = bubbles.get(bkey);
        if (cur && cur.sig === sig) { cur.list = list; continue; }
        if (cur) bubbleLayer.removeLayer(cur.marker);
        const rec = { list, sig };
        const mk = L.marker([lat, lng], { icon: bubbleIcon(list.length, warn), zIndexOffset: 400, keyboard: false });
        mk.on('click', (e) => { L.DomEvent.stopPropagation(e); onBubble(rec.list); });
        mk.addTo(bubbleLayer);
        rec.marker = mk;
        bubbles.set(bkey, rec);
      }
    }
    for (const [k, b] of bubbles) {
      if (!seenBubbles.has(k)) { bubbleLayer.removeLayer(b.marker); bubbles.delete(k); }
    }

    for (const info of nodeInfo.values()) {
      const n = info.n;
      if (!layers[n.type]) continue;
      if (layers.planned === false && n.status === 'planned' && n.id !== selectedId) continue;
      if (typeof n.lat !== 'number' || typeof n.lng !== 'number') continue;
      const sel = n.id === selectedId;
      const warn = info.warn;
      if (clusterOn && n.type === 'client' && !sel && !singleSet.has(n.id)) continue; // в кръгче е или е извън изгледа
      if (n.type === 'client' && asDots && !sel) {
        seenDots.add(n.id);
        const status = Model.statusOf(n);
        const dsig = n.lat + '|' + n.lng + '|' + warn + '|' + status;
        const d = dots.get(n.id);
        if (d && d.sig === dsig) continue;
        if (d) dotLayer.removeLayer(d.dot);
        const id = n.id;
        const dot = L.circleMarker([n.lat, n.lng], {
          renderer: dotRenderer, radius: zoom >= 15 ? 5 : 3.5, weight: 1.5,
          color: warn ? '#D50000' : status === 'planned' ? TYPES.client.color : '#FFFFFF',
          fillColor: status === 'off' ? '#9E9E9E' : status === 'planned' ? '#FFFFFF' : TYPES.client.color, fillOpacity: 1,
        });
        dot.on('click', (e) => { L.DomEvent.stopPropagation(e); onMarkerClick(id); });
        dot.addTo(dotLayer);
        dots.set(id, { dot, sig: dsig });
        continue;
      }
      if (!sel && !view.contains([n.lat, n.lng])) continue;
      seen.add(n.id);
      const ps = info.ps;
      const sig = [n.type, n.name, n.lat, n.lng, ps ? ps.free + '/' + ps.total : '', warn, sel, n.status || ''].join('|');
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
        if (layers.planned === false && (c.status === 'planned' || to.status === 'planned' || from.status === 'planned')) continue;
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
    paintRepairs();
    applyFocus();
    updateLabels();
  }

  /** Снадките по кабелите — малки оранжеви ромбчета (като приближите) */
  function paintRepairs() {
    repairLayer.clearLayers();
    if (map.getZoom() < REPAIR_ZOOM || !Settings.get('layers').cables) return;
    const icon = L.divIcon({ className: 'rep-mk', html: '<div></div>', iconSize: [20, 20], iconAnchor: [10, 10] });
    for (const c of Store.cables()) {
      for (const r of c.repairs || []) {
        if (typeof r.lat !== 'number') continue;
        const cid = c.id, rid = r.id;
        const mk = L.marker([r.lat, r.lng], { icon, zIndexOffset: 50, keyboard: false, title: (REPAIR_KINDS[r.kind] || REPAIR_KINDS.other).label });
        mk.on('click', (e) => { L.DomEvent.stopPropagation(e); if (mode) return; Optics.editRepair(cid, rid); });
        mk.addTo(repairLayer);
      }
    }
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
    for (const b of bubbles.values()) {
      const el = b.marker.getElement();
      if (el) el.classList.toggle('dim', on && !b.list.some(i => focusRel.has(i.n.id)));
    }
  }

  // ------------------------------------------------------------ кръгчета с клиенти
  function bubbleIcon(count, warn) {
    const size = count < 10 ? 34 : count < 50 ? 40 : count < 200 ? 48 : 56;
    return L.divIcon({
      className: 'cl-bubble' + (warn ? ' warn' : ''),
      html: `<div class="clb" style="width:${size}px;height:${size}px;font-size:${count < 100 ? 14 : 13}px"><span>${count}</span></div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    });
  }

  /** Докоснато кръгче: приближава до клиентите; ако са на едно място — списък */
  async function onBubble(list) {
    const b = L.latLngBounds(list.map(i => [i.n.lat, i.n.lng]));
    const spread = map.project(b.getNorthEast(), 21).distanceTo(map.project(b.getSouthWest(), 21));
    const samePlace = spread < 40 || map.getZoom() >= 20;
    if (!samePlace) {
      map.flyToBounds(b, { padding: [70, 70], maxZoom: 20, duration: 0.55, paddingBottomRight: [70, bottomPad() + 20] });
      return;
    }
    const clients = list.map(i => i.n).sort((x, y) => cmpName(x.name, y.name));
    if (mode && mode.onMarker) {
      const id = await chooseDialog(`${clients.length} клиента на това място`, clients.map(c => ({ label: c.name || 'Клиент', sub: (c.f || {})['Адрес'] || '', value: c.id })));
      if (id) mode.onMarker(id);
      return;
    }
    if (mode) return;
    if (map.getZoom() < 19) map.flyTo(b.getCenter(), 19, { duration: 0.5 });
    Panels.showClientList(`${clients.length} клиента на това място`, clients);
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
    if (mode && mode.onCable) { mode.onCable(id); return; }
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

  /** Избор на обект или кабел. Връща Promise<{kind:'node'|'cable', id}|null> */
  function pickAny(title, filter) {
    return new Promise(resolve => {
      const done = (v) => { exitMode(); resolve(v); };
      const bar = h('div', null,
        h('div', { class: 'mode-text' }, title || 'Докоснете обект или кабел'),
        h('div', { class: 'mode-btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Отказ')));
      enterMode({
        bar, crosshair: false, cancel: () => done(null),
        onMarker: (id) => {
          const ok = filter ? filter(Store.get(id)) : true;
          if (ok === true) done({ kind: 'node', id });
          else toast(typeof ok === 'string' ? ok : 'Този обект не може да бъде избран', 'error');
        },
        onCable: (id) => done({ kind: 'cable', id }),
      });
    });
  }

  /**
   * Показва група обекти и кабели на картата (напр. засегнатите от авария).
   * Лентата долу има текст и бутон „Назад“. Връща Promise, когато се затвори.
   */
  function showGroup(opts) {
    return new Promise(resolve => {
      const done = () => { exitMode(); hlLayer.clearLayers(); resolve(); };
      hlLayer.clearLayers();
      const pts = [];
      for (const c of opts.cables || []) {
        const p = Model.cablePoints(c);
        if (!p) continue;
        L.polyline(p, { color: '#FFFFFF', weight: 11, opacity: 0.9, interactive: false, renderer: hlRenderer }).addTo(hlLayer);
        L.polyline(p, { color: opts.color || '#D50000', weight: 6, opacity: 0.9, interactive: false, renderer: hlRenderer }).addTo(hlLayer);
        pts.push(...p);
      }
      for (const n of opts.nodes || []) {
        L.circleMarker([n.lat, n.lng], { radius: 11, color: opts.color || '#D50000', weight: 3, fill: true, fillColor: opts.color || '#D50000', fillOpacity: 0.15, interactive: false, renderer: hlRenderer }).addTo(hlLayer);
        pts.push([n.lat, n.lng]);
      }
      for (const n of opts.marks || []) {
        L.circleMarker([n.lat, n.lng], { radius: 16, color: '#000', weight: 3, dashArray: '4 4', fill: false, interactive: false, renderer: hlRenderer }).addTo(hlLayer);
        pts.push([n.lat, n.lng]);
      }
      const bar = h('div', null,
        h('div', { class: 'mode-text' }, opts.title || ''),
        h('div', { class: 'mode-btns' }, (opts.buttons || []).map(b => h('button', { class: 'btn' + (b.primary ? ' primary' : ''), html: b.html || null, onclick: () => b.onClick(done) }, b.html ? null : b.label)),
          h('button', { class: 'btn primary', onclick: done }, opts.backLabel || 'Назад')));
      enterMode({ bar, crosshair: false, cancel: done, onMarker: (id) => { if (opts.onNode) opts.onNode(id); } });
      if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 18, paddingBottomRight: [20, 150] });
    });
  }

  /** Рамка в средата на екрана; картата се мести под нея. Връща [юг, запад, север, изток] или null */
  function frameMode(title) {
    return new Promise(resolve => {
      const frame = h('div', { class: 'frame-box' });
      document.body.appendChild(frame);
      const done = (ok) => {
        let bbox = null;
        if (ok) {
          const r = frame.getBoundingClientRect(), m = map.getContainer().getBoundingClientRect();
          const a = map.containerPointToLatLng([r.left - m.left, r.bottom - m.top]);
          const b = map.containerPointToLatLng([r.right - m.left, r.top - m.top]);
          bbox = [a.lat, a.lng, b.lat, b.lng];
        }
        frame.remove();
        exitMode();
        resolve(bbox);
      };
      const info = h('div', { class: 'hint' });
      const paint = () => {
        const r = frame.getBoundingClientRect(), m = map.getContainer().getBoundingClientRect();
        const a = map.containerPointToLatLng([r.left - m.left, r.bottom - m.top]);
        const b = map.containerPointToLatLng([r.right - m.left, r.top - m.top]);
        const est = OfflineMap.estimate([a.lat, a.lng, b.lat, b.lng]);
        const w = map.distance([a.lat, a.lng], [a.lat, b.lng]) / 1000, hh = map.distance([a.lat, a.lng], [b.lat, a.lng]) / 1000;
        info.textContent = `${fmtNum(w, 1)} × ${fmtNum(hh, 1)} км · около ${est.mb} MB`;
      };
      map.on('moveend', paint);
      const bar = h('div', null,
        h('div', { class: 'mode-text' }, title || 'Наместете картата в рамката'), info,
        h('div', { class: 'mode-btns' },
          h('button', { class: 'btn', onclick: () => { map.off('moveend', paint); done(false); } }, 'Отказ'),
          h('button', { class: 'btn primary', html: ICONS.check + ' Готово', onclick: () => { map.off('moveend', paint); done(true); } })));
      enterMode({ bar, crosshair: false, cancel: () => { map.off('moveend', paint); done(false); } });
      setTimeout(paint, 50);
    });
  }

  /** Чертане на трасе на кабел. Връща Promise<[[lat,lng],...]|null> */
  /**
   * Чертане на трасето на кабела.
   * Докосване на картата — нова точка след избраната (оранжевата). Точките се влачат.
   * Малките кръгчета между точките — влачите ги, за да вмъкнете точка там.
   * Точките прилепват към стълбове/шахти и към трасетата на другите кабели.
   */
  function routeMode(cable) {
    return new Promise(resolve => {
      const from = Store.get(cable.from), to = Store.get(cable.to);
      if (!from || !to) { resolve(null); return; }
      let pts = (cable.path || []).map(p => [p[0], p[1]]);
      let sel = pts.length - 1;           // избраната точка (-1 = началото)
      const history = [];
      const info = h('div', { class: 'mode-sub' });
      const delBtn = h('button', { class: 'btn', html: ICONS.del, title: 'Махни избраната точка', onclick: () => removeSel() });
      const pushHist = () => { history.push({ pts: pts.map(p => p.slice()), sel }); if (history.length > 100) history.shift(); };

      // точки от другите кабели и обектите без връзка (стълбове, шахти…) за прилепване
      const snapNodes = Store.nodes().filter(n => !Model.isNet(n));
      // без дроповете до клиенти; към точките на трасетата (не към краищата — там са кутиите)
      const others = Store.cables().filter(c => c.id !== cable.id && !isDrop(c));
      const otherLines = others.map(c => Model.cablePoints(c)).filter(Boolean);
      const otherVerts = [];
      others.forEach(c => (c.path || []).forEach(q => otherVerts.push(q)));
      const SNAP_PX = 22;
      function snap(ll) {
        const p0 = map.latLngToContainerPoint(ll);
        let best = null, bd = SNAP_PX + 6;
        for (const n of snapNodes) {
          const d = map.latLngToContainerPoint([n.lat, n.lng]).distanceTo(p0);
          if (d < bd) { bd = d; best = [n.lat, n.lng]; }
        }
        if (best) return { ll: best, how: 'node' };
        bd = SNAP_PX;
        for (const q of otherVerts) {
          const d = map.latLngToContainerPoint(q).distanceTo(p0);
          if (d < bd) { bd = d; best = [q[0], q[1]]; }
        }
        if (best) return { ll: best, how: 'vertex' };
        bd = SNAP_PX * 0.7;
        for (const line of otherLines) {
          for (let i = 1; i < line.length; i++) {
            const a = map.latLngToContainerPoint(line[i - 1]), b = map.latLngToContainerPoint(line[i]);
            const pr = L.LineUtil.closestPointOnSegment(p0, a, b);
            const d = pr.distanceTo(p0);
            if (d < bd) { bd = d; const x = map.containerPointToLatLng(pr); best = [x.lat, x.lng]; }
          }
        }
        if (best) return { ll: best, how: 'line' };
        return { ll: [ll.lat, ll.lng], how: '' };
      }

      const all = () => [[from.lat, from.lng], ...pts, [to.lat, to.lng]];
      let line = null, casing = null;
      const handles = [];
      function vertexIcon(i) {
        const s = i === sel;
        return L.divIcon({ className: 'rt-v' + (s ? ' sel' : ''), html: '<div></div>', iconSize: [26, 26], iconAnchor: [13, 13] });
      }
      const midIcon = L.divIcon({ className: 'rt-mid', html: '<div>+</div>', iconSize: [22, 22], iconAnchor: [11, 11] });

      function length() {
        const a = all();
        let d = 0;
        for (let i = 1; i < a.length; i++) d += distance(a[i - 1][0], a[i - 1][1], a[i][0], a[i][1]);
        return d;
      }
      function paintInfo(extra) {
        info.textContent = `${pts.length} ${pts.length === 1 ? 'точка' : 'точки'} · ${fmtLen(length())}` + (extra ? ' · ' + extra : '');
        delBtn.disabled = sel < 0 || !pts.length;
      }
      function redrawLine() {
        const a = all();
        casing.setLatLngs(a);
        line.setLatLngs(a);
        paintInfo();
      }
      function draw() {
        tempLayer.clearLayers();
        handles.length = 0;
        casing = L.polyline(all(), { color: '#FFFFFF', weight: 9, opacity: 0.85, interactive: false, renderer: hlRenderer }).addTo(tempLayer);
        line = L.polyline(all(), { color: '#FF1744', weight: 5, opacity: 0.95, interactive: false, renderer: hlRenderer }).addTo(tempLayer);
        // междинни: влачене или докосване вмъква точка
        const a = all();
        for (let i = 1; i < a.length; i++) {
          const m = L.latLng((a[i - 1][0] + a[i][0]) / 2, (a[i - 1][1] + a[i][1]) / 2);
          const pa = map.latLngToContainerPoint(a[i - 1]), pb = map.latLngToContainerPoint(a[i]);
          if (pa.distanceTo(pb) < 56) continue; // твърде близо — само пречи
          const mk = L.marker(m, { icon: midIcon, draggable: true, zIndexOffset: 9000, keyboard: false }).addTo(tempLayer);
          const idx = i - 1; // нова точка на място idx в pts
          let started = false;
          mk.on('dragstart', () => { pushHist(); started = true; pts.splice(idx, 0, [m.lat, m.lng]); sel = idx; });
          mk.on('drag', (e) => { const ll = e.target.getLatLng(); pts[idx] = [ll.lat, ll.lng]; redrawLine(); });
          mk.on('dragend', (e) => { const s = snap(e.target.getLatLng()); pts[idx] = s.ll; draw(); if (s.how) paintInfo(snapText(s.how)); });
          mk.on('click', (e) => { L.DomEvent.stopPropagation(e); if (started) return; pushHist(); pts.splice(idx, 0, [m.lat, m.lng]); sel = idx; draw(); });
        }
        // точките
        pts.forEach((p, i) => {
          const mk = L.marker(p, { icon: vertexIcon(i), draggable: true, zIndexOffset: 10000, keyboard: false }).addTo(tempLayer);
          mk.on('dragstart', () => { pushHist(); sel = i; });
          mk.on('drag', (e) => { const ll = e.target.getLatLng(); pts[i] = [ll.lat, ll.lng]; redrawLine(); });
          mk.on('dragend', (e) => { const s = snap(e.target.getLatLng()); pts[i] = s.ll; draw(); if (s.how) paintInfo(snapText(s.how)); });
          mk.on('click', (e) => { L.DomEvent.stopPropagation(e); sel = i; draw(); });
          handles.push(mk);
        });
        // началото и краят — докосване избира „след началото“
        L.circleMarker([from.lat, from.lng], { radius: 9, color: '#FF1744', weight: 3, fillColor: sel === -1 ? '#FF9100' : '#fff', fillOpacity: 1, renderer: hlRenderer, interactive: false }).addTo(tempLayer);
        L.circleMarker([to.lat, to.lng], { radius: 9, color: '#FF1744', weight: 3, fillColor: '#fff', fillOpacity: 1, renderer: hlRenderer, interactive: false }).addTo(tempLayer);
        paintInfo();
      }
      function snapText(how) {
        return how === 'node' ? 'прилепна към обект' : how === 'vertex' ? 'прилепна към друг кабел' : 'прилепна към трасе';
      }
      function addPoint(ll) {
        pushHist();
        const s = snap(ll);
        pts.splice(sel + 1, 0, s.ll);
        sel = sel + 1;
        draw();
        if (s.how) paintInfo(snapText(s.how));
      }
      function removeSel() {
        if (sel < 0 || !pts.length) return;
        pushHist();
        pts.splice(sel, 1);
        sel = Math.min(sel, pts.length - 1);
        if (sel < 0 && pts.length) sel = 0;
        draw();
      }
      const done = (v) => { map.off('zoomend', draw); exitMode(); resolve(v); };
      const bar = h('div', null,
        h('div', { class: 'mode-text' }, 'Докосвайте по пътя на кабела. Точките се влачат, „+“ вмъква точка.'),
        info,
        h('div', { class: 'mode-btns' },
          h('button', { class: 'btn', onclick: () => done(null) }, 'Отказ'),
          h('button', { class: 'btn', html: ICONS.undo, title: 'Назад', onclick: () => { const st = history.pop(); if (st) { pts = st.pts; sel = st.sel; draw(); } } }),
          delBtn,
          h('button', { class: 'btn', title: 'Нова точка след началото', onclick: () => { sel = -1; draw(); toast('Следващата точка ще е веднага след началото'); } }, '⇤'),
          h('button', { class: 'btn primary', html: ICONS.check + ' Готово', onclick: () => done(pts) })
        ));
      enterMode({
        bar, crosshair: false, cancel: () => done(null),
        onMap: (ll) => addPoint(ll),
        onMarker: (id) => {
          const n = Store.get(id);
          if (!n || n.id === from.id || n.id === to.id) return;
          pushHist();
          pts.splice(sel + 1, 0, [n.lat, n.lng]);
          sel = sel + 1;
          draw();
        },
      });
      map.on('zoomend', draw);
      map.fitBounds(L.latLngBounds(all()), { padding: [60, 60], maxZoom: 19 });
      draw();
    });
  }

  return {
    init, render, setTiles, setOverlays, select, highlight, highlightCables, clearHighlight,
    flyTo, showNode, ensureVisible, fitAll, center, goToArea, bounds, locate, placeMode, pickMode, pickAny, showGroup, frameMode, routeMode,
    me: () => me,
    inMode: () => !!mode,
    map: () => map,
    updateLabels,
  };
})();
