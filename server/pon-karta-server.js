#!/usr/bin/env node
/*
 * PON Карта — сървър за синхронизация на ваш компютър/сървър (вместо Google Drive).
 * PON Karta — sync server for your own machine (instead of Google Drive).
 *
 * Пуска СЪЩИЯ код като Google скрипта (google-apps-script/Code.gs), но данните се пазят
 * в папка на диска. Нужен е само Node.js 18+ (без допълнителни пакети).
 *
 *   PON_PASSWORD=вашата-парола node server/pon-karta-server.js
 *
 * Настройки (променливи на средата):
 *   PON_PASSWORD  — паролата (задължително)
 *   PORT          — порт, по подразбиране 8080
 *   DATA_DIR      — къде да се пазят данните, по подразбиране ./pon-karta-data
 *   WWW_DIR       — папка с уеб версията на приложението (по желание); отваря се на http://сървър:порт/
 *   TZ_NAME       — часова зона за нощния архив, по подразбиране Europe/Sofia
 *
 * В приложението: Настройки → Синхронизация → Адрес:  http://сървър:8080/api  (или https://… зад nginx/caddy)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const vm = require('vm');
const zlib = require('zlib');
const crypto = require('crypto');

const PASSWORD = process.env.PON_PASSWORD;
if (!PASSWORD) {
  console.error('Липсва парола: стартирайте с PON_PASSWORD=... / Missing PON_PASSWORD environment variable.');
  process.exit(1);
}
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = path.resolve(process.env.DATA_DIR || './pon-karta-data');
const DRIVE = path.join(DATA_DIR, 'drive');
const WWW_DIR = process.env.WWW_DIR ? path.resolve(process.env.WWW_DIR) : null;
const TZ_NAME = process.env.TZ_NAME || 'Europe/Sofia';
const CODE = process.env.CODE_GS || path.join(__dirname, '..', 'google-apps-script', 'Code.gs');

fs.mkdirSync(DRIVE, { recursive: true });

// ------------------------------------------------------------------ „Google“ услуги върху файловата система
const rel = (p) => path.relative(DRIVE, p).split(path.sep).join('/');
const abs = (id) => {
  const p = path.resolve(DRIVE, String(id).replace(/^[df]:/, ''));
  if (p !== DRIVE && !p.startsWith(DRIVE + path.sep)) throw new Error('bad id');
  return p;
};
const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };

function blob(bytes, mime, name) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(typeof bytes === 'string' ? bytes : Uint8Array.from(bytes || [], (b) => b & 255));
  return {
    bytes: buf, mime, name,
    getBytes: () => buf,
    getDataAsString: () => buf.toString('utf8'),
    getName: () => name,
  };
}

function writeAtomic(p, data) {
  const tmp = p + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, p);
}

function FileObj(p) {
  return {
    getId: () => 'f:' + rel(p),
    getName: () => path.basename(p),
    isTrashed: () => !fs.existsSync(p),
    setTrashed: (v) => { if (v && fs.existsSync(p)) fs.unlinkSync(p); },
    getBlob: () => blob(fs.readFileSync(p), '', path.basename(p)),
    setContent: (txt) => writeAtomic(p, txt),
    makeCopy: (name, dest) => { const q = path.join(dest._p, name); fs.copyFileSync(p, q); return FileObj(q); },
    getUrl: () => 'file://' + p,
  };
}

function FolderObj(p) {
  const list = (pred) => fs.existsSync(p) ? fs.readdirSync(p).filter((n) => !n.includes('.tmp-')).map((n) => path.join(p, n)).filter(pred) : [];
  const isDir = (q) => fs.statSync(q).isDirectory();
  return {
    _p: p,
    getId: () => 'd:' + rel(p),
    getName: () => path.basename(p),
    getUrl: () => 'file://' + p,
    isTrashed: () => !fs.existsSync(p),
    setTrashed: (v) => { if (v) fs.rmSync(p, { recursive: true, force: true }); },
    getFolders: () => iter(list(isDir).map(FolderObj)),
    getFoldersByName: (name) => iter(list((q) => isDir(q) && path.basename(q) === name).map(FolderObj)),
    getFilesByName: (name) => iter(list((q) => !isDir(q) && path.basename(q) === name).map(FileObj)),
    createFolder: (name) => { const q = path.join(p, name); fs.mkdirSync(q, { recursive: true }); return FolderObj(q); },
    createFile: (a, b) => {
      const name = typeof a === 'string' ? a : a.name;
      const data = typeof a === 'string' ? (b || '') : a.bytes;
      const q = path.join(p, name);
      writeAtomic(q, data);
      return FileObj(q);
    },
  };
}

const PROPS_FILE = path.join(DATA_DIR, 'properties.json');
let props = {};
try { props = JSON.parse(fs.readFileSync(PROPS_FILE, 'utf8')); } catch (e) { props = {}; }

const cache = new Map();

const services = {
  DriveApp: {
    getRootFolder: () => FolderObj(DRIVE),
    getFolderById: (id) => { const p = abs(id); if (!fs.existsSync(p)) throw new Error('not found'); return FolderObj(p); },
    getFileById: (id) => { const p = abs(id); if (!fs.existsSync(p)) throw new Error('not found'); return FileObj(p); },
  },
  PropertiesService: {
    getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null),
      setProperty: (k, v) => { props[k] = String(v); writeAtomic(PROPS_FILE, JSON.stringify(props)); },
    }),
  },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, // Node е еднонишков — заявките се изпълняват една по една
  CacheService: {
    getScriptCache: () => ({
      put: (k, v, ttl) => cache.set(k, { v, until: Date.now() + (ttl || 600) * 1000 }),
      getAll: (keys) => {
        const o = {};
        keys.forEach((k) => { const e = cache.get(k); if (e && e.until > Date.now()) o[k] = e.v; });
        return o;
      },
      removeAll: (keys) => keys.forEach((k) => cache.delete(k)),
    }),
  },
  ContentService: { MimeType: { JSON: 'application/json' }, createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
  Utilities: {
    getUuid: () => crypto.randomUUID(),
    base64Decode: (s) => Buffer.from(String(s), 'base64'),
    base64DecodeWebSafe: (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64'),
    base64Encode: (b) => Buffer.from(b).toString('base64'),
    newBlob: (bytes, mime, name) => blob(bytes, mime, name),
    ungzip: (b) => blob(zlib.gunzipSync(b.bytes), 'application/octet-stream', ''),
    formatDate: (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || TZ_NAME, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d),
  },
  Session: { getScriptTimeZone: () => TZ_NAME },
  ScriptApp: { getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: () => ({ timeBased: () => ({ everyDays: () => ({ atHour: () => ({ create() {} }) }) }) }) },
  Logger: { log: (...a) => console.log(new Date().toISOString(), ...a) },
  console,
};

// Зареждаме Code.gs с паролата от средата
let src = fs.readFileSync(CODE, 'utf8');
src = src.replace(/const PASSWORD = '[^']*';/, 'const PASSWORD = ' + JSON.stringify(PASSWORD) + ';');
const ctx = vm.createContext(Object.assign({}, services));
vm.runInContext(src, ctx, { filename: 'Code.gs' });

// ------------------------------------------------------------------ нощен архив (вместо тригер в Google)
let lastBackupDay = '';
function maybeBackup() {
  const now = new Date();
  const day = services.Utilities.formatDate(now, TZ_NAME);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ_NAME, hour: '2-digit', hour12: false }).format(now));
  if (hour >= 3 && day !== lastBackupDay) {
    lastBackupDay = day;
    try { ctx.nightly(); console.log(new Date().toISOString(), 'Нощен архив: готово / nightly backup done'); }
    catch (e) { console.error('Нощен архив: грешка', e); }
  }
}
if (require.main === module) setInterval(maybeBackup, 10 * 60 * 1000);

// ------------------------------------------------------------------ HTTP
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };

function send(res, status, body, type, extra) {
  res.writeHead(status, Object.assign({
    'Content-Type': type || 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  }, extra || {}));
  res.end(body);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') return send(res, 204, '');
  if (u.pathname === '/api' || u.pathname === '/api/') {
    if (req.method === 'POST') {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => { size += c.length; if (size > 80 * 1024 * 1024) req.destroy(); else chunks.push(c); });
      req.on('end', () => {
        try { send(res, 200, ctx.doPost({ postData: { contents: Buffer.concat(chunks).toString('utf8') } }).t); }
        catch (e) { send(res, 500, JSON.stringify({ ok: false, error: String(e.message || e) })); }
      });
      return;
    }
    const parameter = {};
    for (const [k, v] of u.searchParams) parameter[k] = v;
    try { return send(res, 200, ctx.doGet({ parameter }).t); }
    catch (e) { return send(res, 500, JSON.stringify({ ok: false, error: String(e.message || e) })); }
  }
  // уеб версията на приложението (по желание)
  if (WWW_DIR && req.method === 'GET') {
    const p = path.resolve(WWW_DIR, '.' + decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
    if (p.startsWith(WWW_DIR) && fs.existsSync(p) && fs.statSync(p).isFile()) {
      return send(res, 200, fs.readFileSync(p), MIME[path.extname(p)] || 'application/octet-stream', { 'Cache-Control': 'no-cache' });
    }
  }
  if (u.pathname === '/') return send(res, 200, JSON.stringify({ ok: true, app: 'PON Карта', message: 'Синхронизацията е на /api' }));
  send(res, 404, JSON.stringify({ ok: false, error: 'Not found' }));
});

if (require.main !== module) module.exports = { ctx, server };
else server.listen(PORT, () => {
  console.log(`PON Карта сървър: http://0.0.0.0:${PORT}/api  (данни: ${DATA_DIR})`);
  if (WWW_DIR) console.log(`Уеб версия: http://0.0.0.0:${PORT}/`);
  maybeBackup();
});
