/**
 * PON Карта — сървър за синхронизация в Google Drive.
 * Версия на протокола: 2 (заявките идват с GET, на части при нужда).
 *
 * КАК СЕ ИНСТАЛИРА (веднъж):
 *   1. Влезте в Google акаунта, в чийто Drive ще се пазят данните.
 *   2. Отворете https://script.google.com и натиснете „New project“ (Нов проект).
 *   3. Изтрийте всичко в Code.gs и поставете целия този файл.
 *   4. Сменете паролата на реда PASSWORD отдолу и запазете (Ctrl+S).
 *   5. Deploy → New deployment → вид „Web app“:
 *        Execute as: Me
 *        Who has access: Anyone
 *      Deploy → разрешете достъпа → копирайте Web app URL (завършва на /exec).
 *   6. В приложението: Меню → Настройки → Синхронизация → поставете адреса и паролата.
 *
 * АКО СМЕНЯТЕ ТОЗИ ФАЙЛ ПО-КЪСНО:
 *   Поставете новия текст, НО ЗАПАЗЕТЕ СВОЯТА ПАРОЛА на реда PASSWORD.
 *   После Deploy → Manage deployments → молив → Version: New version → Deploy.
 *   Адресът остава същият.
 *
 * Данните се пазят в папка „PON Карта“ в Drive на този акаунт:
 *   meta.json, data-00.json … data-15.json — обектите
 *   Снимки/ — снимките (JPEG)
 */

// ↓↓↓ СМЕНЕТЕ ПАРОЛАТА ↓↓↓
const PASSWORD = 'СМЕНИ-МЕ';

const ROOT_FOLDER_NAME = 'PON Карта';
const PHOTOS_FOLDER_NAME = 'Снимки';
const SHARDS = 16;
const API = 2;
const MAX_PART = 9000;
const BACKUP_FOLDER_NAME = 'Архив';
const BACKUP_DAYS = 7;    // архив за всеки от последните 7 дни
const BACKUP_WEEKS = 5;   // + по един за всяка от последните 5 недели
const TRASH_DAYS = 30;    // изтритите обекти могат да се върнат 30 дни

// ------------------------------------------------------------------ вход

/**
 * GET заявки:
 *   ?z=1&p=...              цялата заявка (gzip + base64), ако е малка
 *   ?u=ID&i=0&n=5&z=1&d=... част i от n на голяма заявка
 *   без параметри           проверка, че сървърът работи
 */
function doGet(e) {
  var q = (e && e.parameter) || {};
  if (q.u) return json_(part_(q));
  if (q.p) return json_(handleEncoded_(q.p, q.z));
  return json_({ ok: true, app: 'PON Карта', api: API, message: 'Сървърът за синхронизация работи.' });
}

/** Стар начин (POST) — оставен за съвместимост */
function doPost(e) {
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, api: API, error: 'Невалидна заявка' });
  }
  return json_(handle_(req));
}

function handleEncoded_(p, z) {
  var txt;
  try {
    var bytes = Utilities.base64DecodeWebSafe(String(p));
    txt = z === '1'
      ? Utilities.ungzip(Utilities.newBlob(bytes, 'application/x-gzip')).getDataAsString('UTF-8')
      : Utilities.newBlob(bytes).getDataAsString('UTF-8');
  } catch (err) {
    return { ok: false, api: API, error: 'Невалидна заявка (не се разчита)' };
  }
  var req;
  try { req = JSON.parse(txt); } catch (err) { return { ok: false, api: API, error: 'Невалидна заявка' }; }
  return handle_(req);
}

/** Голяма заявка, пратена на части. Частите стоят 15 минути в кеша. */
function part_(q) {
  var id = String(q.u || '');
  var i = Number(q.i), n = Number(q.n);
  var d = String(q.d || '');
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(id) || !(n > 0 && n <= 3000) || !(i >= 0 && i < n) || d.length > MAX_PART) {
    return { ok: false, api: API, error: 'Невалидна част от заявка' };
  }
  var cache = CacheService.getScriptCache();
  cache.put('pk:' + id + ':' + i, d, 900);
  if (i < n - 1) return { ok: true, api: API, part: i };

  var keys = [];
  for (var k = 0; k < n; k++) keys.push('pk:' + id + ':' + k);
  var got = {};
  for (var j = 0; j < keys.length; j += 100) {
    var chunk = cache.getAll(keys.slice(j, j + 100));
    for (var key in chunk) got[key] = chunk[key];
  }
  var missing = [];
  for (var m = 0; m < keys.length; m++) if (got[keys[m]] == null) missing.push(m);
  if (missing.length) return { ok: false, api: API, missing: missing, error: 'Липсват части от заявката. Опитайте пак.' };
  var all = keys.map(function (key) { return got[key]; }).join('');
  for (var r = 0; r < keys.length; r += 100) cache.removeAll(keys.slice(r, r + 100));
  return handleEncoded_(all, q.z);
}

function handle_(req) {
  if (PASSWORD === 'СМЕНИ-МЕ') {
    return { ok: false, api: API, error: 'Сменете паролата в скрипта (ред PASSWORD) и го внедрете отново' };
  }
  if (!req || req.password !== PASSWORD) {
    return { ok: false, api: API, error: 'Грешна парола' };
  }
  try {
    var res;
    switch (req.action) {
      case 'ping': res = ping_(); break;
      case 'sync': res = sync_(req); break;
      case 'putPhoto': res = putPhoto_(req); break;
      case 'getPhoto': res = getPhoto_(req); break;
      default: res = { ok: false, error: 'Непознато действие' };
    }
    res.api = API;
    return res;
  } catch (err) {
    return { ok: false, api: API, error: 'Сървърна грешка: ' + (err && err.message ? err.message : err) };
  }
}

// ------------------------------------------------------------------ архив и кошче

/**
 * ПУСНЕТЕ ВЕДНЪЖ от редактора (Run → setupBackup): включва нощния архив.
 * Всяка нощ около 3 часа данните се копират в „PON Карта/Архив/ГГГГ-ММ-ДД“.
 * Пазят се последните 7 дни и по един архив за всяка от последните 5 недели.
 * Снимките не се копират — те само се добавят и не се променят.
 */
function setupBackup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'nightly') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('nightly').timeBased().everyDays(1).atHour(3).create();
  nightly();
  Logger.log('Готово. Архивът ще се прави всяка нощ около 3 часа. Първият е направен сега.');
}

function nightly() {
  backup_();
  cleanupTrash_();
}

function backup_() {
  var root = rootFolder_();
  var it = root.getFoldersByName(BACKUP_FOLDER_NAME);
  var arch = it.hasNext() ? it.next() : root.createFolder(BACKUP_FOLDER_NAME);
  var day = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  var old = arch.getFoldersByName(day);
  while (old.hasNext()) old.next().setTrashed(true);
  var dest = arch.createFolder(day);
  var names = ['meta.json', 'photos-index.json'];
  for (var s = 0; s < SHARDS; s++) names.push(shardName_(s));
  names.forEach(function (n) {
    var f = fileByName_(n);
    if (f) f.makeCopy(n, dest);
  });
  rotateBackups_(arch);
}

function rotateBackups_(arch) {
  var list = [];
  var it = arch.getFolders();
  while (it.hasNext()) {
    var f = it.next();
    if (/^\d{4}-\d{2}-\d{2}$/.test(f.getName())) list.push(f);
  }
  list.sort(function (a, b) { return a.getName() < b.getName() ? 1 : -1; });
  var now = new Date().getTime();
  list.forEach(function (f, i) {
    if (i < BACKUP_DAYS) return;
    var d = new Date(f.getName() + 'T12:00:00');
    var ageDays = (now - d.getTime()) / 86400000;
    if (d.getDay() === 0 && ageDays <= BACKUP_WEEKS * 7 + 1) return;
    f.setTrashed(true);
  });
}

/** Изтритите обекти пазят пълните си данни 30 дни (за кошчето). После остава само кратка бележка. */
function cleanupTrash_() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var limit = new Date().getTime() - TRASH_DAYS * 86400000;
    for (var s = 0; s < SHARDS; s++) {
      var data = readShard_(s);
      var changed = false;
      for (var id in data) {
        var o = data[id];
        if (o && o.deleted && o.trash && (Number(o.updatedAt) || 0) < limit) {
          delete o.trash;
          changed = true;
        }
      }
      if (changed) writeShard_(s, data);
    }
  } finally {
    lock.releaseLock();
  }
}

/**
 * Връща данните от архив, напр. restoreBackup('2026-12-01').
 * Пуснете го от редактора само ако е изтрито нещо голямо по погрешка.
 * Обектите от архива стават „най-нови“ и всички таблети ги получават при следваща синхронизация.
 * Обектите, добавени след датата на архива, остават.
 */
function restoreBackup(day) {
  if (!day) throw new Error('Напишете дата, напр. restoreBackup(\'2026-12-01\')');
  var root = rootFolder_();
  var archIt = root.getFoldersByName(BACKUP_FOLDER_NAME);
  if (!archIt.hasNext()) throw new Error('Няма папка Архив');
  var dIt = archIt.next().getFoldersByName(day);
  if (!dIt.hasNext()) throw new Error('Няма архив за ' + day);
  var src = dIt.next();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var meta = readMeta_();
    var now = new Date().getTime();
    var restored = 0;
    for (var s = 0; s < SHARDS; s++) {
      var it = src.getFilesByName(shardName_(s));
      if (!it.hasNext()) continue;
      var arch = JSON.parse(it.next().getBlob().getDataAsString('UTF-8') || '{}');
      var live = readShard_(s);
      for (var id in arch) {
        var o = arch[id];
        if (!o || o.deleted) continue;
        meta.rev++;
        o.rev = meta.rev;
        o.updatedAt = now;
        o.updatedBy = 'Архив ' + day;
        live[id] = o;
        meta.shardRev[s] = meta.rev;
        restored++;
      }
      writeShard_(s, live);
    }
    writeMeta_(meta);
    Logger.log('Върнати ' + restored + ' обекта от ' + day + '. Таблетите ще ги получат при следваща синхронизация.');
  } finally {
    lock.releaseLock();
  }
}

/** По желание: стартирайте ръчно от редактора, за да се създадат папките и да дадете разрешения. */
function setup() {
  var meta = readMeta_();
  photosFolder_();
  CacheService.getScriptCache().put('test', '1', 10);
  Logger.log('Готово. Папка: ' + rootFolder_().getUrl() + '  Обекти до момента: ' + meta.rev);
}

// ------------------------------------------------------------------ действия

function ping_() {
  var meta = readMeta_();
  return { ok: true, sid: meta.sid, rev: meta.rev, folder: rootFolder_().getUrl() };
}

function sync_(req) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var meta = readMeta_();
    if (req.sid !== meta.sid) {
      // телефонът е синхронизиран с друг сървър или за първи път — започва отначало
      return { ok: true, reset: true, sid: meta.sid, rev: meta.rev };
    }
    var since = Number(req.since) || 0;
    if (since > meta.rev) since = 0;
    var changes = Array.isArray(req.changes) ? req.changes : [];
    var cache = {};
    var touched = {};
    var accepted = 0;

    for (var i = 0; i < changes.length; i++) {
      var c = changes[i];
      if (!c || typeof c.id !== 'string' || !c.id) continue;
      var s = shardOf_(c.id);
      var data = cache[s] || (cache[s] = readShard_(s));
      var cur = data[c.id];
      if (!cur || (Number(c.updatedAt) || 0) >= (Number(cur.updatedAt) || 0)) {
        meta.rev++;
        c.rev = meta.rev;
        data[c.id] = c;
        touched[s] = true;
        meta.shardRev[s] = meta.rev;
        accepted++;
      }
    }
    for (var key in touched) writeShard_(Number(key), cache[key]);
    if (accepted) writeMeta_(meta);
    // качване от таблета във фона: не му връщаме нищо (ще изтегли при отваряне)
    if (req.pushOnly) return { ok: true, sid: meta.sid, rev: meta.rev, accepted: accepted, objects: [] };

    var out = [];
    for (var k = 0; k < SHARDS; k++) {
      if ((meta.shardRev[k] || 0) <= since) continue;
      var d = cache[k] || readShard_(k);
      for (var id in d) {
        if ((d[id].rev || 0) > since) out.push(d[id]);
      }
    }
    return { ok: true, sid: meta.sid, rev: meta.rev, accepted: accepted, objects: out };
  } finally {
    lock.releaseLock();
  }
}

function putPhoto_(req) {
  var id = String(req.id || '');
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) throw new Error('Невалидно име на снимка');
  if (!req.data) throw new Error('Липсва снимка');
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var index = readJson_('photos-index.json', {});
    if (index[id]) {
      try { DriveApp.getFileById(index[id]); return { ok: true, existed: true }; } catch (e) { /* изтрита — качваме пак */ }
    }
    var label = String(req.name || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    var fileName = (label ? label + ' - ' : '') + id + '.jpg';
    var blob = Utilities.newBlob(Utilities.base64Decode(req.data), 'image/jpeg', fileName);
    var file = photosFolder_().createFile(blob);
    index[id] = file.getId();
    writeJson_('photos-index.json', index);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function getPhoto_(req) {
  var id = String(req.id || '');
  var index = readJson_('photos-index.json', {});
  if (!index[id]) return { ok: false, error: 'Снимката я няма в Drive' };
  var file = DriveApp.getFileById(index[id]);
  return { ok: true, data: Utilities.base64Encode(file.getBlob().getBytes()) };
}

// ------------------------------------------------------------------ съхранение

function rootFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('rootFolderId');
  if (id) {
    try {
      var f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) { /* няма я — създаваме нова */ }
  }
  var it = DriveApp.getRootFolder().getFoldersByName(ROOT_FOLDER_NAME);
  var folder = it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(ROOT_FOLDER_NAME);
  props.setProperty('rootFolderId', folder.getId());
  return folder;
}

function photosFolder_() {
  var root = rootFolder_();
  var it = root.getFoldersByName(PHOTOS_FOLDER_NAME);
  return it.hasNext() ? it.next() : root.createFolder(PHOTOS_FOLDER_NAME);
}

function fileByName_(name) {
  var props = PropertiesService.getScriptProperties();
  var key = 'file:' + name;
  var id = props.getProperty(key);
  if (id) {
    try {
      var f = DriveApp.getFileById(id);
      if (!f.isTrashed() && f.getName() === name) return f;
    } catch (e) { /* файлът го няма — търсим по име */ }
  }
  var it = rootFolder_().getFilesByName(name);
  if (!it.hasNext()) return null;
  var found = it.next();
  props.setProperty(key, found.getId());
  return found;
}

function readJson_(name, fallback) {
  var f = fileByName_(name);
  if (!f) return fallback;
  var txt = f.getBlob().getDataAsString('UTF-8');
  if (!txt) return fallback;
  try { return JSON.parse(txt); } catch (e) { throw new Error('Повреден файл ' + name); }
}

function writeJson_(name, obj) {
  var txt = JSON.stringify(obj);
  var f = fileByName_(name);
  if (f) f.setContent(txt);
  else {
    var nf = rootFolder_().createFile(name, txt, 'application/json');
    PropertiesService.getScriptProperties().setProperty('file:' + name, nf.getId());
  }
}

function readMeta_() {
  var meta = readJson_('meta.json', null);
  if (!meta) {
    meta = { sid: Utilities.getUuid(), rev: 0, shardRev: [], created: new Date().toISOString() };
    writeJson_('meta.json', meta);
  }
  if (!meta.shardRev) meta.shardRev = [];
  return meta;
}

function writeMeta_(meta) {
  meta.updated = new Date().toISOString();
  writeJson_('meta.json', meta);
}

function shardName_(s) { return 'data-' + (s < 10 ? '0' : '') + s + '.json'; }
function readShard_(s) { return readJson_(shardName_(s), {}); }
function writeShard_(s, data) { writeJson_(shardName_(s), data); }

function shardOf_(id) {
  var h = 0;
  for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % SHARDS;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
