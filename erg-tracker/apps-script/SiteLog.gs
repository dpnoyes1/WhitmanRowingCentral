/**
 * Coach "Log for an athlete" on the team site (David, 2026-11-11). A signed-in coach picks an athlete, a
 * date, the workout type and types the numbers; the site function sends them here and they go through the
 * same parseSubmission as the Form and /log, so the rows are identical. Source = Site, Entered by = the coach.
 * Nothing about the athlete's weight is touched. The test question (asked only for ONE piece of exactly
 * 2000 m, 500 m, 100 m or 20:00.0, never inside intervals, never a near miss) is answered on the page; Yes
 * goes the Form's Benchmark test path (linked Benchmarks and Entries rows), No saves a normal workout.
 * 500 m and 100 m are power checks: they are on the boards but carry no stars (a test with no GMS stars).
 */
var SITE_LOG_ACTION = 'site-log';
var SITE_TEST_METERS = { 2000: '2000m', 500: '500m', 100: '100m' };

/**
 * The one test a piece could be, or null. pieces = parsePiecesText output. One piece only: exactly 2000 m,
 * 500 m or 100 m (any time) is a timed test; exactly 20:00.0 (any meters) is the 20'; exactly 1:00.0 (any meters) is the 1'. Anything else, or
 * more than one piece, is not a test and never asks.
 */
function siteTestKind_(pieces) {
  if (!pieces || pieces.length !== 1) return null;
  var p = pieces[0];
  if (parseTime(p.WORK_TIME) === 1200) return '20min';
  if (parseTime(p.WORK_TIME) === 60) return '1min';
  var m = Number(p.WORK_M);
  return SITE_TEST_METERS[m] ? SITE_TEST_METERS[m] : null;
}

/**
 * Site form -> Form answers. form: { date, type: practice|oyo|makeup, status, makeup_for, activity, pieces,
 * warmup, cooldown, rpe, drag, main_set, zone, note, test: 'yes'|'no' }. Only fields a coach types are
 * needed; the rest fall back to blank (RowErg, Aerobic). A 'yes' with a piece that is not a test throws.
 */
function siteLogAnswers_(form, athleteName, enteredBy) {
  var f = {};
  Object.keys(form || {}).forEach(function (k) { f[k] = form[k] === undefined || form[k] === null ? '' : String(form[k]).trim(); });
  f.activity = f.activity || 'Erg (RowErg)';
  f.zone = f.zone || 'Aerobic';
  var kind = f.type === 'out' || f.status === 'out' ? null : siteTestKind_(parsePiecesText(f.pieces));
  if (f.test === 'yes') {
    if (!kind) throw new Error('That piece is not exactly 2000 m, 500 m, 100 m, 20:00 or 1:00, so it cannot be saved as a test');
    if (f.activity !== 'Erg (RowErg)') throw new Error('A test is on the RowErg');
    if (kind === '20min' || kind === '2000m') {
      f.type = 'test';
      return slackLogAnswers(f, athleteName, enteredBy);
    }
    var p = parsePiecesText(f.pieces)[0], a = {};
    a[Q.ATHLETE] = athleteName;
    a[Q.ENTERED_BY] = enteredBy || athleteName;
    a[Q.DATE] = f.date;
    a[Q.LOG_TYPE] = LOG_TYPES.BENCHMARK;
    a[Q.B_WHERE] = f.test_where === 'oyo' ? TEST_WHERE.OYO : TEST_WHERE.PRACTICE;
    a[Q.TEST] = kind === '1min' ? "1' (1 min)" : kind;
    a[Q.B_WARMUP] = f.warmup;
    a[Q.B_COOLDOWN] = f.cooldown;
    a[Q.B_RPE] = f.rpe;
    if (kind === '1min') {   // a distance test: the meters are the score
      a[Q.D_METERS] = p.WORK_M;
      a[Q.D_RATE] = p.RATE;
      a[Q.D_DRAG] = f.drag;
      a[Q.D_NOTE] = f.note;
      return a;
    }
    a[Q.T_TIME] = p.WORK_TIME;
    a[Q.T_RATE] = p.RATE;
    a[Q.T_DRAG] = f.drag;
    a[Q.T_NOTE] = f.note;
    return a;
  }
  if (f.type === 'test') throw new Error('Pick Practice, OYO or Make-up');
  if (!f.main_set && !(f.type === 'practice' && f.status === 'out')) {
    var ps = parsePiecesText(f.pieces);
    f.main_set = ps.length === 1 ? ps[0].WORK_M + ' m' : ps.length + ' x ' + ps[0].WORK_M + ' m';
  }
  return slackLogAnswers(f, athleteName, enteredBy);
}

/**
 * An athlete logging for herself on the site (body.self = true; David, 2026-11-12): a run, ride, swim or other
 * non-erg workout, on her own (OYO) or at practice. Erg workouts come from Concept2 Logbook, Slack or the Form, and
 * tests are never typed here. Returns a sentence when the form is not allowed, '' when it is. Pure.
 */
function siteSelfLogError_(form) {
  var f = form || {};
  var activity = String(f.activity || '').trim(), type = String(f.type || '').trim();
  if (!activity || activity === 'Erg (RowErg)' || activity === 'BikeErg' || activity === 'Lifting' ||
      !ACTIVITIES.some(function (x) { return x[0] === activity; })) return 'Choose a run, bike, swim or another activity that is not on an erg.';
  if (activity === 'Other' && !String(f.note || '').trim()) return 'Tell your coaches what the activity was.';
  if (type !== 'oyo' && type !== 'practice') return 'Choose On my own or At practice.';
  if (String(f.test || '').trim() || String(f.status || '').trim() === 'out' || String(f.makeup_for || '').trim()) return 'That cannot be saved from this page.';
  return '';
}

/**
 * The athlete's earlier row that this new self-logged entry repeats, or null (David, 2026-11-22: several athletes
 * tapped Save again because nothing said it had worked, so identical rows piled up). Same athlete, day,
 * activity, session type, work time and meters, and not Rejected. Pure: rows = Entries objects, entry = the new row.
 */
function siteDuplicateEntry_(rows, athleteId, entry) {
  var day = isDate_(entry.Date) ? dayKey_(entry.Date) : '';
  if (!day) return null;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r['Athlete ID']).trim() !== String(athleteId).trim() || !isDate_(r.Date) || dayKey_(r.Date) !== day) continue;
    if (/reject/i.test(String(r['Review status'] || ''))) continue;
    if (String(r.Source) !== 'Site') continue;
    if (String(r.Activity) !== String(entry.Activity) || String(r['Session type']) !== String(entry['Session type'])) continue;
    if (Number(r['Work s']) !== Number(entry['Work s']) || Number(r['Work m']) !== Number(entry['Work m'])) continue;
    return r;
  }
  return null;
}

/** "2:21 PM" for the Submitted at of a row (a Date or a "yyyy-MM-dd HH:mm" string), or ''. */
function siteSavedAtText_(v) {
  var d = isDate_(v) ? v : null;
  var m = d ? null : /(\d{1,2}):(\d{2})\s*$/.exec(String(v || ''));
  var h = d ? d.getHours() : m ? +m[1] : null, min = d ? d.getMinutes() : m ? +m[2] : null;
  if (h === null) return '';
  return (h % 12 || 12) + ':' + ('0' + min).slice(-2) + ' ' + (h < 12 ? 'AM' : 'PM');
}

/**
 * doPost action 'site-log': body { athleteId, coachName, requestId, form }. Answers
 * { status: 'ok' | 'invalid' | 'duplicate' | 'already' | 'error', message, entryId, athlete, test }. One write under the script lock;
 * requestId stops a double tap from saving twice.
 */
function processSiteLog_(body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var roster = readObjects_(TABS.ROSTER), id = String(body.athleteId || '').trim();
    var a = roster.filter(function (r) { return String(r['Athlete ID']).trim() === id && isActive_(r.Active) && String(r.Name || '').trim(); })[0];
    if (!a) return { status: 'invalid', message: 'That athlete is not on the roster.' };
    var rid = 'site:' + String(body.requestId || '');
    if (body.requestId && alreadyProcessed_(rid)) return { status: 'duplicate' };
    var name = String(a.Name).trim(), result;
    var self = body.self === true;
    if (self) {
      var selfError = siteSelfLogError_(body.form);
      if (selfError) return { status: 'invalid', message: selfError };
    }
    var by = self ? name : 'Coach ' + (String(body.coachName || 'via site').trim().slice(0, 60) || 'via site');
    try {
      result = parseSubmission(siteLogAnswers_(body.form || {}, name, by), { submittedAt: new Date(), responseId: rid, athleteIds: athleteIdByName_(), newId: newId_, parseDate: parseFormDate_ });
    } catch (err) {
      return { status: 'invalid', message: err.message };
    }
    result.entry.Source = 'Site';
    if (self) {
      var again = siteDuplicateEntry_(readObjects_(TABS.ENTRIES), id, result.entry);
      if (again) return { status: 'already', savedAt: siteSavedAtText_(again['Submitted at']), entryId: again['Entry ID'] };
      // A more direct source (Logbook, Garmin, Coros, Strava) already saved this workout: keep its numbers, add her photo to that entry if it has none.
      var sv = crossFindTwin_(readObjects_(TABS.ENTRIES), id, { date: isDate_(result.entry.Date) ? dayKey_(result.entry.Date) : '', activity: result.entry.Activity, workS: result.entry['Work s'], workM: result.entry['Work m'], source: 'Site' });
      if (sv && (crossRank_(sv.Source) >= crossRank_('Site') || crossDecide_(sv.Source, 'Site', sv.Activity, result.entry.Activity) !== 'drop')) sv = null;   // only a more direct source counts
      if (sv) {
        var svFound = body.photo && !String(sv['Photo link'] || '').trim() ? findEntryBy_('Entry ID', sv['Entry ID']) : null;
        if (svFound) { try { setPhotoLink_(svFound, savePhotoCopy_(body.photo, sv['Entry ID'])); } catch (err) { /* the entry itself is already saved */ } }
        return { status: 'already', savedAt: siteSavedAtText_(sv['Submitted at']), entryId: sv['Entry ID'] };
      }
    }
    if (result.benchmark) result.benchmark.Source = 'Site';
    // Optional proof photo (David, 2026-11-12): a failed photo never blocks the workout.
    var photoState = '';
    if (body.photo) {
      try { result.entry['Photo link'] = savePhotoCopy_(body.photo, result.entry['Entry ID']); photoState = 'saved'; } catch (err) { photoState = 'failed'; }
    }
    writeResult_(result);
    if (result.benchmark && result.benchmark['Drag check']) {
      logChange_({ Who: by, Tab: TABS.BENCHMARKS, 'Row ID': result.benchmark['Benchmark ID'], Note: result.benchmark['Drag check'] + ' (' + result.benchmark.Test + ', ' + result.benchmark.Athlete + ')' });
    }
    SpreadsheetApp.flush();
    var squads = {};
    roster.forEach(function (r) { squads[r['Athlete ID']] = r.Squad; });
    var flagged = planFlagsAfterSave_(result.entry, squads);
    if (!athleteIncompleteMsgsOn_(getSettings())) flagged = false;   // athlete reply stays quiet; coaches were still told (David, 2026-11-30)
    return { status: 'ok', entryId: result.entry['Entry ID'], flagged: flagged, athlete: name, test: result.benchmark ? result.benchmark.Test : '', sessionType: result.entry['Session type'], photo: photoState };
  } catch (err) {
    logChange_({ Who: 'site', Tab: '(site log)', 'Row ID': String(body.requestId || ''), Note: 'SITE LOG ERROR: ' + err.message });
    return { status: 'error', error: err.message };
  } finally {
    lock.releaseLock();
  }
}
