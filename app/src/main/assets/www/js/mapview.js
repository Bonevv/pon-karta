'use strict';
/* Картата: маркери, кабели, GPS, режими за избор на място / обект / трасе */

const MapView = (() => {
  let map, tiles, markerLayer, cableLayer, hlLayer, tempLayer, meLayer, cableRenderer, hlRenderer;
  const markers = new Map();
  const lines = new Map();
  let selectedId = null;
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
    cableRenderer = L.canvas({ padding: 0.4, tolerance: 12 });
    map.createPane('hl');
    map.getPane('hl').style.zIndex = 450;
    map.getPane('hl').style.pointerEvents = 'none';
    hlRenderer = L.svg({ pane: 'hl', padding: 0.5 });
    cableLayer = L.layerGroup().addTo(map);
    hlLayer = L.layerGroup().addTo(map);
    markerLayer = L.layerGroup().addTo(map);
    tempLayer = L.layerGroup().addTo(map);
    meLayer = L.layerGroup().addTo(map);

    map.on('moveend', debounce(() => {
      const c = map.getCenter();
      Settings.set('view', { lat: c.lat, lng: c.lng, zoom: map.getZoom() });
    }, 600));
    map.on('zoomend', updateLabels);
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

  function cableStyle(c) {
    const to = Store.get(c.to);
    const drop = to && to.type === 'client';
    const n = Number(c.fibers) || 1;
    if (drop) return { color: '#2E7D32', weight: 2.5, opacity: 0.9, dashArray: '6 5' };
    return { color: '#1565C0', weight: n >= 96 ? 6 : n >= 48 ? 5 : n >= 12 ? 4 : 3, opacity: 0.85 };
  }

  function render() {
    if (!map) return;
    const layers = Settings.get('layers');
    const seen = new Set();
    for (const n of Store.nodes()) {
      if (!layers[n.type]) continue;
      if (typeof n.lat !== 'number' || typeof n.lng !== 'number') continue;
      seen.add(n.id);
      const ps = TYPES[n.type] && TYPES[n.type].splitters && (n.splitters || []).length ? Model.portStats(n) : null;
      const warn = Model.isNet(n) && !Model.isConnected(n);
      const sel = n.id === selectedId;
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

    const seenC = new Set();
    if (layers.cables) {
      for (const c of Store.cables()) {
        const pts = Model.cablePoints(c);
        if (!pts) continue;
        const to = Store.get(c.to), from = Store.get(c.from);
        if (!layers[to.type] && !layers[from.type]) continue;
        seenC.add(c.id);
        const st = cableStyle(c);
        const sig = JSON.stringify(pts) + JSON.stringify(st);
        const cur = lines.get(c.id);
        if (cur && cur.sig === sig) continue;
        if (cur) cableLayer.removeLayer(cur.line);
        const id = c.id;
        const line = L.polyline(pts, Object.assign({ renderer: cableRenderer, interactive: true }, st));
        line.on('click', (e) => { L.DomEvent.stopPropagation(e); onCableClick(id, e); });
        line.addTo(cableLayer);
        lines.set(id, { line, sig });
      }
    }
    for (const [id, l] of lines) {
      if (!seenC.has(id)) { cableLayer.removeLayer(l.line); lines.delete(id); }
    }
    updateLabels();
  }

  function select(id) {
    if (selectedId === id) return;
    selectedId = id;
    render();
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
    init, render, setTiles, select, highlight, highlightCables, clearHighlight,
    flyTo, showNode, ensureVisible, fitAll, center, locate, placeMode, pickMode, routeMode,
    me: () => me,
    inMode: () => !!mode,
    map: () => map,
    updateLabels,
  };
})();
