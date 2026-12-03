/**
 * Erg-screen photo copies (photo plan step 6; David, 2026-10-28). The Netlify
 * function shrinks each photo to about 150 KB and removes location data, then
 * sends it with the save. The copy goes into one Drive folder owned by the
 * account that runs this script (the coaching account). The folder is never
 * shared: the team sees photos only through the site, which asks for one by
 * Entry ID ('photo-get'). The Entries row keeps only the Drive link, in
 * `Photo link`; the site feed says only whether a photo exists.
 *
 * Logbook wins (David, 2026-10-28): when Logbook has the same workout as a
 * photo entry, the Logbook entry is kept and the photo moves onto it.
 */

var PHOTO_GET_ACTION = 'photo-get';
var PHOTO_FOLDER_PROP = 'PHOTO_FOLDER_ID';
var PHOTO_FOLDER_NAME = 'Whitman erg photos (private)';
var PHOTO_MAX_BASE64 = 400000;   // about 300 KB of image; the function aims for 150 KB

/** Drive file id from a Drive link ('.../file/d/<id>/view') or a bare id; '' if there is none. */
function photoFileId_(link) {
  var t = String(link || '').trim();
  var m = t.match(/\/d\/([A-Za-z0-9_-]{10,})/) || t.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{20,}$/.test(t) ? t : '';
}

/**
 * Pure: is `candidate` the same workout as `mine`? Both { athleteId, date 'YYYY-MM-DD', workS, workM, pieces, splits }
 * (build them with photoEntryShape_). Same athlete and day and the same reading (photoSameReading_).
 */
function photoSameWorkout_(mine, candidate) {
  if (String(mine.athleteId) !== String(candidate.athleteId) || mine.date !== candidate.date) return false;
  return photoSameReading_(mine, candidate);
}

/** Pure: meters within 1% (at least 20 m) and time within 1.5% (at least 5 s); blank or zero totals never match. */
function photoSameTotals_(mine, candidate) {
  var m = Number(mine.workM), cm = Number(candidate.workM), s = Number(mine.workS), cs = Number(candidate.workS);
  if (!(m > 0) || !(cm > 0) || !(s > 0) || !(cs > 0)) return false;
  return Math.abs(m - cm) <= Math.max(20, 0.01 * m) && Math.abs(s - cs) <= Math.max(5, 0.015 * s);
}

// Two pieces are the same reading when time is within 0.5 s and meters within 2 m. Repeat pieces land within 1% of each
// other all the time (a 20:00 piece for 4255 m, then 20:01 for 4252 m), so close totals alone never make a copy
// (David, 2026-12-02).
var SAME_PIECE_S = 0.5, SAME_PIECE_M = 2;

/** Pure: one piece { workS, workM } is the same reading as another. */
function photoSamePiece_(a, b) {
  var as = Number(a.workS), bs = Number(b.workS), am = Number(a.workM), bm = Number(b.workM);
  if (!(as > 0) || !(bs > 0)) return false;
  return Math.abs(as - bs) <= SAME_PIECE_S && Math.abs((am || 0) - (bm || 0)) <= SAME_PIECE_M;
}

/**
 * Pure: the one "same workout" test (David, 2026-12-02), used by the Logbook-wins match, the resend guard and the plan
 * check's copy removal. Totals must be close (1%), then the pieces must be the same readings (equal count, each within
 * 0.5 s and 2 m); when either side has no piece rows its totals must be that close instead. When both sides have
 * split rows (a Logbook result's splits, a photo's "Splits:" note) they must match too (same count, each pace within
 * 0.5 s). `x` and `y` are { workS, workM, pieces: [{ workS, workM }], splits: [paceS] or null }.
 */
function photoSameReading_(x, y) {
  if (!photoSameTotals_(x, y)) return false;
  var xp = x.pieces || [], yp = y.pieces || [];
  if (xp.length && yp.length) {
    if (xp.length !== yp.length) return false;
    for (var i = 0; i < xp.length; i++) if (!photoSamePiece_(xp[i], yp[i])) return false;
  } else if (!photoSamePiece_(x, y)) {
    return false;
  }
  var xs = x.splits || [], ys = y.splits || [];
  if (xs.length && ys.length) {
    if (xs.length !== ys.length) return false;
    // A BikeErg monitor shows pace per 1000 m while a Logbook split is worked out per 500 m (Dec 2: Leni's and Ellie's
    // BikeErg photos never matched their Logbook results), so the same splits at twice or half the pace match too.
    var sameAt = function (f) {
      for (var k = 0; k < xs.length; k++) if (Math.abs(Number(xs[k]) * f - Number(ys[k])) > SAME_PIECE_S * Math.max(1, f)) return false;
      return true;
    };
    if (!sameAt(1) && !sameAt(2) && !sameAt(0.5)) return false;
  }
  return true;
}

/** Pure: split paces (seconds per 500 m) of an Entries row: a Logbook result's Splits JSON, or the photo's "Splits: ..." note. null when there are none. */
function photoSplitPaces_(e) {
  var json = String(e['Splits JSON'] || '').trim();
  if (json) {
    try {
      var arr = JSON.parse(json), out = [];
      for (var i = 0; i < arr.length; i++) {
        var t = Number(arr[i].timeS), d = Number(arr[i].distanceM);
        if (!(t > 0) || !(d > 0)) return null;
        out.push(t / d * 500);
      }
      return out.length ? out : null;
    } catch (err) { return null; }
  }
  var m = String(e['Coach note'] || '').match(/Splits:\s*([^|]*)/);
  if (!m) return null;
  var parts = m[1].split(','), paces = [];
  for (var j = 0; j < parts.length; j++) {
    // A "?" or an unreadable row: no splits to compare. parseTime throws on "?" (Dec 2: every Logbook save and the
    // plan-check sweep failed with 'Not a time: "?"' once a photo note held a "?" split), so it is caught here.
    var sec;
    try { sec = parseTime(parts[j].trim()); } catch (err) { return null; }
    if (!(sec > 0)) return null;
    paces.push(sec);
  }
  return paces.length ? paces : null;
}

var PHOTO_RESEND_WINDOW_MS = 30 * 60 * 1000;   // the same photo sent again within half an hour is a resend

/**
 * Pure (David, 2026-12-01, tightened 2026-12-02): the Slack entry saved in the last 30 minutes that is the same photo
 * sent again, or null. Same athlete and the same reading (photoSameReading_); the chosen date is ignored because a
 * resend can carry a different date. `mine` is a photoEntryShape_ (with athleteId); `intervalRows` are Intervals tab
 * rows for the candidates. Only Slack entries that are not rejected count.
 */
function photoFindRecentResend_(mine, entries, nowMs, intervalRows) {
  var hits = entries.filter(function (e) {
    if (String(e.Source) !== 'Slack' || /reject/i.test(String(e['Review status']))) return false;
    if (String(e['Athlete ID']) !== String(mine.athleteId)) return false;
    var at = e['Submitted at'] instanceof Date ? e['Submitted at'].getTime() : Date.parse(String(e['Submitted at'] || ''));
    if (!isFinite(at) || nowMs - at < 0 || nowMs - at > PHOTO_RESEND_WINDOW_MS) return false;
    return photoSameReading_(mine, photoEntryShape_(e, intervalRows));
  });
  return hits.length ? hits[0] : null;
}

/**
 * Pure: an Entries object -> the shape photoSameWorkout_ compares. `intervalRows` are Intervals rows (any entries; this
 * entry's are picked by Entry ID and put in order).
 */
function photoEntryShape_(e, intervalRows) {
  var id = String(e['Entry ID']);
  var pieces = (intervalRows || []).filter(function (r) { return String(r['Entry ID']) === id; })
    .sort(function (x, y) { return Number(x['Interval #']) - Number(y['Interval #']); })
    .map(function (r) { return { workS: r['Work s'], workM: r['Work m'] }; });
  return { athleteId: e['Athlete ID'], date: isDate_(e.Date) ? dayKey_(e.Date) : String(e.Date || ''), workS: e['Work s'], workM: e['Work m'], pieces: pieces, splits: photoSplitPaces_(e) };
}

/** Pure: the Logbook entry (not rejected) that is the same workout as `mine`, or null. */
function photoFindLogbookTwin_(mine, entries, intervalRows) {
  var hits = entries.filter(function (e) {
    return String(e.Source) === 'Logbook' && !/reject/i.test(String(e['Review status'])) && photoSameWorkout_(mine, photoEntryShape_(e, intervalRows));
  });
  return hits.length ? hits[0] : null;
}

/**
 * Pure: Slack photo entries (not rejected) that are the same workout as `mine`. A photo entry whose photo copy failed
 * (Dec 2: "Sheet busy, photo link not added") has no Photo link but is still a photo entry, known by its note, so it is
 * matched too; before, Ellie's two photo entries stayed beside her Logbook results and counted twice.
 */
function photoFindSlackTwins_(mine, entries, intervalRows) {
  return entries.filter(function (e) {
    var photo = String(e['Photo link'] || '').trim() || /^Logged from an erg photo/.test(String(e['Coach note'] || ''));
    return String(e.Source) === 'Slack' && photo && !/reject/i.test(String(e['Review status'])) &&
      photoSameWorkout_(mine, photoEntryShape_(e, intervalRows));
  });
}

function photoFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(PHOTO_FOLDER_PROP);
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (err) { /* deleted or no access: make a new one */ }
  }
  var folder = DriveApp.createFolder(PHOTO_FOLDER_NAME);   // private to the account that runs the script
  props.setProperty(PHOTO_FOLDER_PROP, folder.getId());
  return folder;
}

/** Saves a base64 JPEG in the photo folder and returns its Drive link. Throws if it is missing or too big. */
function savePhotoCopy_(base64, entryId) {
  var data = String(base64 || '');
  if (!data) throw new Error('No photo');
  if (data.length > PHOTO_MAX_BASE64) throw new Error('Photo copy is too big');
  var blob = Utilities.newBlob(Utilities.base64Decode(data), 'image/jpeg', entryId + '.jpg');
  return photoFolder_().createFile(blob).getUrl();
}

function setPhotoLink_(found, link) {
  tab_(TABS.ENTRIES).getRange(found.row, HEADERS[TABS.ENTRIES].indexOf('Photo link') + 1).setValue(link);
}

/**
 * For slackSave_: a photo whose workout Logbook already has is not saved as a
 * second entry. The photo goes onto the Logbook entry (when it has none) and the
 * answer says 'merged'. Otherwise returns null and the entry is written as usual.
 */
function photoBeforeWrite_(photoBase64) {
  return function (result) {
    var e = result.entry;
    var twin = photoFindLogbookTwin_(photoEntryShape_(e, result.intervals), readObjects_(TABS.ENTRIES), readObjects_(TABS.INTERVALS));
    if (!twin) {   // a watch or Strava already saved this workout (David 2026-12-03: most direct source wins)
      var cross = crossFindTwin_(readObjects_(TABS.ENTRIES), e['Athlete ID'], { date: isDate_(e.Date) ? dayKey_(e.Date) : '', activity: e.Activity, workS: e['Work s'], workM: e['Work m'], source: 'Slack' });
      if (!cross || ['Strava', 'Garmin', 'Coros'].indexOf(String(cross.Source)) < 0) return null;
      if (crossDecide_(cross.Source, 'Slack', cross.Activity, e.Activity) === 'replace') {   // an erg photo outranks its ride copy: the copy goes
        var gone = findEntryBy_('Entry ID', cross['Entry ID']);
        if (gone) { deleteEntry_(gone); logChange_({ Who: 'slack', Tab: TABS.ENTRIES, 'Row ID': String(cross['Entry ID']), Note: cross.Source + ' copy removed: the erg photo is the same workout (' + e['Athlete'] + ')' }); }
        return null;
      }
      twin = cross;
    }
    var found = findEntryBy_('Entry ID', twin['Entry ID']);
    var out = { status: 'merged', entryId: String(twin['Entry ID']), athlete: String(twin.Athlete), pieces: result.intervals.length, photo: 'none' };
    if (found && photoBase64 && !String(twin['Photo link'] || '').trim()) {
      try { setPhotoLink_(found, savePhotoCopy_(photoBase64, twin['Entry ID'])); out.photo = 'added'; } catch (err) { out.photo = 'failed'; }
    } else if (String(twin['Photo link'] || '').trim()) {
      out.photo = 'kept';
    }
    return out;
  };
}

/**
 * For slackSave_ (under the lock): the same photo sent again within 30 minutes is not saved a second time.
 * Answers { status: 'duplicate' } (ErgBot says "Already saved"). Returns null when it is a new workout.
 */
function photoResendGuard_(result) {
  var e = result.entry;
  var twin = photoFindRecentResend_(photoEntryShape_(e, result.intervals), readObjects_(TABS.ENTRIES), Date.now(), readObjects_(TABS.INTERVALS));
  if (!twin) return null;
  logChange_({ Who: 'slack', Tab: TABS.ENTRIES, 'Row ID': String(twin['Entry ID']), Note: 'Photo sent again, not saved twice (' + e['Athlete'] + ')' });
  return { status: 'duplicate', entryId: String(twin['Entry ID']) };
}

/**
 * After the save lock is released: copies the photo to Drive (slow, needs no lock), then takes the lock for a
 * moment to put the link on the entry. 'saved' or 'failed'; the workout is already saved either way.
 */
function photoAttachAfterWrite_(entryId, photoBase64) {
  try {
    var link = savePhotoCopy_(photoBase64, entryId);
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) throw new Error('Sheet busy, photo link not added');
    try {
      var found = findEntryBy_('Entry ID', entryId);
      if (!found) throw new Error('Entry not found');
      setPhotoLink_(found, link);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    return 'saved';
  } catch (err) {
    logChange_({ Who: 'slack', Tab: '(photo)', 'Row ID': entryId, Note: 'PHOTO SAVE ERROR: ' + err.message });
    return 'failed';   // the workout still saves; the coach can ask for the photo again
  }
}

/**
 * Logbook wins, the other way round: a Logbook entry that is the same workout as
 * a Slack photo entry takes over its photo, and the photo entry is removed.
 * `row` is the Logbook entry about to be written ({entry}). Call under the script lock.
 */
function photoTakeOverFromSlack_(row) {
  var twins = photoFindSlackTwins_(photoEntryShape_(row.entry, row.intervals), readObjects_(TABS.ENTRIES), readObjects_(TABS.INTERVALS));
  if (!twins.length) return;
  var twin = twins[0];
  if (String(twin['Photo link'] || '').trim()) row.entry['Photo link'] = String(twin['Photo link']);
  var found = findEntryBy_('Entry ID', twin['Entry ID']);
  if (found) deleteEntry_(found);
  logChange_({ Who: 'logbook', Tab: TABS.ENTRIES, 'Row ID': String(twin['Entry ID']), Note: 'Logbook replaced the Slack photo entry; the photo moved to ' + row.entry['Entry ID'] });
}

/** doPost action 'photo-get': { entryId } -> { status: 'ok', mime, data (base64) } or { status: 'none' }. */
function processPhotoGet_(body) {
  try {
    var found = findEntryBy_('Entry ID', body.entryId);
    if (!found) return { status: 'none' };
    var link = tab_(TABS.ENTRIES).getRange(found.row, HEADERS[TABS.ENTRIES].indexOf('Photo link') + 1).getValue();
    var id = photoFileId_(link);
    if (!id) return { status: 'none' };
    var blob = DriveApp.getFileById(id).getBlob();
    return { status: 'ok', mime: blob.getContentType() || 'image/jpeg', data: Utilities.base64Encode(blob.getBytes()) };
  } catch (err) {
    return { status: 'error', error: err.message };
  }
}
