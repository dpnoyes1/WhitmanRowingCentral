/**
 * One workout, one entry, whichever source it arrives from (David, 2026-12-03). A run can reach the Sheet from Concept2
 * Logbook, a watch maker (Garmin, Coros), Strava, an ErgBot or Log activity screenshot, or typed by hand. This file is
 * the single place that decides two entries are the same workout and which one is kept.
 *
 * Ranking (David: "most direct source wins"): the source closest to the device wins when the numbers differ.
 *   1 Logbook (ErgBot erg photos are matched onto Logbook by photo*, not here), 2 Garmin / Coros, 3 Strava, 4 screenshot or hand-logged (Slack, Site, Form).
 * When a better source arrives after a worse one, its numbers replace the worse entry (her photo, type, status, RPE and
 * zone stay). When a worse source arrives after a better one it is not saved. Equal ranks keep the first one.
 *
 * Same workout = same athlete, same day (no rejected entries), a compatible Activity, and time and meters each within 10%.
 * Erg machines recorded by Concept2 can reach Strava as an ordinary ride or "workout", so a BikeErg entry also matches
 * a Bike activity and a RowErg entry matches an Other one; those pairs are compared on time alone (an erg's meters are
 * counted differently from a bike's).
 *
 * All functions here are pure so they are tested in Node (tests/run.js).
 */

var CROSS_SOURCE_RANK = { Logbook: 1, Garmin: 2, Coros: 2, Strava: 3, Slack: 4, Site: 4, Form: 4 };
var CROSS_TWIN_FRACTION = 0.10;
// Activity on an erg entry -> the activity a watch or Strava gives the same session.
var CROSS_ERG_PARTNERS = { 'BikeErg': ['Bike'], 'Erg (RowErg)': ['Other'] };

/** Lower number = more direct. An unknown source ranks last. */
function crossRank_(source) {
  var r = CROSS_SOURCE_RANK[String(source || '').trim()];
  return r === undefined ? 9 : r;
}

/** Pure: are two Activity names the same kind of workout for matching? Returns {match, erg} (erg: compare time only). */
function crossActivityMatch_(a, b) {
  a = String(a || '').trim(); b = String(b || '').trim();
  if (!a || !b) return { match: false, erg: false };
  if (a === b) return { match: true, erg: a === 'BikeErg' || a === 'Erg (RowErg)' };
  var viaA = CROSS_ERG_PARTNERS[a] || [], viaB = CROSS_ERG_PARTNERS[b] || [];
  if (viaA.indexOf(b) >= 0 || viaB.indexOf(a) >= 0) return { match: true, erg: true };
  return { match: false, erg: false };
}

function crossWithin_(a, b) {
  return !(Number(a) > 0) || !(Number(b) > 0) || Math.abs(a - b) <= CROSS_TWIN_FRACTION * Math.max(a, b);
}

/**
 * Pure: the entry that is the same workout as `c` {date 'YYYY-MM-DD', activity, workS, workM, responseId, source}, or null.
 * An entry with the same Response ID as `c` is the workout itself, never its twin. Of several, the most direct source
 * wins, then the earliest in the list.
 */
function crossFindTwin_(entries, athleteId, c) {
  var best = null;
  (entries || []).forEach(function (e) {
    if (String(e['Athlete ID']).trim() !== String(athleteId).trim() || !isDate_(e.Date) || dayKey_(e.Date) !== c.date) return;
    if (/reject/i.test(String(e['Review status'] || ''))) return;
    if (c.responseId && String(e['Response ID'] || '') === String(c.responseId)) return;
    if (c.source && String(e.Source) === String(c.source)) return;   // two entries from one source are two workouts (a morning and an evening run), never twins
    var m = crossActivityMatch_(e.Activity, c.activity);
    if (!m.match) return;
    // Intervals with rest: a watch counts the whole session, so the entry's work plus rest time matches too.
    var timeOk = crossWithin_(Number(e['Work s']), Number(c.workS)) ||
      crossWithin_(Number(e['Work s']) + Number(e['Rest s'] || 0), Number(c.workS));
    if (!timeOk) return;
    if (!m.erg && !crossWithin_(Number(e['Work m']), Number(c.workM))) return;
    if (!best || crossRank_(e.Source) < crossRank_(best.Source)) best = e;
  });
  return best;
}

/**
 * Pure: what to do with an arriving workout (source `incoming`, Activity `inActivity`) that matches an entry saved from
 * `existing` (Activity `exActivity`). 'replace' = the arriving one is more direct (its numbers replace the saved entry),
 * 'drop' = keep what is saved. Erg work is never replaced by a non-erg copy (a BikeErg entry stays BikeErg even when a
 * Strava ride of the same session outranks a hand-logged photo), and an erg arriving after its non-erg copy replaces it.
 */
function crossDecide_(existingSource, incomingSource, exActivity, inActivity) {
  if (exActivity !== undefined && inActivity !== undefined && String(exActivity) !== String(inActivity) && crossActivityMatch_(exActivity, inActivity).erg) {
    return crossActivityMatch_(exActivity, exActivity).erg ? 'drop' : 'replace';   // the erg side always wins, whichever arrived first
  }
  return crossRank_(incomingSource) < crossRank_(existingSource) ? 'replace' : 'drop';
}

/**
 * Pure: entries a newly saved Logbook entry makes redundant: a watch or Strava copy of the same erg session that
 * arrived first. Only Garmin, Coros and Strava entries (rank worse than Logbook) are returned, never hand-logged ones
 * (those are matched by photo, see photoFindSlackTwins_).
 */
function crossLogbookTwins_(entries, athleteId, logbookEntry) {
  var c = { date: isDate_(logbookEntry.Date) ? dayKey_(logbookEntry.Date) : '', activity: logbookEntry.Activity, workS: logbookEntry['Work s'], workM: logbookEntry['Work m'], responseId: logbookEntry['Response ID'] };
  var total = Number(logbookEntry['Work s']) + Number(logbookEntry['Rest s'] || 0);
  return (entries || []).filter(function (e) {
    var src = String(e.Source);
    if (src !== 'Strava' && src !== 'Garmin' && src !== 'Coros') return false;
    if (String(e['Athlete ID']).trim() !== String(athleteId).trim() || !isDate_(e.Date) || dayKey_(e.Date) !== c.date) return false;
    if (/reject/i.test(String(e['Review status'] || ''))) return false;
    var m = crossActivityMatch_(e.Activity, c.activity);
    if (!m.match) return false;
    return crossWithin_(Number(e['Work s']), Number(c.workS)) || crossWithin_(Number(e['Work s']), total);
  });
}
