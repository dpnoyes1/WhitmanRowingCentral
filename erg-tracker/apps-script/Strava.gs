/**
 * Strava activities -> Entries rows (pilot, David 2026-12-03). The Netlify function fetches the athlete's activity from
 * Strava and POSTs a normalized copy here (same FEED_KEY check as the feed, see Feed.gs doPost):
 *
 *   {key, action: 'strava-activity', athleteId, activity: {
 *     id, deleted, activity 'Run' | 'Bike' | 'Swim' | 'Elliptical' | 'Stair stepper' | 'Other', localDate 'YYYY-MM-DD',
 *     localTime 'H:MM', name, timeS, distanceM, hrAvg, manual, trainer, sportType }}
 *
 * Only athletes marked Yes in the Roster "Strava" column are accepted (the pilot). The activity counts right away, like a
 * Logbook result (David: no tap). The Strava id goes in Response ID as "strava:<id>", so a repeated webhook, a poll and a
 * retry never write twice. A workout the athlete already logged by hand (a screenshot on Log Run/Other or an ErgBot run
 * card) is replaced by the Strava numbers and keeps her photo, type and RPE. Erg work is never taken from Strava.
 *
 * stravaRows(), stravaFindTwin_() and stravaClassify_() are pure so they are tested in Node.
 */

var STRAVA_ACTION = 'strava-activity';
var STRAVA_TWIN_FRACTION = 0.10;   // a hand-logged workout is the same one when time and meters are each within 10%

/**
 * Pure: is a run planned for the athlete's squad that day? Looks at the published Schedule rows for the day (as the plan
 * check does, planCandidates) and their workout pieces with Activity Run. Never throws (a bad workout row means no).
 */
function stravaRunPlanned_(date, squad, schedule, workouts) {
  try {
    var published = (schedule || []).filter(function (r) { return isActive_(r.Published); });
    var rows = planCandidates({ 'Session type': 'Practice', Date: date }, squad, published, workouts);
    return rows.some(function (r) {
      return (workouts || []).some(function (w) {
        return String(w['Workout ID']).trim() === String(r['Workout ID']).trim() && /^run$/i.test(String(w.Activity || '').trim());
      });
    });
  } catch (err) {
    return false;
  }
}

/**
 * Pure: Practice or OYO for a Strava activity. Inside the practice window it is Practice; a Run on a day when a run is
 * planned for her squad is Practice too (the run Practice default, PR 138); anything else is OYO. A possible make-up is
 * saved as OYO with a note (a pending card would not reach her), so the coach can make it a make-up.
 * Returns {type, makeupFor: '', note}.
 */
function stravaClassify_(p, squad, practices, entries, runPlanned) {
  var cls = classifyLogbook(squad, p.localDate, p.localTime, practices, entries);
  if (cls.type === 'Practice') return { type: 'Practice', makeupFor: '', note: '' };
  if (p.activity === 'Run' && runPlanned) return { type: 'Practice', makeupFor: '', note: '' };
  if (cls.type === 'Make-up') return { type: 'OYO', makeupFor: '', note: ' | Possible make-up for ' + cls.makeupFor };
  return { type: 'OYO', makeupFor: '', note: '' };
}

/** Pure: {entry, intervals} for one normalized Strava activity, or {skip: reason}. ctx as logbookRows plus runPlanned. */
function stravaRows(p, ctx) {
  if (!ACTIVITIES.some(function (a) { return a[0] === p.activity; }) || p.activity === 'Erg (RowErg)' || p.activity === 'BikeErg' || p.activity === 'Lifting') {
    return { skip: 'not imported: ' + p.activity };
  }
  if (!(Number(p.timeS) >= 120)) return { skip: 'under 2 minutes: Strava ' + p.id };
  var cls = stravaClassify_(p, ctx.athlete.squad, ctx.practices, ctx.entries, ctx.runPlanned);
  var entryId = ctx.newId('E');
  var title = String(p.name || '').trim();
  var note = 'Strava ' + (title || p.sportType || p.activity) + (p.manual ? ' (typed in Strava)' : '') + cls.note;
  var interval = {
    'Entry ID': entryId, 'Interval #': 1, 'Work s': round1_(p.timeS), 'Work m': numOrBlank_(p.distanceM),
    'Avg HR': numOrBlank_(p.hrAvg)
  };
  var entry = {
    'Entry ID': entryId,
    'Submitted at': ctx.now,
    'Date': ctx.parseDate(p.localDate),
    'Athlete ID': ctx.athlete.id,
    'Athlete': ctx.athlete.name,
    'Entered by': ctx.athlete.name,
    'Session type': cls.type,
    'Make-up for date': '',
    'Status': cls.type === 'OYO' ? '' : 'Full',
    'Activity': p.activity,
    'Work s': round1_(p.timeS),
    'Rest s': 0,
    'Work m': numOrBlank_(p.distanceM),
    'Rest m': 0,
    'Main set': title,
    'Avg HR': numOrBlank_(p.hrAvg),
    'Intervals': 1,
    'Coach note': note,
    'Source': 'Strava',
    'Review status': '',
    'Response ID': 'strava:' + p.id
  };
  return { entry: entry, intervals: [interval] };
}

/**
 * Pure: the athlete's hand-logged entry (Source Site or Slack, not rejected, not already from Strava) that is the same
 * workout as the Strava activity p: same day and Activity, and time and meters each within 10% (a missing meters value
 * on either side is not held against it). Returns the Entries object, or null.
 */
function stravaFindTwin_(entries, athleteId, p) {
  var within = function (a, b) { return !(Number(a) > 0) || !(Number(b) > 0) || Math.abs(a - b) <= STRAVA_TWIN_FRACTION * Math.max(a, b); };
  var hits = entries.filter(function (e) {
    if (String(e['Athlete ID']).trim() !== String(athleteId).trim() || !isDate_(e.Date) || dayKey_(e.Date) !== p.localDate) return false;
    if (/reject/i.test(String(e['Review status'] || '')) || String(e.Activity) !== p.activity) return false;
    if (String(e.Source) !== 'Site' && String(e.Source) !== 'Slack') return false;
    return within(Number(e['Work s']), Number(p.timeS)) && within(Number(e['Work m']), Number(p.distanceM));
  });
  return hits.length ? hits[0] : null;
}

/** Pure: the Strava entry (not rejected) on that day that is the same workout as a hand-logged one {date, activity, workS, workM}, or null. */
function stravaTwinOfManual_(entries, athleteId, mine) {
  var within = function (a, b) { return !(Number(a) > 0) || !(Number(b) > 0) || Math.abs(a - b) <= STRAVA_TWIN_FRACTION * Math.max(a, b); };
  var hits = entries.filter(function (e) {
    return String(e.Source) === 'Strava' && String(e['Athlete ID']).trim() === String(athleteId).trim() && isDate_(e.Date) &&
      dayKey_(e.Date) === mine.date && !/reject/i.test(String(e['Review status'] || '')) && String(e.Activity) === String(mine.activity) &&
      within(Number(e['Work s']), Number(mine.workS)) && within(Number(e['Work m']), Number(mine.workM));
  });
  return hits.length ? hits[0] : null;
}

/** Called from doPost after the key check. Returns a small JSON-able status. */
function processStravaActivity_(body) {
  var p = body.activity || {};
  if (!p.id) return { status: 'error', error: 'missing activity id' };
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var rid = 'strava:' + p.id;
    var existing = findEntryRow_(rid);
    var roster = readObjects_(TABS.ROSTER).filter(function (r) { return String(r['Athlete ID']) === String(body.athleteId); })[0];
    if (!roster) return { status: 'error', error: 'athlete not on Roster' };
    if (!isActive_(roster.Strava)) return { status: 'refused', reason: 'not in the Strava pilot' };
    if (p.deleted) {   // Strava's policy asks that a deleted activity is removed
      if (!existing) return { status: 'none' };
      deleteEntry_(existing);
      logChange_({ Who: 'strava', Tab: TABS.ENTRIES, 'Row ID': existing.entryId, Note: 'Strava activity deleted by the athlete; entry removed (' + rid + ')' });
      SpreadsheetApp.flush();
      return { status: 'deleted' };
    }
    if (existing) {
      // Counted already: her edits stay. Only a blank Avg HR is filled (a watch can sync a little later).
      var cur = readObjects_(TABS.ENTRIES)[existing.row - 2];
      if (cur && !(Number(cur['Avg HR']) > 0) && Number(p.hrAvg) > 0) {
        setEntryCells_(existing.row, { 'Avg HR': Number(p.hrAvg) });
        SpreadsheetApp.flush();
        return { status: 'updated', entryId: existing.entryId };
      }
      return { status: 'kept', reason: 'already saved' };
    }
    var tz = ss_().getSpreadsheetTimeZone();
    var day = function (d) { return d instanceof Date ? Utilities.formatDate(d, tz, 'yyyy-MM-dd') : ''; };
    var allEntries = readObjects_(TABS.ENTRIES);
    var rows = stravaRows(p, {
      athlete: { id: roster['Athlete ID'], name: String(roster.Name).trim(), squad: roster.Squad },
      practices: classifierPractices_(day), entries: classifierEntries_(body.athleteId, day, rid),
      runPlanned: p.activity === 'Run' && stravaRunPlanned_(p.localDate, roster.Squad, readObjects_(TABS.SCHEDULE), readObjects_(TABS.WORKOUTS)),
      now: new Date(), newId: newId_, parseDate: parseFormDate_
    });
    if (rows.skip) return { status: 'skipped', reason: rows.skip };
    var twin = crossFindTwin_(allEntries, body.athleteId, { date: p.localDate, activity: p.activity, workS: p.timeS, workM: p.distanceM, responseId: rid, source: 'Strava' }), merged = false;
    if (twin && crossDecide_(twin.Source, 'Strava', twin.Activity, p.activity) === 'drop') {   // a more direct source (Logbook, Garmin, Coros) or Strava itself already has it
      return { status: 'kept', reason: 'same workout already saved from ' + twin.Source, entryId: twin['Entry ID'] };
    }
    if (twin) {   // she logged it by hand first: Strava's numbers replace hers, her photo, type, RPE and status stay
      var keep = ['Session type', 'Make-up for date', 'Status', 'RPE', 'Photo link', 'Zone'];
      keep.forEach(function (k) { if (twin[k] !== '' && twin[k] !== undefined) rows.entry[k] = twin[k]; });
      if (!(Number(rows.entry['Avg HR']) > 0) && Number(twin['Avg HR']) > 0) rows.entry['Avg HR'] = twin['Avg HR'];
      rows.entry['Coach note'] += ' | Matched her own entry ' + twin['Entry ID'];
      var found = findEntryBy_('Entry ID', twin['Entry ID']);
      if (found) deleteEntry_(found);
      merged = true;
    }
    appendObject_(TABS.ENTRIES, rows.entry);
    appendObjects_(TABS.INTERVALS, rows.intervals);
    SpreadsheetApp.flush();
    var out = { status: merged ? 'merged' : 'created', entryId: rows.entry['Entry ID'] };
    var squads = {};
    readObjects_(TABS.ROSTER).forEach(function (r) { squads[r['Athlete ID']] = r.Squad; });
    out.flagged = planFlagsAfterSave_(rows.entry, squads);
    return out;
  } catch (err) {
    logChange_({ Who: 'strava', Tab: '(strava)', 'Row ID': 'strava:' + p.id, Note: 'STRAVA ERROR: ' + err.message });
    return { status: 'error', error: err.message };
  } finally {
    lock.releaseLock();
  }
}
