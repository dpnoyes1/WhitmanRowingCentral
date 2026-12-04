/** Small helpers for reading and writing tabs by header name. */

function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function tab_(name) {
  var sheet = ss_().getSheetByName(name);
  if (!sheet) throw new Error('Missing tab "' + name + '". Run Erg Tracker > Set up Sheet and Form.');
  return sheet;
}

/** Appends one row given as {header: value}. Unknown headers throw. */
function appendObject_(tabName, obj) {
  appendObjects_(tabName, [obj]);
}

function appendObjects_(tabName, objs) {
  dropReadCache_(tabName);
  if (!objs.length) return;
  var headers = HEADERS[tabName];
  Object.keys(objs[0]).forEach(function (k) {
    if (headers.indexOf(k) < 0) throw new Error('No column "' + k + '" on ' + tabName);
  });
  var rows = objs.map(function (obj) {
    return headers.map(function (h) {
      var v = obj[h];
      return v === undefined || v === null ? '' : v;
    });
  });
  var sheet = tab_(tabName);
  sheet.getRange(lastDataRow_(sheet, headers.length) + 1, 1, rows.length, headers.length).setValues(rows);
}

/**
 * Last row with data in the first `width` columns. getLastRow() is not enough:
 * unticked checkboxes (Schedule) and header array formulas (Roster) fill every
 * row with FALSE or "". A row of only blanks and FALSE counts as empty.
 */
function lastDataRow_(sheet, width) {
  var last = sheet.getLastRow();
  if (last < 2) return 1;
  var values = sheet.getRange(2, 1, last - 1, width).getValues();
  for (var i = values.length - 1; i >= 0; i--) {
    if (values[i].some(function (v) { return v !== '' && v !== null && v !== false; })) return i + 2;
  }
  return 1;
}

/** Reads a tab as an array of {header: value}. */
function readObjects_(tabName) {
  var sheet = tab_(tabName);
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var values = sheet.getRange(1, 1, last, sheet.getLastColumn()).getValues();
  var headers = values.shift();
  return values.map(function (row) {
    var o = {};
    headers.forEach(function (h, i) { o[h] = row[i]; });
    return o;
  });
}

/** Settings as {key: string value}. */
function getSettings() {
  var out = {};
  readObjects_(TABS.SETTINGS).forEach(function (r) {
    if (r.Key) out[String(r.Key).trim()] = String(r.Value).trim();
  });
  return out;
}

function setSetting_(key, value) {
  dropReadCache_(TABS.SETTINGS);
  var sheet = tab_(TABS.SETTINGS);
  var keys = sheet.getRange(2, 1, Math.max(sheet.getLastRow() - 1, 1), 1).getValues();
  for (var i = 0; i < keys.length; i++) {
    if (keys[i][0] === key) {
      sheet.getRange(i + 2, 2).setValue(String(value));
      return;
    }
  }
  sheet.appendRow([key, String(value), '']);
}

function isActive_(v) {
  return v === true || /^(y|yes|true|active)$/i.test(String(v).trim());
}

/** Active roster rows. Rowers only unless includeCoxswains. */
function activeRoster_(includeCoxswains) {
  return readObjects_(TABS.ROSTER).filter(function (r) {
    if (!r.Name || !isActive_(r.Active)) return false;
    return includeCoxswains || !/cox/i.test(String(r.Role));
  });
}

/**
 * Name -> Athlete ID across the whole roster (inactive too, so history resolves).
 * Two active athletes with one name map to null, so a log is refused instead of
 * landing on the wrong one; an inactive row never hides an active one.
 * A caller that already read the Roster passes it in, to keep reads out of the lock.
 */
function athleteIdByName_(roster) {
  var map = {}, active = {};
  (roster || readObjects_(TABS.ROSTER)).forEach(function (r) {
    if (!r.Name) return;
    var name = String(r.Name).trim(), isAct = isActive_(r.Active);
    if (name in map && (active[name] || !isAct)) {
      if (active[name] && isAct) map[name] = null;
      return;
    }
    map[name] = r['Athlete ID'];
    active[name] = isAct;
  });
  return map;
}

function newId_(prefix) {
  return prefix + Utilities.getUuid().replace(/-/g, '').slice(0, 10).toUpperCase();
}

/** "YYYY-MM-DD" from a Form date answer -> Date at local midnight. */
function parseFormDate_(s) {
  if (!s) return '';
  var m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error('Bad date "' + s + '"');
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

// ---- Script lock with timing (David, 2026-12-03: a whole practice logs at once, so a wave of saves queues on one lock) ----

var LOCK_HOLDER_KEY = 'lock.holder';
var LOCK_SLOW_MS = 10000;   // a wait longer than this is written to the Change log, so a busy moment shows who held the lock

/**
 * Pure: the Change log note for a slow or failed lock wait, or '' when the wait was short and it was got.
 * holder is { label, at } of the last job that took the lock (or null); nowMs is the time the wait ended.
 */
function lockSlowNote_(label, waitedMs, got, holder, nowMs) {
  if (got && waitedMs < LOCK_SLOW_MS) return '';
  var secs = function (ms) { return Math.round(ms / 1000) + ' s'; };
  var note = 'Lock: ' + label + (got ? ' waited ' : ' gave up after ') + secs(waitedMs) + (got ? ' for the Sheet lock' : ' waiting for the Sheet lock');
  if (holder && holder.label && holder.at) note += '; last to take it: ' + holder.label + ', ' + secs(Math.max(0, nowMs - holder.at)) + ' before the wait ended';
  return note;
}

/** Tries the script lock for up to ms. Returns the lock, or null when it was not got. Logs a slow or failed wait (never throws). */
function lockTry_(label, ms) {
  var lock = LockService.getScriptLock(), start = Date.now(), holder = null, got = false;
  try { got = lock.tryLock(ms); } catch (err) { got = false; }
  var end = Date.now();
  try {
    var cache = CacheService.getScriptCache();
    var raw = cache.get(LOCK_HOLDER_KEY);
    if (raw) holder = JSON.parse(raw);
    if (got) cache.put(LOCK_HOLDER_KEY, JSON.stringify({ label: label, at: end }), 600);
  } catch (err) { /* the marker is only a hint */ }
  var note = lockSlowNote_(label, end - start, got, holder, end);
  if (note) { try { logChange_({ Who: 'lock', Tab: '(lock)', 'Row ID': label, Note: note }); } catch (err) { /* logging must not break a save */ } }
  return got ? lock : null;
}

/** Like lockTry_ but throws when the lock is not got (the old waitLock behaviour). */
function lockWait_(label, ms) {
  var lock = lockTry_(label, ms);
  if (!lock) throw new Error('Could not obtain the Sheet lock for ' + label + ' after ' + ms + ' ms');
  return lock;
}

// ---- Short-lived copy of the small tabs (Roster, Settings) for the ErgBot save path ----
// A wave of saves read the same Roster and Settings again and again while holding the lock. A 60 s copy in the script
// cache gives them to every save in the wave. A hand edit (onEditLogged) or a code write drops the copy; an edit made
// through the Sheets API can show up to 60 s late.

var READ_CACHE_TABS = ['Roster', 'Settings'];
var READ_CACHE_SECS = 60;
var READ_CACHE_MAX_CHARS = 90000;   // the script cache keeps 100 KB per value

/** Pure: rows -> JSON text that keeps Dates (a Date becomes {"__d": ms}). */
function rowsToJson_(rows) {
  return JSON.stringify(rows, function (k, v) {
    var raw = this[k];
    return Object.prototype.toString.call(raw) === '[object Date]' ? { __d: raw.getTime() } : v;
  });
}

/** Pure: the reverse of rowsToJson_. */
function rowsFromJson_(text) {
  return JSON.parse(text, function (k, v) {
    return v && typeof v === 'object' && Object.keys(v).length === 1 && typeof v.__d === 'number' ? new Date(v.__d) : v;
  });
}

function readCacheKey_(tabName) { return 'rows.' + tabName; }

/** Drops the cached copy of a tab (no-op for other tabs). Never throws. */
function dropReadCache_(tabName) {
  if (READ_CACHE_TABS.indexOf(tabName) < 0) return;
  try { CacheService.getScriptCache().remove(readCacheKey_(tabName)); } catch (err) { /* the copy simply expires */ }
}

/** readObjects_ for Roster or Settings through the 60 s copy; any other tab, or any cache problem, reads the Sheet. */
function readObjectsFast_(tabName) {
  if (READ_CACHE_TABS.indexOf(tabName) < 0) return readObjects_(tabName);
  var cache = null;
  try {
    cache = CacheService.getScriptCache();
    var hit = cache.get(readCacheKey_(tabName));
    if (hit) return rowsFromJson_(hit);
  } catch (err) { cache = null; }
  var rows = readObjects_(tabName);
  try {
    var text = rowsToJson_(rows);
    if (cache && text.length < READ_CACHE_MAX_CHARS) cache.put(readCacheKey_(tabName), text, READ_CACHE_SECS);
  } catch (err) { /* not cached this time */ }
  return rows;
}

/** getSettings() through the same copy. */
function getSettingsFast_() {
  var out = {};
  readObjectsFast_(TABS.SETTINGS).forEach(function (r) {
    if (r.Key) out[String(r.Key).trim()] = String(r.Value).trim();
  });
  return out;
}
