/**
 * Concept2 Logbook results -> pending Entries + Intervals rows (phase 2).
 * The Netlify function fetches the athlete's result from Logbook and POSTs a
 * normalized copy here (same FEED_KEY check as the feed, see Feed.gs doPost):
 *
 *   {key, action: 'logbook-result', athleteId, result: {
 *     id, deleted, localDate 'YYYY-MM-DD', localTime 'H:MM', machine 'rower' | 'bikerg' | 'skierg',
 *     name, workoutType, timeS, distanceM, restTimeS, restDistanceM, dragFactor,
 *     intervals: [{timeS, distanceM, rate, restTimeS, restDistanceM, calories, wattMinutes, hr*, target*, type, machine}],
 *     calories, strokeCount, hr*, splits, targets, logbookSource, verified, ranked, timezone, dateUtc,
 *     privacy, comments, restTimeTotalS, restDistanceTotalM, raw: {result, strokes} }}
 *
 * Times are seconds, distances meters. The Logbook result id goes in Response ID
 * as "logbook:<id>", so a repeated webhook, a poll and a retry never write twice.
 * Rows are written with Review status "Pending..." and the feed leaves them out
 * until the athlete confirms (or the 20-hour rule accepts them; that step is
 * not built yet). Benchmark rows are NOT made here; the confirm step will.
 *
 * logbookRows() and classifyLogbook() are pure so they are tested in Node.
 */

var LOGBOOK_ACTION = 'logbook-result';
var LOGBOOK_PENDING = 'Pending';
var LOGBOOK_PENDING_MAKEUP = 'Pending: possible make-up';
var LOGBOOK_MACHINES = { rower: 'Erg (RowErg)', bikerg: 'BikeErg' };

/**
 * Practice / OYO / Possible make-up from the Practices rows (CLAUDE.md rules).
 * practices: [{date 'YYYY-MM-DD', squad, window start/end 'H:MM', canceled}]
 * entries: this athlete's [{date, type, makeupFor}] (any Review status except rejected).
 * Returns {type: 'Practice' | 'OYO' | 'Make-up', makeupFor: 'YYYY-MM-DD' | '', possible: bool}.
 */
function classifyLogbook(squad, date, time, practices, entries) {
  var minutes = function (hhmm) {
    var p = String(hhmm).split(':');
    return Number(p[0]) * 60 + Number(p[1]);
  };
  var sameSquad = function (p) { return practiceForSquad_(p.squad, squad); };
  var live = practices.filter(function (p) { return !p.canceled && sameSquad(p); });
  var today = live.filter(function (p) { return p.date === date; })[0];
  var t = minutes(time);
  if (today && t >= minutes(today.windowStart) && t <= minutes(today.windowEnd)) {
    return { type: 'Practice', makeupFor: '', possible: false };
  }
  var missed = openMakeups_(squad, date, practices, entries)[0];
  if (missed) return { type: 'Make-up', makeupFor: missed, possible: true };
  return { type: 'OYO', makeupFor: '', possible: false };
}

/**
 * Pure: is a Practices-tab row for this athlete's squad? Same rule as the site (`practicesFor` in
 * stats.mjs): only a Varsity or Novice row is limited to that squad. Any other value (the generated
 * rows say 'Girls', or 'All') is for everyone. Before 2026-11-18 this compared names exactly, so
 * 'Girls' never matched a Varsity or Novice rower and every launch-day workout saved as OYO.
 */
function practiceForSquad_(practiceSquad, athleteSquad) {
  var ps = String(practiceSquad || '').trim().toLowerCase();
  if (ps !== 'varsity' && ps !== 'novice') return true;
  return !athleteSquad || ps === String(athleteSquad).trim().toLowerCase();
}

/**
 * Pure: the athlete's open make-ups on date, newest first ('YYYY-MM-DD').
 * An open make-up is a practice for the squad, not canceled, 1 to 7 days
 * before date, with no Practice entry (other than Out) and no Make-up entry
 * for it yet.
 */
function openMakeups_(squad, date, practices, entries) {
  var sameSquad = function (p) { return practiceForSquad_(p.squad, squad); };
  var covered = {};
  entries.forEach(function (e) {
    if (e.type === 'Practice' && e.status !== 'Out' && e.status !== 'Missed') covered[e.date] = true;
    if (e.type === 'Make-up' && e.makeupFor) covered[e.makeupFor] = true;
  });
  var seen = {};
  return practices.filter(function (p) {
    var days = dayNumber_(date) - dayNumber_(p.date);
    if (p.canceled || !sameSquad(p) || practiceNoWorkoutFor_(p, squad) || days <= 0 || days > 7 || covered[p.date] || seen[p.date]) return false;
    seen[p.date] = true;
    return true;
  }).map(function (p) { return p.date; }).sort().reverse();
}

/** Practices tab -> [{date, squad, canceled, noWorkout, windowStart, windowEnd}] for the classifiers. */
function classifierPractices_(day) {
  var schedule = readObjects_(TABS.SCHEDULE);
  return readObjects_(TABS.PRACTICES).filter(function (p) { return p.Date instanceof Date; }).map(function (p) {
    return {
      date: day(p.Date), squad: String(p.Squad || '').trim(), canceled: /cancel/i.test(String(p.Status)),
      noWorkout: noWorkoutSquads_(day(p.Date), schedule, day),
      windowStart: String(p['Window start']), windowEnd: String(p['Window end'])
    };
  });
}

/** One athlete's Entries rows -> [{date, type, status, makeupFor}] for the classifiers (rejected rows and skipRid left out). */
function classifierEntries_(athleteId, day, skipRid) {
  return readObjects_(TABS.ENTRIES).filter(function (e) {
    return String(e['Athlete ID']) === String(athleteId) && e.Date instanceof Date &&
      !/reject/i.test(String(e['Review status'])) && (!skipRid || String(e['Response ID']) !== skipRid);
  }).map(function (e) {
    return { date: day(e.Date), type: String(e['Session type']), status: String(e.Status), makeupFor: day(e['Make-up for date']) };
  });
}

function dayNumber_(ymd) {
  var m = String(ymd).split('-');
  return Math.round(Date.UTC(Number(m[0]), Number(m[1]) - 1, Number(m[2])) / 86400000);
}

/**
 * Pure: normalized result -> {entry, intervals} or {skip: reason}.
 * ctx: {athlete: {id, name, squad}, practices, entries, now, newId(prefix), parseDate(str)}
 */
function logbookRows(result, ctx) {
  var activity = LOGBOOK_MACHINES[result.machine];
  if (!activity) return { skip: 'unsupported machine: ' + result.machine };
  var pieces = (result.intervals || []).filter(function (iv) { return Number(iv.timeS) > 0; });
  if (!pieces.length) {
    // Totals only (Just Row, or Logbook sent no piece table): one piece, so the rest of the app sees a session.
    pieces = [{
      timeS: result.timeS, distanceM: result.distanceM, rate: result.rate, restTimeS: '', restDistanceM: '',
      calories: result.calories, hrAvg: result.hrAvg, hrMin: result.hrMin, hrMax: result.hrMax,
      hrEnding: result.hrEnding, hrRest: result.hrRest, hrRecovery: result.hrRecovery
    }];
  }
  if (!(Number(pieces[0].timeS) > 0)) return { skip: 'no time on result ' + result.id };
  if (logbookTinyResult_(result, pieces)) return { skip: 'under 2 minutes, not a workout: result ' + result.id };
  if (pieces.length > MAX_INTERVALS) {
    pieces = pieces.slice(0, MAX_INTERVALS - 1).concat([sumPieces_(pieces.slice(MAX_INTERVALS - 1))]);
  }
  var cls = classifyLogbook(ctx.athlete.squad, result.localDate, result.localTime, ctx.practices, ctx.entries);
  var entryId = ctx.newId('E');
  var intervals = pieces.map(function (iv, i) {
    return {
      'Entry ID': entryId,
      'Interval #': i + 1,
      'Work s': round1_(iv.timeS),
      'Work m': numOrBlank_(iv.distanceM),
      'Avg rate': numOrBlank_(iv.rate),
      'Rest s': numOrBlank_(iv.restTimeS),
      'Rest m': numOrBlank_(iv.restDistanceM),
      'Calories': numOrBlank_(iv.calories),
      'Watt-min': numOrBlank_(iv.wattMinutes),
      'Avg HR': numOrBlank_(iv.hrAvg),
      'HR min': numOrBlank_(iv.hrMin),
      'HR max': numOrBlank_(iv.hrMax),
      'HR ending': numOrBlank_(iv.hrEnding),
      'HR rest': numOrBlank_(iv.hrRest),
      'HR recovery': numOrBlank_(iv.hrRecovery),
      'Target pace s': numOrBlank_(iv.targetPaceS),
      'Target watts': numOrBlank_(iv.targetWatts),
      'Target rate': numOrBlank_(iv.targetRate),
      'Target HR zone': numOrBlank_(iv.targetHrZone),
      'Target calories': numOrBlank_(iv.targetCalories),
      'Piece type': iv.type ? String(iv.type) : '',
      'Machine': iv.machine ? String(iv.machine) : ''
    };
  });
  var sum = function (key) {
    return round1_(intervals.reduce(function (s, iv) { return s + (Number(iv[key]) || 0); }, 0));
  };
  var note = 'Logbook ' + (result.name || result.workoutType || '').trim();
  var assumedOneMin = isBenchmarkShape_(result) && isOneMinuteTest_(result, Number(result.timeS));
  if (assumedOneMin) note += " (assumed 1' test: exactly 1:00)";
  else if (isBenchmarkShape_(result)) note += ' (possible benchmark test; confirm to log it)';
  if (Number(result.piecesAdded) > 0) note += ' | Concept2 left the last piece out of its list; it was added from the result totals';
  var entry = {
    'Entry ID': entryId,
    'Submitted at': ctx.now,
    'Date': ctx.parseDate(result.localDate),
    'Athlete ID': ctx.athlete.id,
    'Athlete': ctx.athlete.name,
    'Entered by': ctx.athlete.name,
    'Session type': cls.type,
    'Make-up for date': cls.makeupFor ? ctx.parseDate(cls.makeupFor) : '',
    'Status': cls.type === 'OYO' ? '' : 'Full',
    'Activity': activity,
    'Work s': sum('Work s'),
    'Rest s': sum('Rest s'),
    'Work m': sum('Work m'),
    'Rest m': sum('Rest m'),
    'Main set': String(result.name || '').trim(),
    'Drag factor': numOrBlank_(result.dragFactor),
    'Avg HR': numOrBlank_(result.hrAvg),
    'Intervals': intervals.length,
    'Coach note': note,
    'Source': 'Logbook',
    // David, 2026-11-19: a result counts right away. Only a possible make-up or a possible 2k/20' test waits for the athlete's tap.
    'Review status': cls.possible ? LOGBOOK_PENDING_MAKEUP : (isBenchmarkShape_(result) ? LOGBOOK_PENDING : ''),
    'Response ID': 'logbook:' + result.id,
    'Calories': numOrBlank_(result.calories),
    'Stroke count': numOrBlank_(result.strokeCount),
    'HR min': numOrBlank_(result.hrMin),
    'HR max': numOrBlank_(result.hrMax),
    'HR ending': numOrBlank_(result.hrEnding),
    'HR rest': numOrBlank_(result.hrRest),
    'HR recovery': numOrBlank_(result.hrRecovery),
    'Logbook type': String(result.workoutType || ''),
    'Logbook source': String(result.logbookSource || ''),
    'Verified': String(result.verified || ''),
    'Ranked': String(result.ranked || ''),
    'Timezone': String(result.timezone || ''),
    'Date UTC': String(result.dateUtc || ''),
    'Privacy': String(result.privacy || ''),
    'Logbook comments': String(result.comments || ''),
    'Rest s total': numOrBlank_(result.restTimeTotalS),
    'Rest m total': numOrBlank_(result.restDistanceTotalM),
    'Splits JSON': (result.splits && result.splits.length) ? JSON.stringify(result.splits) : '',
    'Targets JSON': result.targets ? JSON.stringify(result.targets) : ''
  };
  return { entry: entry, intervals: intervals };
}

/**
 * Pure: the "Logbook raw" rows for one result: its full JSON and its stroke data, split into chunks that fit a cell.
 * raw = {result, strokes}. Returns [] when the site sent no raw copy.
 */
function logbookRawRows(resultId, athleteId, raw, now) {
  var rows = [];
  if (!raw) return rows;
  var push = function (kind, text) {
    for (var i = 0, part = 1; i < text.length || i === 0; i += LOGBOOK_RAW_CHUNK, part++) {
      rows.push({
        'Result ID': String(resultId), 'Athlete ID': athleteId, 'Received at': now, 'Kind': kind,
        'Part': part, 'JSON': text.slice(i, i + LOGBOOK_RAW_CHUNK)
      });
      if (!text.length) break;
    }
  };
  if (raw.result) push('Result', JSON.stringify(raw.result));
  if (raw.strokes && raw.strokes.length) push('Strokes', JSON.stringify(raw.strokes));
  return rows;
}

/** Removes the Logbook raw rows of one result, so an update replaces them. */
function deleteLogbookRaw_(resultId) {
  var sheet = tab_(TABS.LOGBOOK_RAW);
  var last = sheet.getLastRow();
  if (last < 2) return;
  var ids = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (var i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === String(resultId)) sheet.deleteRow(i + 2);
  }
}

function sumPieces_(list) {
  var add = function (k) { return list.reduce(function (s, iv) { return s + (Number(iv[k]) || 0); }, 0); };
  return {
    timeS: add('timeS'), distanceM: add('distanceM'), rate: '',
    restTimeS: add('restTimeS'), restDistanceM: add('restDistanceM')
  };
}

/** Results shorter than this with one piece are ignored (a Just Row that was stopped at once, a monitor check). David, 2026-11-23. */
var LOGBOOK_MIN_SINGLE_S = 120;

/**
 * True for a Logbook result that is not a workout (David, 2026-11-23): one piece under 2:00 of work. Kept:
 * a 100 m test (one piece of about 100 m on the rower), a 1' test (one 1:00 piece with "test" in its title) and any result with several pieces, however short each
 * (6 x 0:30 sprints). Pure.
 */
function logbookTinyResult_(result, pieces) {
  if (pieces.length > 1) return false;
  var t = Number(pieces[0] && pieces[0].timeS) || 0;
  if (t >= LOGBOOK_MIN_SINGLE_S) return false;
  if (isOneMinuteTest_(result, t)) return false;   // a 1' test is one 60 s piece with "test" in its title
  var d = Number(pieces[0] && pieces[0].distanceM) || Number(result.distanceM) || 0;
  var is100 = result.machine === 'rower' && d >= 95 && d <= 105;
  return !is100;
}

/** A test always has "test" in its title; warm up or cool down in the title is never a test (David, 2026-11-21). Mirrors titleSaysTest in site/lib/slackphoto.mjs. */
function titleSaysTest_(title) {
  var t = String(title || '');
  return /test/i.test(t) && !/warm|cool/i.test(t);
}

/** A single rower piece of 1:00 (59 to 61 s) is a 1' test, whatever its title (David, 2026-12-08); warm up or cool down in the title never is. Pure. */
function isOneMinuteTest_(result, workS) {
  return result.machine === 'rower' && !/warm|cool/i.test(String(result.name || '')) && workS >= 59 && workS <= 61;
}

/** One 2,000 m piece, one 20:00 piece or one 1:00 piece with "test" in its title: the shape of a 2k, 20' or 1' test. */
function isBenchmarkShape_(result) {
  var d = Number(result.distanceM);
  var t = Number(result.timeS);
  if (result.machine === 'rower' && (result.intervals || []).length <= 1 && isOneMinuteTest_(result, t)) return true;   // no title needed (David, 2026-12-08)
  if (!titleSaysTest_(result.name)) return false;
  return result.machine === 'rower' && ((d >= 1990 && d <= 2010 && (result.intervals || []).length <= 1) || (t >= 1195 && t <= 1205));
}

function round1_(x) {
  return Math.round(Number(x) * 10) / 10;
}

function numOrBlank_(x) {
  if (x === undefined || x === null || x === '') return '';
  var n = Number(x);
  return isNaN(n) ? '' : n;
}

/** Called from doPost after the key check. Returns a small JSON-able status. */
function processLogbookResult_(body) {
  var result = body.result || {};
  if (!result.id) return { status: 'error', error: 'missing result id' };
  var lock = lockWait_('processLogbookResult_', 30000);
  try {
    var rid = 'logbook:' + result.id;
    var existing = findEntryRow_(rid);
    if (existing && !/^pending/i.test(String(existing.reviewStatus))) {
      return { status: 'kept', reason: 'already confirmed' };
    }
    if (result.deleted) {
      if (!existing) return { status: 'none' };
      deleteEntry_(existing);
      SpreadsheetApp.flush();
      return { status: 'deleted' };
    }
    var roster = readObjects_(TABS.ROSTER).filter(function (r) {
      return String(r['Athlete ID']) === String(body.athleteId);
    })[0];
    if (!roster) return { status: 'error', error: 'athlete not on Roster' };
    var tz = ss_().getSpreadsheetTimeZone();
    var day = function (d) { return d instanceof Date ? Utilities.formatDate(d, tz, 'yyyy-MM-dd') : ''; };
    var practices = classifierPractices_(day);
    var entries = classifierEntries_(body.athleteId, day, rid);
    var rows = logbookRows(result, {
      athlete: { id: roster['Athlete ID'], name: String(roster.Name).trim(), squad: roster.Squad },
      practices: practices, entries: entries, now: new Date(), newId: newId_, parseDate: parseFormDate_
    });
    if (rows.skip) return { status: 'skipped', reason: rows.skip };
    if (existing) deleteEntry_(existing);
    crossDropWatchCopies_(rows.entry, roster['Athlete ID']);   // a Strava, Garmin or Coros copy of this erg session saved first goes (Logbook is the most direct source)
    photoTakeOverFromSlack_(rows);   // a Slack photo of this same workout moves onto the Logbook entry
    appendObject_(TABS.ENTRIES, rows.entry);
    appendObjects_(TABS.INTERVALS, rows.intervals);
    if (String(rows.entry['Review status']) === LOGBOOK_PENDING && logbookBenchmarkShape(rows.entry, rows.intervals) === '1min') {
      // A single 1:00 piece is a 1' test with no question (David, 2026-12-08): confirm it as one right now.
      var auto = logbookConfirmPlan(rows.entry, rows.intervals, roster['Athlete ID'], { sessionType: rows.entry['Session type'], benchmark: '1min' }, {
        newId: newId_, now: new Date(), parseDate: parseFormDate_, formatDay: day
      });
      if (!auto.error) {
        if (auto.benchmark) appendObject_(TABS.BENCHMARKS, auto.benchmark);
        var found = findEntryRow_(rid);
        if (found) setEntryCells_(found.row, auto.updates);
        rows.entry['Review status'] = '';
      }
    }
    try {   // a problem saving the raw copy must never lose the session itself
      deleteLogbookRaw_(result.id);
      appendObjects_(TABS.LOGBOOK_RAW, logbookRawRows(result.id, roster['Athlete ID'], body.result.raw, new Date()));
    } catch (rawErr) {
      logChange_({ Who: 'logbook', Tab: TABS.LOGBOOK_RAW, 'Row ID': 'logbook:' + result.id, Note: 'RAW COPY ERROR: ' + rawErr.message });
    }
    SpreadsheetApp.flush();
    var out = { status: existing ? 'updated' : 'created', entryId: rows.entry['Entry ID'] };
    var slack = null;
    if (/^pending/i.test(String(rows.entry['Review status']))) {
      if (String(rows.entry['Review status']) === LOGBOOK_PENDING) {
        // A possible 2k/20' test is a question for the coaches, not the athlete (David, 2026-11-23); if nobody answers it
        // becomes a normal workout after a day.
        if (!existing) postCoachNote_(logbookTestNote(rows.entry, rosterRow_name_(roster)));
      } else {
        slack = existing ? null : logbookSlackNotice(rows.entry, rows.intervals, roster);
      }
    } else {   // counted at once: the plan check flags it to the coaches and the athlete if it isn't the plan in full
      var squads = {};
      readObjects_(TABS.ROSTER).forEach(function (r) { squads[r['Athlete ID']] = r.Squad; });
      out.flagged = planFlagsAfterSave_(rows.entry, squads);
      if (out.flagged && !existing && athleteIncompleteMsgsOn_(getSettings())) slack = logbookFlagNotice(rows.entry, roster, out.flagged === 'Missed');
    }
    if (slack) out.slack = slack;
    return out;
  } catch (err) {
    logChange_({ Who: 'logbook', Tab: '(logbook)', 'Row ID': 'logbook:' + result.id, Note: 'LOGBOOK ERROR: ' + err.message });
    return { status: 'error', error: err.message };
  } finally {
    lock.releaseLock();
  }
}

/** Entries row for a Response ID: {row, entryId, reviewStatus} or null. */
function findEntryRow_(responseId) {
  return findEntryBy_('Response ID', responseId);
}

function findEntryBy_(header, value) {
  var sheet = tab_(TABS.ENTRIES);
  var last = sheet.getLastRow();
  if (last < 2) return null;
  var headers = HEADERS[TABS.ENTRIES];
  var col = headers.indexOf(header) + 1;
  var found = sheet.getRange(2, col, last - 1, 1).createTextFinder(String(value)).matchEntireCell(true).findNext();
  if (!found) return null;
  var row = found.getRow();
  return {
    row: row,
    entryId: sheet.getRange(row, 1).getValue(),
    reviewStatus: sheet.getRange(row, headers.indexOf('Review status') + 1).getValue()
  };
}

function deleteEntry_(found) {
  var sheet = tab_(TABS.INTERVALS);
  var last = sheet.getLastRow();
  if (last >= 2) {
    var ids = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (var i = ids.length - 1; i >= 0; i--) {
      if (ids[i][0] === found.entryId) sheet.deleteRow(i + 2);
    }
  }
  tab_(TABS.ENTRIES).deleteRow(found.row);
}

// ---- confirm and auto-accept -------------------------------------------------

var LOGBOOK_AUTO_ACCEPT_HOURS = 24;   // David, 2026-10-25: unchanged labels auto-accept after 20 h; 2026-11-23: a test prompt that nobody answers expires after a day

/**
 * Pure: what a confirm tap changes. entry/interval are Entries/Intervals objects.
 * opts: {sessionType, makeupFor 'YYYY-MM-DD', rpe, benchmark '2000m' | '20min' | '1min'}.
 * Returns {updates: {column: value}, benchmark: row or null} or {error}.
 */
function logbookConfirmPlan(entry, intervals, athleteId, opts, ctx) {
  if (String(entry['Athlete ID']) !== String(athleteId)) return { error: 'not your session' };
  if (String(entry['Source']) !== 'Logbook' || !/^pending/i.test(String(entry['Review status']))) return { error: 'not waiting for confirmation' };
  var type = ['Practice', 'OYO', 'Make-up'].indexOf(opts.sessionType) >= 0 ? opts.sessionType : String(entry['Session type']);
  var updates = {
    'Session type': type,
    'Status': type === 'OYO' ? '' : 'Full',
    'Make-up for date': '',
    'Review status': ''
  };
  if (type === 'Make-up') {
    var missed = opts.makeupFor || (isDate_(entry['Make-up for date']) ? ctx.formatDay(entry['Make-up for date']) : '');
    if (!missed) return { error: 'say which missed practice this makes up' };
    updates['Make-up for date'] = ctx.parseDate(missed);
  }
  if (opts.rpe !== undefined && opts.rpe !== null && opts.rpe !== '') {
    var rpe = Number(opts.rpe);
    if (!(rpe >= 1 && rpe <= 10)) return { error: 'RPE is 1 to 10' };
    updates['RPE'] = rpe;
  }
  var bench = null;
  if (opts.benchmark) {
    var shape = logbookBenchmarkShape(entry, intervals);
    if (shape !== opts.benchmark) return { error: 'this session does not look like a ' + opts.benchmark + ' test' };
    var piece = intervals[0];
    var timed = shape === '2000m';
    bench = {
      'Benchmark ID': ctx.newId('B'),
      'Submitted at': ctx.now,
      'Date': entry['Date'],
      'Athlete ID': entry['Athlete ID'],
      'Athlete': entry['Athlete'],
      'Entered by': entry['Entered by'],
      'Test': shape,
      'Time s': timed ? Number(piece['Work s']) : '',
      'Meters': timed ? '' : Number(piece['Work m']),
      'Avg rate': piece['Avg rate'],
      'Drag factor': entry['Drag factor'],
      'Splits s': '',
      'Coach note': 'From Logbook',
      'Source': 'Logbook',
      'Review status': '',
      'Response ID': entry['Response ID'],
      'Entry ID': entry['Entry ID'],
      'Drag check': entry['Drag factor'] === '' ? DRAG_FLAG : ''
    };
    updates['Benchmark ID'] = bench['Benchmark ID'];
    updates['Zone'] = timed || shape === '1min' ? 'Anaerobic' : "20' Threshold";
    updates['Main set'] = shape + ' test';
  }
  return { updates: updates, benchmark: bench };
}

/** '2000m', '20min' or '1min' when a Logbook session is one piece of that size on the RowErg, else ''. */
function logbookBenchmarkShape(entry, intervals) {
  if (String(entry['Activity']) !== 'Erg (RowErg)' || intervals.length !== 1) return '';
  var m = Number(intervals[0]['Work m']);
  var t = Number(intervals[0]['Work s']);
  if (m >= 1990 && m <= 2010) return '2000m';
  if (t >= 1195 && t <= 1205) return '20min';
  if (t >= 59 && t <= 61) return '1min';
  return '';
}

/**
 * Pure: Entry IDs of plain Pending Logbook sessions to accept. Since 2026-11-19 results count at once, so a
 * plain Pending row left from before is accepted now; one that could be a 2k/20' test (when `intervals` is
 * given) still waits for the athlete or the 20-hour window.
 */
function logbookDueIds(entries, now, intervals) {
  var cutoff = now.getTime() - LOGBOOK_AUTO_ACCEPT_HOURS * 3600000;
  var byEntry = {};
  (intervals || []).forEach(function (iv) { (byEntry[iv['Entry ID']] = byEntry[iv['Entry ID']] || []).push(iv); });
  return entries.filter(function (e) {
    if (String(e['Source']) !== 'Logbook' || String(e['Review status']) !== LOGBOOK_PENDING) return false;
    if (isDate_(e['Submitted at']) && e['Submitted at'].getTime() <= cutoff) return true;
    return !!intervals && !logbookBenchmarkShape(e, byEntry[e['Entry ID']] || [{}]);
  }).map(function (e) { return e['Entry ID']; });
}

function setEntryCells_(row, updates) {
  var sheet = tab_(TABS.ENTRIES);
  var headers = HEADERS[TABS.ENTRIES];
  Object.keys(updates).forEach(function (k) {
    var col = headers.indexOf(k);
    if (col < 0) throw new Error('No column "' + k + '" on Entries');
    sheet.getRange(row, col + 1).setValue(updates[k]);
  });
}

/** doPost action logbook-confirm: {athleteId, entryId, sessionType, makeupFor, rpe, benchmark}. */
function processLogbookConfirm_(body) {
  var lock = lockWait_('processLogbookConfirm_', 30000);
  try {
    var found = findEntryBy_('Entry ID', body.entryId);
    if (!found) return { status: 'error', error: 'session not found' };
    var entry = readObjects_(TABS.ENTRIES)[found.row - 2];
    var intervals = readObjects_(TABS.INTERVALS).filter(function (iv) { return iv['Entry ID'] === entry['Entry ID']; });
    var tz = ss_().getSpreadsheetTimeZone();
    var plan = logbookConfirmPlan(entry, intervals, body.athleteId, body, {
      newId: newId_, now: new Date(), parseDate: parseFormDate_,
      formatDay: function (d) { return Utilities.formatDate(d, tz, 'yyyy-MM-dd'); }
    });
    if (plan.error) return { status: 'error', error: plan.error };
    if (plan.benchmark) appendObject_(TABS.BENCHMARKS, plan.benchmark);
    setEntryCells_(found.row, plan.updates);
    SpreadsheetApp.flush();
    return { status: 'confirmed', benchmark: !!plan.benchmark };
  } catch (err) {
    logChange_({ Who: 'logbook', Tab: '(logbook)', 'Row ID': String(body.entryId), Note: 'LOGBOOK CONFIRM ERROR: ' + err.message });
    return { status: 'error', error: err.message };
  } finally {
    lock.releaseLock();
  }
}

var SLACK_LOGBOOK_CONFIRM_ACTION = 'slack-logbook-confirm';

/**
 * Pure: what the site needs to DM a new pending session to the athlete in Slack
 * (David, 2026-10-28): her Slack member ID from the Roster plus the same card
 * the site shows. Null when she has no valid ID on the Roster. The ID goes
 * back only to the site's server (same key check as the rest), never in the feed.
 */
function logbookSlackNotice(entry, intervals, rosterRow) {
  var id = String(rosterRow['Slack member ID'] || '').trim();
  if (!/^[UW][A-Z0-9]{2,}$/.test(id)) return null;
  var card = logbookPendingFor([entry], intervals, entry['Athlete ID'])[0];
  return card ? { slackUserId: id, card: card } : null;
}

/**
 * Pure: the DM for a Logbook result that counted at once but was not the plan in full (David, 2026-11-19).
 * Null when she has no valid Slack ID on the Roster.
 */
function logbookFlagNotice(entry, rosterRow, missed) {
  var id = String(rosterRow['Slack member ID'] || '').trim();
  if (!/^[UW][A-Z0-9]{2,}$/.test(id)) return null;
  var d = entry['Date'];
  var when = d instanceof Date ? Utilities.formatDate(d, ss_().getSpreadsheetTimeZone(), 'EEE MMM d') : 'today';
  return { slackUserId: id, notice: ':warning: Your Logbook workout on ' + when + (missed
    ? ' was under half of the planned workout. It counts as Completed for now'
    : ' was not the planned workout in full. It counts as Completed for now') + ' and your coaches were told. If that is wrong, tell a coach.' };
}

function rosterRow_name_(roster) { return String(roster && roster.Name || '').trim(); }

/** Pure: the #ergbot-coaches line for a Logbook result that could be a 2k/20' test (David, 2026-11-23). */
function logbookTestNote(entry, athleteName) {
  var d = entry['Date'];
  var when = d instanceof Date ? Utilities.formatDate(d, ss_().getSpreadsheetTimeZone(), 'EEE MMM d') : String(d || '');
  var kind = Number(entry['Work m']) >= 1990 && Number(entry['Work m']) <= 2010 && Number(entry['Work s']) < 1195 ? '2k' : "20'";
  return ':stopwatch: Possible ' + kind + ' test on Concept2 Logbook: ' + athleteName + ', ' + when + ', ' + (Number(entry['Work m']) || 0) + ' m in ' + formatTime(Number(entry['Work s'])) +
    '. It counts as a normal workout after ' + LOGBOOK_AUTO_ACCEPT_HOURS + ' hours. If it was a test, log it from Log for an athlete (Test).';
}

/** Posts one line to the coach channel through the plan-flag webhook; never throws. */
function postCoachNote_(text) {
  try {
    var hook = PropertiesService.getScriptProperties().getProperty(SLACK_WEBHOOK_PROP);
    if (!hook || !text) return;
    UrlFetchApp.fetch(hook, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ text: text }), muteHttpExceptions: true });
  } catch (err) {
    logChange_({ Who: 'logbook', Tab: '(logbook)', Note: 'COACH NOTE ERROR: ' + err.message });
  }
}

/** Pure: the active Roster row with this Slack member ID, or null. */
function slackAthleteFor_(roster, slackUserId) {
  var id = String(slackUserId || '').trim();
  if (!id) return null;
  return roster.filter(function (r) {
    return String(r['Slack member ID'] || '').trim() === id && isActive_(r.Active) && String(r['Athlete ID'] || '').trim() !== '';
  })[0] || null;
}

/**
 * doPost action slack-logbook-confirm: {slackUserId, entryId, sessionType, makeupFor, rpe, benchmark}.
 * The Slack buttons' version of logbook-confirm: the athlete is found by her Slack
 * member ID on the Roster, then the same confirm plan runs (so it can only ever
 * confirm her own session).
 */
function processSlackLogbookConfirm_(body) {
  var athlete = slackAthleteFor_(readObjects_(TABS.ROSTER), body.slackUserId);
  if (!athlete) return { status: 'error', error: 'Your Slack account is not on the Roster, so use the team site to confirm.' };
  var payload = {};
  Object.keys(body).forEach(function (k) { payload[k] = body[k]; });
  payload.athleteId = String(athlete['Athlete ID']);
  return processLogbookConfirm_(payload);
}

/** doPost action logbook-accept-due (the site's poll calls it every 15 minutes). */
function processLogbookAcceptDue_() {
  var lock = lockWait_('processLogbookAcceptDue_', 30000);
  try {
    var entries = readObjects_(TABS.ENTRIES);
    var due = logbookDueIds(entries, new Date(), readObjects_(TABS.INTERVALS));
    entries.forEach(function (e, i) {
      if (due.indexOf(e['Entry ID']) >= 0) setEntryCells_(i + 2, { 'Review status': '' });
    });
    if (due.length) SpreadsheetApp.flush();
    return { status: 'ok', accepted: due.length };
  } finally {
    lock.releaseLock();
  }
}

/** Pure: one athlete's pending Logbook sessions, in the same shape as the feed's logbookPending. */
function logbookPendingFor(entries, intervals, athleteId) {
  var known = {};
  known[athleteId] = true;
  return feedLogbookPending_({
    entries: entries.filter(function (e) { return String(e['Athlete ID']) === String(athleteId); }),
    intervals: intervals
  }, known);
}

/**
 * doPost action logbook-pending: {athleteId}. Read straight from the Sheet, so a
 * session shows on her page the moment it is written instead of after the
 * site's 5-minute copy of the feed refreshes.
 */
function processLogbookPending_(body) {
  var mine = readObjects_(TABS.ENTRIES).filter(function (e) {
    return String(e['Athlete ID']) === String(body.athleteId) && feedPending_(e);
  });
  var ids = {};
  mine.forEach(function (e) { ids[e['Entry ID']] = true; });
  var intervals = readObjects_(TABS.INTERVALS).filter(function (iv) { return ids[iv['Entry ID']]; });
  return { status: 'ok', pending: logbookPendingFor(mine, intervals, body.athleteId) };
}

/** Removes Strava, Garmin and Coros entries that are the same erg session as a Logbook entry about to be saved (under the lock). */
function crossDropWatchCopies_(entry, athleteId) {
  try {
    crossLogbookTwins_(readObjects_(TABS.ENTRIES), athleteId, entry).forEach(function (e) {
      var found = findEntryBy_('Entry ID', e['Entry ID']);
      if (!found) return;
      deleteEntry_(found);
      logChange_({ Who: 'logbook', Tab: TABS.ENTRIES, 'Row ID': String(e['Entry ID']), Note: e.Source + ' copy removed: Logbook has the same workout (' + String(e['Response ID']) + ')' });
    });
  } catch (err) {
    logChange_({ Who: 'logbook', Tab: TABS.ENTRIES, 'Row ID': '', Note: 'CROSS-SOURCE CHECK ERROR: ' + err.message });
  }
}
