'use strict';
/* Логика на мрежата: влакна, сплитери, проследяване, клиенти след даден обект */

const Model = (() => {

  // ------------------------------------------------------------ общи
  function typeDef(node) { return TYPES[node && node.type] || TYPES.other; }
  /** built (изградено, по подразбиране) / planned (планирано) / off (неактивно) */
  function statusOf(o) { return o && (o.status === 'planned' || o.status === 'off') ? o.status : 'built'; }
  function isNet(node) { return !!(node && typeDef(node).net); }

  function nodeLabel(node) {
    if (!node) return '(изтрит)';
    return node.name || (typeDef(node).label + ' без име');
  }

  function scheme() { return FIBER_SCHEMES[Store.config().colors] || FIBER_SCHEMES.tia; }

  /** Цвят на влакно n (1…) — {name, hex, tube, tubeName, tubeHex} */
  function fiberColor(n, total) {
    const sc = scheme();
    const pos = ((n - 1) % 12);
    const tube = Math.floor((n - 1) / 12) + 1;
    const res = { name: sc.names[pos], hex: sc.hex[pos] };
    if ((total || 0) > 12) {
      res.tube = tube;
      res.tubeName = sc.names[(tube - 1) % 12];
      res.tubeHex = sc.hex[(tube - 1) % 12];
    }
    return res;
  }

  function fiberText(n, total) {
    if (n == null) return 'влакно ?';
    const c = fiberColor(n, total);
    if (c.tube) return `влакно ${n} (${c.name}, туба ${c.tube} ${c.tubeName})`;
    return `влакно ${n} (${c.name})`;
  }

  function fiberDot(n, total) {
    if (n == null) return '';
    const c = fiberColor(n, total);
    const tube = c.tube ? `<span class="fdot tube" style="background:${c.tubeHex}"></span>` : '';
    return `${tube}<span class="fdot" style="background:${c.hex}"></span>`;
  }

  // ------------------------------------------------------------ сплитери
  function ratioDef(sp) { return SPLIT_RATIOS.find(r => r.v === String(sp && sp.ratio)) || SPLIT_RATIOS[2]; }
  function splitterPorts(sp) { return ratioDef(sp).ports; }
  function portLoss(sp, p) {
    const r = ratioDef(sp);
    return Array.isArray(r.loss) ? (r.loss[p - 1] || r.loss[0]) : r.loss;
  }
  function portLabel(sp, p) {
    const r = ratioDef(sp);
    return r.pct ? `изход ${p} (${r.pct[p - 1]}%)` : `изход ${p}`;
  }
  function splitterTitle(sp) { return `${sp.name || 'Сплитер'} ${ratioDef(sp).label}`; }
  function findSplitter(node, sid) { return (node && node.splitters || []).find(s => s.id === sid) || null; }

  // ------------------------------------------------------------ кабели
  function incoming(nodeId) { return Store.cablesTo(nodeId); }
  function outgoing(nodeId) { return Store.cablesFrom(nodeId); }
  function feedCable(node) { const l = incoming(node.id); return l.length ? l[0] : null; }
  /**
   * Влакното, по което реално идва сигналът към крайния обект на кабела.
   * Обикновено е „основното“ (★), но ако то не е свързано, а е свързано друго — взимаме него.
   */
  function mainFiber(cable) {
    if (!cable) return 1;
    const map = cable.map || {};
    const main = Number(cable.main) || 1;
    if (map[main]) return main;
    const mapped = Object.keys(map).filter(k => map[k]).map(Number).sort((a, b) => a - b);
    if (mapped.length === 1) return mapped[0];
    if (mapped.length > 1) {
      const to = Store.get(cable.to);
      const used = to ? mapped.filter(f => consumers(to, { t: 'f', c: cable.id, f }).length) : [];
      if (used.length === 1) return used[0];
    }
    return main;
  }
  function srcOf(cable, f) { return cable && cable.map ? cable.map[f] || null : null; }

  function cablePoints(cable) {
    const a = Store.get(cable.from), b = Store.get(cable.to);
    if (!a || !b) return null;
    return [[a.lat, a.lng], ...(cable.path || []), [b.lat, b.lng]];
  }

  function cableGeoLength(cable) {
    const pts = cablePoints(cable);
    if (!pts) return 0;
    let d = 0;
    for (let i = 1; i < pts.length; i++) d += distance(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    return d;
  }

  function cableLength(cable) {
    const manual = parseFloat(String(cable.len || '').replace(',', '.'));
    return manual > 0 ? manual : cableGeoLength(cable);
  }

  function cableTitle(cable) {
    const a = Store.get(cable.from), b = Store.get(cable.to);
    return cable.name ? cable.name : `${nodeLabel(a)} → ${nodeLabel(b)}`;
  }

  // ------------------------------------------------------------ източници
  function sameSrc(a, b) {
    if (!a || !b || a.t !== b.t) return false;
    if (a.t === 'olt') return String(a.p) === String(b.p);
    if (a.t === 'sp') return a.s === b.s && Number(a.p) === Number(b.p);
    if (a.t === 'f') return a.c === b.c && Number(a.f) === Number(b.f);
    return false;
  }

  function srcKey(src) {
    if (!src) return '';
    if (src.t === 'olt') return 'olt|' + src.p;
    if (src.t === 'sp') return `sp|${src.s}|${src.p}`;
    if (src.t === 'f') return `f|${src.c}|${src.f}`;
    return '';
  }

  function parseSrcKey(k) {
    if (!k) return null;
    const p = k.split('|');
    if (p[0] === 'olt') return { t: 'olt', p: p.slice(1).join('|') };
    if (p[0] === 'sp') return { t: 'sp', s: p[1], p: Number(p[2]) };
    if (p[0] === 'f') return { t: 'f', c: p[1], f: Number(p[2]) };
    return null;
  }

  /** Описание на източник в обект node */
  function srcText(node, src) {
    if (!src) return 'не е указано';
    if (src.t === 'olt') return `PON порт ${src.p}`;
    if (src.t === 'sp') {
      const sp = findSplitter(node, src.s);
      return sp ? `${splitterTitle(sp)}, ${portLabel(sp, src.p)}` : 'изтрит сплитер';
    }
    if (src.t === 'f') {
      const c = Store.get(src.c);
      if (!c) return 'изтрит кабел';
      return `${fiberText(src.f, c.fibers)} от кабела от ${nodeLabel(Store.get(c.from))}`;
    }
    return '?';
  }

  /** Какво в обекта node използва даден източник (изходящи влакна и сплитери) */
  function consumers(node, src, exclude) {
    const res = [];
    if (!node || !src) return res;
    for (const c of outgoing(node.id)) {
      for (const [f, s] of Object.entries(c.map || {})) {
        if (exclude && exclude.cable === c.id && Number(exclude.fiber) === Number(f)) continue;
        if (sameSrc(s, src)) res.push({ kind: 'fiber', cable: c, fiber: Number(f) });
      }
    }
    for (const sp of node.splitters || []) {
      if (exclude && exclude.splitter === sp.id) continue;
      if (sameSrc(sp.in, src)) res.push({ kind: 'splitter', splitter: sp });
    }
    return res;
  }

  function consumerText(c) {
    if (c.kind === 'fiber') return `→ ${nodeLabel(Store.get(c.cable.to))}`;
    return `→ ${splitterTitle(c.splitter)}`;
  }

  /**
   * Всички възможни източници в обект node (за падащите менюта):
   * PON портове, изходи на сплитери, влакна на входящите кабели.
   */
  function sourceOptions(node, exclude) {
    const groups = [];
    if (!node) return groups;
    if (node.type === 'olt') {
      const items = (node.ports || []).map(p => {
        const src = { t: 'olt', p };
        return { key: srcKey(src), label: `PON порт ${p}`, used: consumers(node, src, exclude) };
      });
      groups.push({ label: 'PON портове', items });
    }
    for (const sp of node.splitters || []) {
      if (exclude && exclude.splitter === sp.id) continue;
      const items = [];
      for (let p = 1; p <= splitterPorts(sp); p++) {
        const src = { t: 'sp', s: sp.id, p };
        items.push({ key: srcKey(src), label: `${splitterTitle(sp)} — ${portLabel(sp, p)}`, used: consumers(node, src, exclude) });
      }
      groups.push({ label: splitterTitle(sp), items });
    }
    for (const c of incoming(node.id)) {
      const items = [];
      const n = Math.max(1, Number(c.fibers) || 1);
      for (let f = 1; f <= n; f++) {
        const src = { t: 'f', c: c.id, f };
        items.push({ key: srcKey(src), label: `Входящ кабел от ${nodeLabel(Store.get(c.from))} — ${fiberText(f, n)}`, used: consumers(node, src, exclude) });
      }
      groups.push({ label: `Влакна на входящия кабел от ${nodeLabel(Store.get(c.from))}`, items });
    }
    return groups;
  }

  // ------------------------------------------------------------ свободни портове
  function portStats(node) {
    let total = 0, used = 0, firstFree = null;
    for (const sp of node.splitters || []) {
      const n = splitterPorts(sp);
      for (let p = 1; p <= n; p++) {
        total++;
        const src = { t: 'sp', s: sp.id, p };
        if (consumers(node, src).length) used++;
        else if (!firstFree) firstFree = src;
      }
    }
    return { total, used, free: total - used, firstFree };
  }

  function oltPortStats(node) {
    const ports = node.ports || [];
    let used = 0, firstFree = null;
    for (const p of ports) {
      const src = { t: 'olt', p };
      if (consumers(node, src).length) used++;
      else if (!firstFree) firstFree = src;
    }
    return { total: ports.length, used, free: ports.length - used, firstFree };
  }

  // ------------------------------------------------------------ проследяване нагоре
  /**
   * Пътят от обект до OLT.
   * Връща {chain:[{node, info[], loss, uncertain} | {cable, fiber}], complete, oltPort, olt, loss, length}
   */
  function traceUp(startId) {
    const start = Store.get(startId);
    const res = { chain: [], complete: false, oltPort: null, olt: null, loss: 0, length: 0, splitLoss: 0, cables: 0 };
    if (!start) return res;
    res.chain.push({ node: start, info: [], sps: [] });
    if (start.type === 'olt') { res.olt = start; return res; }

    // откъде влиза сигналът в началния обект
    // (за кутия/муфа със сплитер — от входа на първия сплитер; иначе от входящия кабел)
    let cable = null, fiber = null;
    const first = res.chain[0];
    const startSp = (start.splitters || [])[0];
    if (startSp) {
      let guard = 0;
      first.info.push(`${splitterTitle(startSp)}`);
      let inp = startSp.in;
      while (inp && inp.t === 'sp' && guard++ < 10) {
        const sp2 = findSplitter(start, inp.s);
        if (!sp2) { inp = null; break; }
        first.info.push(`← ${splitterTitle(sp2)}, ${portLabel(sp2, inp.p)}`);
        first.sps.push({ sp: sp2, p: inp.p });
        res.splitLoss += portLoss(sp2, inp.p);
        inp = sp2.in;
      }
      if (inp && inp.t === 'f') {
        cable = Store.get(inp.c);
        fiber = inp.f;
        if (cable && cable.to !== start.id) cable = null;
      }
    }
    if (!cable) {
      cable = feedCable(start);
      if (cable) fiber = guessFiber(cable);
    }

    const seen = new Set();
    let guard = 0;
    while (cable && guard++ < 200) {
      const key = cable.id + ':' + fiber;
      if (seen.has(key)) break;
      seen.add(key);
      res.chain.push({ cable, fiber });
      res.length += cableLength(cable);
      res.cables++;
      const P = Store.get(cable.from);
      if (!P) break;
      const hop = { node: P, info: [], uncertain: false, sps: [], via: null };
      res.chain.push(hop);
      const src = fiber != null ? srcOf(cable, fiber) : null;

      if (P.type === 'olt') {
        res.olt = P;
        if (src && src.t === 'olt') {
          res.oltPort = src.p;
          res.complete = true;
          hop.info.push(`PON порт ${src.p}`);
        } else {
          hop.uncertain = true;
          hop.info.push('PON портът не е указан');
        }
        break;
      }

      let s = src, g = 0;
      while (s && s.t === 'sp' && g++ < 10) {
        const sp = findSplitter(P, s.s);
        if (!sp) { s = null; break; }
        hop.info.push(`${splitterTitle(sp)}, ${portLabel(sp, s.p)}`);
        hop.sps.push({ sp, p: s.p });
        hop.via = 'sp';
        res.splitLoss += portLoss(sp, s.p);
        s = sp.in;
      }
      if (s && s.t === 'f') {
        const c2 = Store.get(s.c);
        if (c2 && c2.to === P.id) {
          if (!hop.info.length) hop.info.push(`заварка → ${fiberText(s.f, c2.fibers)}`);
          hop.inFiber = true;
          cable = c2;
          fiber = s.f;
          continue;
        }
      }
      // няма точни данни — продължаваме по кабелите (без влакно)
      hop.uncertain = true;
      if (!hop.info.length) hop.info.push(src || fiber == null ? 'връзката вътре не е указана' : 'не е указано към какво е свързано влакното');
      const inc = incoming(P.id);
      if (!inc.length) break;
      cable = inc[0];
      fiber = guessFiber(cable);
    }

    res.loss = res.splitLoss + res.length / 1000 * LOSS.fiberPerKm + res.cables * LOSS.splice + LOSS.connectors;
    // точното изчисление (типично / най-лошо) — виж optics.js
    if (typeof Optics !== 'undefined') {
      const b = Optics.budget(res);
      res.budget = b;
      res.loss = b.typ;
    }
    return res;
  }

  function guessFiber(cable) {
    return cable ? mainFiber(cable) : null;
  }

  // ------------------------------------------------------------ надолу
  /** Всички клиенти след обекта (по кабелите) */
  function downstreamClients(nodeId) {
    const res = new Map();
    const seen = new Set([nodeId]);
    const queue = [nodeId];
    while (queue.length) {
      const id = queue.shift();
      for (const c of outgoing(id)) {
        const n = Store.get(c.to);
        if (!n || seen.has(n.id)) continue;
        seen.add(n.id);
        if (n.type === 'client') res.set(n.id, n);
        queue.push(n.id);
      }
    }
    return Array.from(res.values()).sort((a, b) => cmpName(a.name, b.name));
  }

  /** Всички обекти след даден обект */
  function downstreamNodes(nodeId) {
    const res = [];
    const seen = new Set([nodeId]);
    const queue = [nodeId];
    while (queue.length) {
      const id = queue.shift();
      for (const c of outgoing(id)) {
        const n = Store.get(c.to);
        if (!n || seen.has(n.id)) continue;
        seen.add(n.id);
        res.push(n);
        queue.push(n.id);
      }
    }
    return res;
  }

  /** Клиенти, които получават сигнал от точно този източник (по влакната) */
  function clientsOfSource(node, src) {
    const acc = new Map();
    const seen = new Set();
    function walk(n, s) {
      const key = n.id + '|' + srcKey(s);
      if (seen.has(key) || seen.size > 20000) return;
      seen.add(key);
      for (const c of consumers(n, s)) {
        if (c.kind === 'fiber') {
          const N = Store.get(c.cable.to);
          if (!N) continue;
          if (N.type === 'client') acc.set(N.id, N);
          else walk(N, { t: 'f', c: c.cable.id, f: c.fiber });
        } else {
          const sp = c.splitter;
          for (let p = 1; p <= splitterPorts(sp); p++) walk(n, { t: 'sp', s: sp.id, p });
        }
      }
    }
    walk(node, src);
    return Array.from(acc.values()).sort((a, b) => cmpName(a.name, b.name));
  }

  /** Клиенти без сигнал, ако кабелът бъде прекъснат */
  function cableAffected(cable) {
    const to = Store.get(cable.to);
    if (!to) return [];
    const list = downstreamClients(to.id);
    if (to.type === 'client') list.unshift(to);
    return list;
  }

  function isConnected(node) {
    if (!isNet(node)) return true;
    if (node.type === 'olt') return true;
    return incoming(node.id).length > 0;
  }

  /** Следващо свободно име за вида, напр. К-16 */
  function nextName(type) {
    const prefix = (TYPES[type] || {}).prefix || '';
    if (!prefix) return '';
    let max = 0;
    for (const n of Store.nodes()) {
      if (n.type !== type || !n.name || !n.name.startsWith(prefix)) continue;
      const num = parseInt(n.name.slice(prefix.length), 10);
      if (!isNaN(num) && num > max) max = num;
    }
    return prefix + (max + 1);
  }

  /** Търсене във всички обекти */
  function search(q, typeFilter) {
    const nq = norm(q);
    const res = [];
    for (const n of Store.nodes()) {
      if (typeFilter && n.type !== typeFilter) continue;
      if (!nq) { res.push({ node: n, hit: '' }); continue; }
      let hit = null;
      if (norm(n.name).includes(nq)) hit = '';
      else {
        for (const [k, v] of Object.entries(n.f || {})) {
          if (norm(v).includes(nq)) { hit = `${k}: ${v}`; break; }
        }
      }
      if (hit === null && norm(typeDef(n).label).includes(nq)) hit = '';
      if (hit !== null) res.push({ node: n, hit });
    }
    res.sort((a, b) => {
      const an = norm(a.node.name).startsWith(nq) ? 0 : 1, bn = norm(b.node.name).startsWith(nq) ? 0 : 1;
      return an - bn || cmpName(a.node.name, b.node.name);
    });
    return res;
  }

  return {
    typeDef, statusOf, isNet, nodeLabel, fiberColor, fiberText, fiberDot,
    ratioDef, splitterPorts, portLoss, portLabel, splitterTitle, findSplitter,
    incoming, outgoing, feedCable, mainFiber, srcOf, cablePoints, cableGeoLength, cableLength, cableTitle,
    sameSrc, srcKey, parseSrcKey, srcText, consumers, consumerText, sourceOptions,
    portStats, oltPortStats, traceUp, guessFiber,
    downstreamClients, downstreamNodes, clientsOfSource, cableAffected, isConnected, nextName, search,
  };
})();
