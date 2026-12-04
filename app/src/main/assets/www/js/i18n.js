'use strict';
/*
 * Език на приложението (български / английски).
 *
 * Текстовете в кода са на български. На английски се превеждат, когато се покажат на
 * екрана: следим какво се добавя в страницата и сменяме текста по речника от lang-en.js.
 * Така не се пипа всеки ред от кода. Данните (имена, адреси, бележки) не се превеждат —
 * в речника ги няма, освен ако не съвпадат дума по дума с текст от приложението.
 *
 * Речникът:  'български текст': 'English text'
 *            'Изтеглени {0} обекта ✓': 'Downloaded {0} objects ✓'   ({0}, {1}… са стойности)
 */
const I18N = (() => {
  const LANGS = { bg: 'Български', en: 'English' };
  const CYR = /[Ѐ-ӿ]/;
  const KEY = 'ponkarta.settings';
  let lang = 'bg';
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (LANGS[s.lang]) lang = s.lang;
    // ново пускане: по езика на телефона; вече ползвано приложение без избор остава на български
    else if (!s.onboarded) {
      const langs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'bg']);
      lang = langs.some(l => /^bg\b/i.test(l)) ? 'bg' : 'en';
    }
  } catch (e) { /* */ }

  const dict = new Map();
  const rules = [];
  const phraseMap = new Map();
  let phraseRx = null;
  const cache = new Map();
  const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const isWordChar = (c) => /[\p{L}\d]/u.test(c || '');

  function compile() {
    const src = window.LANG_EN || {};
    for (const [k0, v] of Object.entries(src)) {
      const k = norm(k0);
      if (!/\{\d\}/.test(k)) { dict.set(k, v); continue; }
      const literal = k.replace(/\{\d\}/g, '');
      const letters = (literal.match(/\p{L}/gu) || []).length;
      // кратките шаблони („{0} м“, „{0} от {1}“) хващат само числа, за да не пипат данни
      const any = letters >= 3 || /[:·→]/.test(literal) ? '(.*?)' : '([-−+]?[\\d][\\d.,  ]*)';
      const groups = [];
      let pattern = '';
      let prevPh = false;
      for (const part of k.split(/(\{\d\})/)) {
        const m = /^\{(\d)\}$/.exec(part);
        if (m) {
          if (!prevPh) { pattern += any; groups.push(Number(m[1])); }
          prevPh = true;
        } else if (part) {
          pattern += esc(part);
          prevPh = false;
        }
      }
      rules.push({ rx: new RegExp('^' + pattern + '$', 'u'), groups, out: v, weight: literal.length });
    }
    rules.sort((a, b) => b.weight - a.weight);
    // за текст, сглобен от няколко парчета („Грешка: “ + съобщение)
    const keys = Array.from(dict.keys()).filter(k => k.length >= 3 && CYR.test(k)).sort((a, b) => b.length - a.length);
    keys.forEach(k => phraseMap.set(k, dict.get(k)));
    if (keys.length) {
      phraseRx = new RegExp(keys.map(k => (isWordChar(k[0]) ? '(?<![\\p{L}\\d])' : '') + esc(k) + (isWordChar(k[k.length - 1]) ? '(?![\\p{L}\\d])' : '')).join('|'), 'gu');
    }
  }

  /** Остана ли български, който не е код („К-7“, „С1“) */
  function leftover(s) {
    return CYR.test(s.replace(/[\p{L}\d-]*\d[\p{L}\d-]*/gu, ''));
  }

  // мерни единици след число
  const UNITS = [[/(\d)\s?км(?![\p{L}])/gu, '$1 km'], [/(\d)\s?м(?![\p{L}])/gu, '$1 m'], [/(\d)\s?мин(?![\p{L}])/gu, '$1 min'],
    [/(\d)\s?вл\./gu, '$1 f.'], [/(\d)\s?бр\./gu, '$1 pcs'], [/(\d)\s?кл\./gu, '$1 cust.']];

  /** Текст от няколко части („А · Б“, „Изречение. Изречение.“) — всяка поотделно */
  function pieces(core, depth) {
    for (const sep of [/(\s*·\s*|\s+→\s+)/, /(?<=[.!?:])(\s+)(?=\S)/]) {
      const parts = core.split(sep);
      if (parts.length < 2) continue;
      let changed = false;
      const res = parts.map((p, i) => {
        if (i % 2 || !CYR.test(p)) return p;
        const r = tr(p, depth + 1, false);
        if (r !== p) changed = true;
        return r;
      });
      return changed ? res.join('') : undefined;
    }
    return undefined;
  }

  function tr(s, depth, strict) {
    const lead = s.match(/^\s*/)[0];
    const trail = s.length > lead.length ? s.match(/\s*$/)[0] : '';
    const core = norm(s);
    if (!core || !CYR.test(core)) return s;
    let out = dict.get(core);
    if (out === undefined && depth < 6) {
      for (const r of rules) {
        const m = r.rx.exec(core);
        if (!m) continue;
        out = r.out.replace(/\{(\d)\}/g, (_, i) => {
          const j = r.groups.indexOf(Number(i));
          return j < 0 ? '' : tr(m[j + 1], depth + 1, strict);
        });
        break;
      }
    }
    if (out === undefined && !strict && phraseRx) {
      let cand = core.replace(phraseRx, (m) => phraseMap.get(m));
      for (const [rx, to] of UNITS) cand = cand.replace(rx, to);
      if (!leftover(cand)) out = cand;
    }
    if (out === undefined && !strict && depth < 6) out = pieces(core, depth);
    if (out === undefined) return s;
    return lead + out + trail;
  }

  /** Превод на текст. strict: без сглобяване от парчета (за клетки в Excel) */
  function t(s, strict) {
    if (lang === 'bg' || s == null) return s;
    s = String(s);
    if (!CYR.test(s)) return s;
    const key = strict ? '\u0001' + s : s;
    let r = cache.get(key);
    if (r === undefined) {
      r = tr(s, 0, !!strict);
      if (cache.size > 20000) cache.clear();
      cache.set(key, r);
    }
    return r;
  }

  /** Многоредов текст (за споделяне) — ред по ред */
  function text(s) {
    if (lang === 'bg' || s == null) return s;
    return String(s).split('\n').map(l => t(l)).join('\n');
  }

  // ------------------------------------------------------------ екранът
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE']);

  function inSkip(el) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (SKIP.has(e.tagName) || e.hasAttribute('data-notr') || e.isContentEditable) return true;
    }
    return false;
  }
  function fixText(node) {
    const v = node.nodeValue;
    if (!v || !CYR.test(v)) return;
    const r = t(v);
    if (r !== v) node.nodeValue = r;
  }
  function fixAttr(el, a) {
    const v = el.getAttribute(a);
    if (!v || !CYR.test(v)) return;
    const r = t(v);
    if (r !== v) el.setAttribute(a, r);
  }
  const filter = {
    acceptNode: (n) => {
      if (n.nodeType !== 1) return NodeFilter.FILTER_ACCEPT;
      if (n.tagName === 'TEXTAREA' && !inSkip(n.parentElement)) ATTRS.forEach(a => fixAttr(n, a));
      return SKIP.has(n.tagName) || n.hasAttribute('data-notr') || n.isContentEditable ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  };
  function walk(root) {
    if (root.nodeType === 3) { if (!inSkip(root.parentElement)) fixText(root); return; }
    if (root.nodeType !== 1) return;
    if (root.tagName === 'TEXTAREA' && !inSkip(root.parentElement)) { ATTRS.forEach(a => fixAttr(root, a)); return; }
    if (inSkip(root)) return;
    ATTRS.forEach(a => fixAttr(root, a));
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, filter);
    let n;
    while ((n = tw.nextNode())) {
      if (n.nodeType === 3) fixText(n);
      else for (const a of ATTRS) if (n.hasAttribute(a)) fixAttr(n, a);
    }
  }

  function start() {
    try { if (window.AndroidBridge && window.AndroidBridge.setLang) window.AndroidBridge.setLang(lang); } catch (e) { /* стара версия */ }
    if (lang === 'bg') return;
    compile();
    document.documentElement.lang = lang;
    walk(document.documentElement);
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'childList') m.addedNodes.forEach(walk);
        else if (m.type === 'characterData') { if (!inSkip(m.target.parentElement)) fixText(m.target); }
        else if (m.type === 'attributes' && !inSkip(m.target.tagName === 'TEXTAREA' ? m.target.parentElement : m.target)) fixAttr(m.target, m.attributeName);
      }
    }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  /** Смяна на езика — презарежда приложението */
  function set(l) {
    if (!LANGS[l] || l === lang) return;
    if (typeof Settings !== 'undefined') Settings.set('lang', l);
    else {
      try {
        const s = JSON.parse(localStorage.getItem(KEY) || '{}');
        s.lang = l;
        localStorage.setItem(KEY, JSON.stringify(s));
      } catch (e) { /* */ }
    }
    location.reload();
  }

  return { LANGS, t, text, set, start, lang: () => lang, isEn: () => lang === 'en' };
})();

// текстовете от index.html се превеждат веднага; останалото — както се появява
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => I18N.start(), { once: true });
else I18N.start();
