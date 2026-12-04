'use strict';
/* Excel файлове (.xlsx): запис и четене. Малък ZIP + XML, без външни библиотеки. */

const XLSX = (() => {
  // ------------------------------------------------------------ ZIP
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(b) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  const enc = new TextEncoder();

  /** files: [{name, data: Uint8Array|string}] → Uint8Array (без компресия) */
  function zip(files) {
    const parts = [], central = [];
    let off = 0;
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const name = enc.encode(f.name);
      const raw = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      const crc = crc32(raw);
      const data = f.comp || raw;
      const method = f.comp ? 8 : 0;
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, method, true);
      lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true); lh.setUint32(22, raw.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true);
      ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true); ch.setUint32(24, raw.length, true); ch.setUint16(28, name.length, true);
      ch.setUint32(42, off, true);
      central.push(new Uint8Array(ch.buffer), name);
      off += 30 + name.length + data.length;
    }
    const cSize = central.reduce((a, b) => a + b.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cSize, true); end.setUint32(16, off, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
    let p = 0;
    for (const a of all) { out.set(a, p); p += a.length; }
    return out;
  }

  /** Свива файловете (deflate), ако устройството го може; иначе ги оставя както са */
  async function zipSmall(files) {
    if (typeof CompressionStream === 'undefined') return zip(files);
    try {
      const out = [];
      for (const f of files) {
        const raw = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
        const cs = new CompressionStream('deflate-raw');
        const comp = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(cs)).arrayBuffer());
        out.push({ name: f.name, data: raw, comp: comp.length < raw.length ? comp : null });
      }
      return zip(out);
    } catch (e) {
      return zip(files);
    }
  }

  async function inflateRaw(data) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Това устройство не може да отвори .xlsx — запазете файла като CSV');
    const ds = new DecompressionStream('deflate-raw');
    const buf = await new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(buf);
  }

  /** Uint8Array → {име: Uint8Array} */
  async function unzip(buf) {
    const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let e = buf.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Файлът не е Excel (.xlsx)');
    const count = v.getUint16(e + 10, true);
    let p = v.getUint32(e + 16, true);
    const out = {};
    const dec = new TextDecoder();
    for (let i = 0; i < count; i++) {
      const method = v.getUint16(p + 10, true);
      const csize = v.getUint32(p + 20, true);
      const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
      const loff = v.getUint32(p + 42, true);
      const name = dec.decode(buf.subarray(p + 46, p + 46 + nlen));
      const lnl = v.getUint16(loff + 26, true), lxl = v.getUint16(loff + 28, true);
      const start = loff + 30 + lnl + lxl;
      const raw = buf.subarray(start, start + csize);
      out[name] = { method, raw };
      p += 46 + nlen + xlen + clen;
    }
    return {
      names: Object.keys(out),
      async get(name) {
        const f = out[name];
        if (!f) return null;
        if (f.method === 0) return f.raw;
        if (f.method === 8) return inflateRaw(f.raw);
        throw new Error('Непознат формат на компресия');
      },
      async text(name) { const b = await this.get(name); return b ? dec.decode(b) : null; },
    };
  }

  // ------------------------------------------------------------ запис
  const esc = (s) => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function safeSheetName(n, used) {
    let s = String(n || 'Лист').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Лист';
    let k = s, i = 2;
    while (used.has(k)) k = s.slice(0, 28) + ' ' + (i++);
    used.add(k);
    return k;
  }

  /**
   * sheets: [{ name, cols: [{title, width}], rows: [ [..] | {cells:[..], bold:true, level:1} ] }]
   * Числата остават числа, всичко друго е текст.
   */
  function build(sheets, opts) {
    const used = new Set();
    const files = [];
    const names = sheets.map(s => safeSheetName(s.name, used));
    files.push({ name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      '</Types>' });
    files.push({ name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' });
    files.push({ name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' });
    files.push({ name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` });
    // стилове: 0 обикновен, 1 заглавие, 2 удебелен ред с фон, 3 червен текст, 4 оранжев текст, 5 зелен текст
    files.push({ name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font>' +
      '<font><sz val="11"/><color rgb="FFC62828"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FFB45309"/><name val="Calibri"/></font></fonts>' +
      '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FF0B3C8C"/><bgColor indexed="64"/></patternFill></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFE3ECF8"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="2"><border/><border><bottom style="thin"><color rgb="FFB8C4D6"/></bottom></border></borders>' +
      '<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6">' +
      '<xf fontId="0" fillId="0" borderId="0"/>' +
      '<xf fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1"><alignment vertical="center" wrapText="1"/></xf>' +
      '<xf fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>' +
      '<xf fontId="3" fillId="0" borderId="0" applyFont="1"/>' +
      '<xf fontId="4" fillId="0" borderId="0" applyFont="1"/>' +
      '<xf fontId="0" fillId="0" borderId="0"/>' +
      '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' });
    sheets.forEach((s, si) => {
      const cols = s.cols || [];
      let x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
        '<sheetFormatPr defaultRowHeight="15"/>';
      if (cols.length) x += '<cols>' + cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 14}" customWidth="1"/>`).join('') + '</cols>';
      x += '<sheetData>';
      const all = [{ cells: cols.map(c => c.title), style: 1 }, ...(s.rows || [])];
      all.forEach((r, ri) => {
        const row = Array.isArray(r) ? { cells: r } : r;
        const st = row.style || (row.bold ? 2 : 0);
        x += `<row r="${ri + 1}"${row.level ? ` outlineLevel="${row.level}"` : ''}${ri === 0 ? ' ht="30" customHeight="1"' : ''}>`;
        row.cells.forEach((v, ci) => {
          if (v == null || v === '') { if (st) x += `<c r="${colName(ci)}${ri + 1}" s="${st}"/>`; return; }
          const ref = colName(ci) + (ri + 1);
          const cst = row.cellStyles && row.cellStyles[ci] != null ? row.cellStyles[ci] : st;
          const sAttr = cst ? ` s="${cst}"` : '';
          if (typeof v === 'number' && isFinite(v)) x += `<c r="${ref}"${sAttr}><v>${v}</v></c>`;
          else x += `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
        });
        x += '</row>';
      });
      x += '</sheetData>';
      if (cols.length && (s.rows || []).length) x += `<autoFilter ref="A1:${colName(cols.length - 1)}${(s.rows || []).length + 1}"/>`;
      x += '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>';
      files.push({ name: `xl/worksheets/sheet${si + 1}.xml`, data: x });
    });
    return opts && opts.files ? files : zip(files);
  }

  // ------------------------------------------------------------ четене
  function colIndex(ref) {
    const m = /^([A-Z]+)/.exec(ref || '');
    if (!m) return 0;
    let n = 0;
    for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }

  /** ArrayBuffer → [{name, rows:[[...]]}] */
  async function read(arrayBuffer) {
    const z = await unzip(new Uint8Array(arrayBuffer));
    const P = new DOMParser();
    const doc = (t) => P.parseFromString(t, 'application/xml');
    const shared = [];
    const ss = await z.text('xl/sharedStrings.xml');
    if (ss) {
      for (const si of doc(ss).getElementsByTagName('si')) {
        shared.push(Array.from(si.getElementsByTagName('t')).map(t => t.textContent).join(''));
      }
    }
    const wb = doc(await z.text('xl/workbook.xml') || '<x/>');
    const rels = doc(await z.text('xl/_rels/workbook.xml.rels') || '<x/>');
    const target = {};
    for (const r of rels.getElementsByTagName('Relationship')) target[r.getAttribute('Id')] = r.getAttribute('Target');
    const out = [];
    for (const sh of wb.getElementsByTagName('sheet')) {
      const rid = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      let t = target[rid] || '';
      t = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
      const xml = await z.text(t);
      if (!xml) continue;
      const rows = [];
      for (const r of doc(xml).getElementsByTagName('row')) {
        const ri = (Number(r.getAttribute('r')) || rows.length + 1) - 1;
        const row = [];
        for (const c of r.getElementsByTagName('c')) {
          const ci = colIndex(c.getAttribute('r'));
          const type = c.getAttribute('t');
          const vEl = c.getElementsByTagName('v')[0];
          let v = vEl ? vEl.textContent : '';
          if (type === 's') v = shared[Number(v)] || '';
          else if (type === 'inlineStr') v = Array.from(c.getElementsByTagName('t')).map(x => x.textContent).join('');
          else if (type === 'b') v = v === '1' ? 'да' : 'не';
          row[ci] = v;
        }
        rows[ri] = row;
      }
      out.push({ name: sh.getAttribute('name'), rows: Array.from(rows, r => Array.from(r || [], x => x == null ? '' : String(x))) });
    }
    return out;
  }

  /** CSV (; , или таб) → редове */
  function parseCsv(text) {
    text = text.replace(/^﻿/, '');
    const first = text.split(/\r?\n/, 1)[0] || '';
    const delim = [';', '\t', ','].map(d => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"' && cell === '') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  /** Като build, но свит — файлът е няколко пъти по-малък */
  async function buildSmall(sheets) { return zipSmall(build(sheets, { files: true })); }

  return { build, buildSmall, read, parseCsv, zip, unzip, crc32 };
})();
