/**
 * PON Карта — сървър за синхронизация в Google Drive.
 *
 * КАК СЕ ИНСТАЛИРА (веднъж):
 *   1. Влезте в Google акаунта, в чийто Drive ще се пазят данните.
 *   2. Отворете https://script.google.com → „Нов проект“.
 *   3. Изтрийте всичко в Code.gs и поставете целия този файл.
 *   4. Сменете паролата на реда PASSWORD отдолу и натиснете 💾 (Запази).
 *   5. „Внедряване“ (Deploy) → „Ново внедряване“ → тип „Уеб приложение“:
 *        - Изпълнявай като: Аз (вашият акаунт)
 *        - Кой има достъп: Всеки
 *      → „Внедряване“ → разрешете достъпа → копирайте адреса (завършва на /exec).
 *   6. В приложението: Меню → Настройки → Синхронизация → поставете адреса и паролата.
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

// ------------------------------------------------------------------ вход

function doGet() {
  return json_({ ok: true, app: 'PON Карта', message: 'Сървърът за синхронизация работи.' });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'Невалидна заявка' });
  }
  if (PASSWORD === 'СМЕНИ-МЕ') {
    return json_({ ok: false, error: 'Сменете паролата в скрипта (ред PASSWORD) и го внедрете отново' });
  }
  if (!req || req.password !== PASSWORD) {
    return json_({ ok: false, error: 'Грешна парола' });
  }
  try {
    switch (req.action) {
      case 'ping': return json_(ping_());
      case 'sync': return json_(sync_(req));
      case 'putPhoto': return json_(putPhoto_(req));
      case 'getPhoto': return json_(getPhoto_(req));
      default: return json_({ ok: false, error: 'Непознато действие' });
    }
  } catch (err) {
    return json_({ ok: false, error: 'Сървърна грешка: ' + (err && err.message ? err.message : err) });
  }
}

/** По желание: стартирайте ръчно от редактора, за да се създадат папките и да дадете разрешения. */
function setup() {
  var meta = readMeta_();
  photosFolder_();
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
  var it = rootFolder_().getFilesByName(name);
  return it.hasNext() ? it.next() : null;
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
  else rootFolder_().createFile(name, txt, 'application/json');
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
