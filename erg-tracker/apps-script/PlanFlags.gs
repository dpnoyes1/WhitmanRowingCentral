/**
 * Plan flags in Slack (David, 2026-10-28; changed 2026-11-17). A practice or make-up logged as Full that is not
 * exactly the planned workout (fewer pieces, a piece cut short, a different workout, or a skipped workout on
 * a day with several) gets one message in the coach channel (David, 2026-11-23: it stays Completed until a coach
 * presses Mark Modified; under half of the plan is still marked Missed at once; before that it was marked Modified first)
 * (#ergbot-coaches; since 2026-12-02 through the site's ErgBot app, one message per athlete and day rewritten in
 * place, see runPlanFlags_; the alert webhook is the fallback) with three buttons: Mark Modified, Keep Completed, Open
 * in Sheet. It runs right after a Slack or site save, and an every-15-minutes sweep catches the rest (Logbook,
 * Form). The Netlify function behind the Slack app (site/functions/slack-background.mjs) sends a press back
 * here through the feed key. Only member IDs in Settings slack.coach_ids may decide; the first press wins and
 * the other coaches see who pressed.
 */

var PLAN_FLAGS_POSTED_PROP = 'PLAN_FLAGS_POSTED';   // retired 2026-12-02 (alert records below replace it)
var PLAN_FLAG_LOOKBACK_DAYS = 3;
var PLAN_FLAG_ACTION = 'plan-flag-action';
var PLAN_FLAG_REVIEWED = 'Reviewed, Full';
var PLAN_FLAG_MODIFIED = 'Reviewed, Modified';
var PLAN_FLAG_AUTO = 'Auto Modified';   // flagged by the plan check, waiting for a coach: Missed when under half was done, else still Full (Completed) since 2026-11-23
var PLAN_FLAG_MISSED = 'Reviewed, Missed';
/** Review statuses that mean a coach decided the day (a plan-flag button, the Attendance page). No new alert after one (David, 2026-12-02). */
var PLAN_COACH_DECIDED = [PLAN_FLAG_REVIEWED, PLAN_FLAG_MODIFIED, PLAN_FLAG_MISSED, 'Reviewed, Coach'];

// ---- Pure parts (tested in Node) ----

/**
 * What needs a flag: one item per athlete and planned day, { entryIds, entryId, athlete, date, sessionType,
 * flag, detail }. An item covers that day's Full practice and make-up entries with no Review status that
 * were not posted before: the ones that don't match their plan, or all of them when a workout planned that
 * day was not logged (checked once the day is over; warm-ups and cool-downs and draft sessions don't count).
 * `inp` has schedule, workouts, benchmarks, settings. `squads` maps Athlete ID to squad. `posted` lists
 * Entry IDs already sent. Entries whose plan can't be read are skipped (the Plan check report shows those).
 * `settled` (optional object) is filled with the Entry IDs of workouts that were judged for good (day over, not held
 * for later entries): planStaleAutoFlags uses it to tell "fine now" from "not looked at".
 */
function pendingPlanFlags(entries, intervals, squads, inp, today, posted, settled) {
  var from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - PLAN_FLAG_LOOKBACK_DAYS);
  var todayKey = dayKey_(today);
  var byEntry = {};
  intervals.forEach(function (iv) { (byEntry[iv['Entry ID']] = byEntry[iv['Entry ID']] || []).push(iv); });
  var names = {};
  (inp.workouts || []).forEach(function (w) { var id = String(w['Workout ID']).trim(); if (id && !(id in names)) names[id] = String(w.Name || id); });
  var groups = {}, order = [];
  var bestOf = plannedBestAll(entries, squads, inp.schedule, inp.workouts, byEntry);   // ties go in the order done
  entries.forEach(function (e, entryIndex) {
    var type = String(e['Session type'] || '');
    if (type !== 'Practice' && type !== 'Make-up') return;
    if (!isDate_(e.Date) || e.Date < from || e.Date > today) return;
    var review = String(e['Review status'] || '').trim();
    if (/reject|^pending/i.test(review)) return;
    try {
      var best = (e['Entry ID'] in bestOf) ? bestOf[e['Entry ID']] : plannedBest(e, squads[e['Athlete ID']], inp.schedule, inp.workouts, byEntry[e['Entry ID']] || []);
      if (!best || !best.pieces.length) return;
      var key = e['Athlete ID'] + '|' + dayKey_(best.row.Date);
      if (!groups[key]) {
        var gday = dayKey_(best.row.Date);
        groups[key] = { day: gday, first: e, rows: [], work: {}, done: {}, out: false,
          holdUntil: gday === todayKey ? planPracticeEndMs_(inp.practices, squads[e['Athlete ID']], gday) : 0 };
        order.push(key);
      }
      var g = groups[key];
      // Once a coach decided any entry that day, later entries just count as Completed: no alert (David, 2026-12-02).
      if (PLAN_COACH_DECIDED.indexOf(review) >= 0) g.decided = true;
      if (String(e.Status) === 'Out') { g.out = true; return; }
      g.done[String(best.row['Workout ID']).trim()] = true;
      // An entry the check already flagged (Auto Modified) is judged again with the day, so its one alert can be updated in place.
      var open = String(e.Status) === 'Full' && (review === '' || review === PLAN_FLAG_AUTO) && posted.indexOf(e['Entry ID']) < 0;
      // An open workout (any activity, N weighted minutes) is judged on the whole day's total, once the day is over.
      if (planIsOpen_(best.pieces)) {
        g.openPlan = g.openPlan || { wantS: best.pieces[0].workS, pieces: best.pieces, all: [], flaggable: [] };
        g.openPlan.all.push(e);
        if (open) g.openPlan.flaggable.push(e);
        return;
      }
      // A planned workout is judged on everything the athlete did for it that day (David, 2026-11-23: 3 x 20:00
      // logged as three Logbook results was flagged "1 of 3 pieces" three times). Entries are collected per
      // workout here and judged together below; a poor guess at which workout it was is still judged alone.
      var wid = String(best.row['Workout ID']).trim();
      var name = names[wid] || wid;
      var item = { e: e, open: open, best: best, ivs: rowEquivalentIntervals(byEntry[e['Entry ID']] || [], e.Activity), i: entryIndex, t: planSubmittedMs_(e['Submitted at']) };
      if (best.poor) {
        g.rows.push(planFlagRow_(item, name, inp));
      } else {
        g.work[wid] = g.work[wid] || { best: best, name: name, items: [] };
        g.work[wid].items.push(item);
      }
    } catch (err) {
      // A bad Workouts row must not stop the sweep.
    }
  });
  var out = [];
  order.forEach(function (key) {
    var g = groups[key];
    if (g.decided) return;
    Object.keys(g.work).forEach(function (wid) { planJudgeWorkout_(g, g.work[wid], inp, todayKey, today.getTime(), settled); });
    // Practice is still on (until the Practices row's Window end, 30 min after it ends): nothing is judged yet (David, 2026-12-02).
    if (g.holdUntil && today.getTime() < g.holdUntil) g.rows.forEach(function (r) { r.flag = ''; });
    if (g.openPlan && !g.out && g.day < todayKey && g.openPlan.flaggable.length) {
      var res = planOpenResult_(planOpenCountedS_(g.openPlan.all, inp.settings), g.openPlan.wantS);
      var openFlag = res.met ? '' : planOpenFlagText_(res);
      g.openPlan.flaggable.forEach(function (oe) {
        g.rows.push({ e: oe, pieces: g.openPlan.pieces, flag: openFlag, missed: !res.met && res.missed, warmCool: false });
      });
    }
    if (!g.rows.length) return;
    var skipped = [];
    if (!g.out && g.day < todayKey) {
      planCandidates(g.first, squads[g.first['Athlete ID']], inp.schedule, inp.workouts).forEach(function (r) {
        var id = String(r['Workout ID']).trim();
        if (g.done[id] || !isActive_(r.Published) || isWarmCoolWorkout_(names[id])) return;
        if (skipped.indexOf(names[id] || id) < 0) skipped.push(names[id] || id);
      });
    }
    // A skipped workout marks the day's other work Modified, but never a warm-up or cool-down (David, 2026-11-22),
    // unless that is all that was logged, so the day still reads Modified.
    var hit = g.rows.filter(function (x) { return x.flag || (skipped.length && !x.warmCool); });
    if (!hit.length && skipped.length) hit = g.rows;
    if (!hit.length) return;
    var reasons = hit.filter(function (x) { return x.flag; }).map(function (x) { return x.flag; })
      .filter(function (r, i, all) { return all.indexOf(r) === i; });   // an open day gives every entry the same reason
    if (skipped.length) reasons.push('Not logged: ' + skipped.join(', '));
    out.push({
      athleteId: String(g.first['Athlete ID']), day: g.day,
      autoIds: hit.filter(function (x) { return String(x.e['Review status'] || '').trim() === PLAN_FLAG_AUTO; }).map(function (x) { return x.e['Entry ID']; }),
      entryIds: hit.map(function (x) { return x.e['Entry ID']; }), entryId: hit[0].e['Entry ID'],
      missedIds: hit.filter(function (x) { return x.missed; }).map(function (x) { return x.e['Entry ID']; }),
      athlete: g.first.Athlete, date: hit[0].e.Date, sessionType: hit[0].e['Session type'], flag: reasons.join('. '),
      detail: planFlagDetails_(hit, byEntry),
      makeupFor: planMakeupGuess_(g, hit, byEntry, squads[g.first['Athlete ID']], inp, entries)
    });
  });
  return out;
}

/**
 * Does a flagged practice day look like the make-up for an earlier day the athlete missed (David, 2026-12-12: Dec 11
 * logs were all Thursday's workout)? Returns that day as 'yyyy-mm-dd' when she has no practice or make-up for it within
 * the last 7 days and every flagged entry matches a workout planned that day exactly; else ''. Newest day wins. Pure.
 */
function planMakeupGuess_(g, hit, byEntry, squad, inp, entries) {
  if (g.out) return '';
  var rows = hit.filter(function (x) { return String(x.e['Session type']) === 'Practice' && !x.warmCool; });
  if (!rows.length) return '';
  var athleteId = String(g.first['Athlete ID']);
  var busy = {};
  entries.forEach(function (e) {
    if (String(e['Athlete ID']) !== athleteId || !isDate_(e.Date)) return;
    var t = String(e['Session type']), st = String(e.Status);
    if (t === 'Practice' && st !== 'Out' && st !== 'Missed') busy[dayKey_(e.Date)] = true;
    if (t === 'Make-up' && isDate_(e['Make-up for date'])) busy[dayKey_(e['Make-up for date'])] = true;
  });
  var p = String(g.day).split('-');
  for (var k = 1; k <= 7; k++) {
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]) - k);
    var key = dayKey_(d);
    if (busy[key]) continue;
    var all = rows.every(function (x) {
      var fake = Object.assign({}, x.e, { 'Session type': 'Make-up', 'Make-up for date': d });
      var b = plannedBest(fake, squad, inp.schedule, inp.workouts, byEntry[x.e['Entry ID']] || []);
      return !!(b && b.pieces.length && b.exact);
    });
    if (all) return key;
  }
  return '';
}

/** A day's work of at least this share of the plan counts as the full workout even when its pieces are shaped differently (David, 2026-11-23). */
var PLAN_SHAPE_FRACTION = 0.98;

/** Season-best watts per base for an athlete on a date: what checkAgainstPlan needs for targets. */
function planBasesFor_(inp, athleteId, date) {
  var bases = {};
  Object.keys(PLAN_BASES).forEach(function (b) {
    var bw = seasonBestWatts(inp.benchmarks, athleteId, b, date, inp.settings.school_year_start);
    if (bw) bases[b] = bw.watts;
  });
  return bases;
}

/** A poor guess at the planned workout is judged on its own entry and is Modified, never Missed (David, 2026-11-21). Pure. */
function planFlagRow_(item, name, inp) {
  var e = item.e;
  var c = checkAgainstPlan(item.ivs, item.best.pieces, planBasesFor_(inp, e['Athlete ID'], item.best.row.Date), inp.settings, e.Activity);
  var flag = item.open ? planPoorFitReason_(name, item.best.fraction) : '';
  return { e: e, pieces: item.best.pieces, flag: item.open ? flag : '', missed: false, warmCool: false, check: c };
}

/**
 * Judges one planned workout on everything an athlete logged for it that day, in the order done (David,
 * 2026-11-23). Entries are pooled into one list of pieces, so 3 x 20:00 as three Logbook results, or a piece
 * split over a stop and restart, counts as the full workout. Only entries still open (Full, no Review status,
 * not posted before) get flagged; reviewed ones still count toward the total. While the day is not over, a
 * workout that is merely unfinished (fewer pieces, a piece cut short) is held and judged after the day; a
 * different workout is flagged at once, as before. A warm-up or cool-down is never flagged. Pure.
 */
function planJudgeWorkout_(g, w, inp, todayKey, nowMs, settled) {
  var items = w.items.slice().sort(function (a, b) { return (a.t - b.t) || (a.i - b.i); });
  var openItems = items.filter(function (x) { return x.open; });
  if (!openItems.length) return;
  // The same workout logged by two routes (a Logbook result and an ErgBot photo) counts once (David, 2026-12-02).
  var counted = planDedupeItems_(items);
  // One entry that alone is the planned workout settles it. A stray short piece the plan has no place for (Dec 9: a 3:33
  // row next to a clean 6 x 0:30 read "7 intervals logged, plan has 6") still counts as minutes but is not judged against it.
  if (counted.length > 1) {
    var whole = counted.filter(function (x) {
      return checkAgainstPlan(x.ivs, w.best.pieces, {}, inp.settings, x.e.Activity).matches;
    })[0];
    if (whole) counted = [whole];
  }
  var pooled = [], n = 0;
  counted.forEach(function (x) {
    x.ivs.slice().sort(function (a, b) { return Number(a['Interval #']) - Number(b['Interval #']); }).forEach(function (iv) {
      var copy = Object.assign({}, iv); copy['Interval #'] = ++n; pooled.push(copy);
    });
  });
  var first = counted[0].e;
  var c = checkAgainstPlan(pooled, w.best.pieces, planBasesFor_(inp, first['Athlete ID'], w.best.row.Date), inp.settings, first.Activity);
  var warmCool = isWarmCoolWorkout_(w.name);
  var flag = warmCool ? '' : planFlag(openItems[0].e, c);
  // The right amount of work in a different shape counts as the workout (Nov 23: 60:00 as four 15:00 pieces, or a
  // 4 x 15:00 plan logged as one 60:00 piece). A small slack covers a 59:59.9 photo read.
  var planned = [];
  w.best.pieces.forEach(function (p) { for (var k = 0; k < p.reps; k++) planned.push(p); });
  // Only steady work: short repeats (6 x 0:30) are a different workout from the same minutes done as one piece.
  var steady = planned.every(function (p) { return (p.workType === 'Time' ? p.workS >= 300 : p.workM >= 1000); }) &&
    pooled.every(function (iv) { return Number(iv['Work s']) >= 300; });
  if (!c.matches && steady && planWorkFraction_(pooled, planned) >= PLAN_SHAPE_FRACTION) flag = '';
  // Also unfinished: more pieces than planned but less total work (Nov 30: a 60:00 plan done as 20:00 on one
  // machine, then 10:00 on another, read "2 intervals logged, plan has 1" and was flagged mid-practice).
  var lessWork = steady && planWorkFraction_(pooled, planned) < PLAN_SHAPE_FRACTION;
  var unfinished = !!c.short || (c.logged < c.planned && /intervals logged/.test(c.reason)) || lessWork;
  var held = false;
  if (flag && unfinished && g.day >= todayKey) { flag = ''; held = true; }   // still today: the rest may come
  // A different workout waits until the practice window ends (David, 2026-12-02): the rest of practice may make it whole.
  if (flag && g.holdUntil && nowMs && nowMs < g.holdUntil) { flag = ''; held = true; }
  // The day is over but the athlete is still sending photos (Dec 1: the first of three photos was judged
  // alone, 20 of 60 minutes, seconds before the other two arrived): wait until the last save is a few minutes old.
  if (flag && unfinished && g.day < todayKey && nowMs) {
    var lastMs = Math.max.apply(null, items.map(function (x) { return x.t || 0; }));
    if (lastMs && nowMs - lastMs < PLAN_SETTLE_MS) { flag = ''; held = true; }
  }
  // Steady work done in fewer minutes than planned, in however many pieces, says how much was done (David, 2026-12-02:
  // "2 intervals logged, plan has 1" was really 43:00 of 60:00).
  if (flag && !c.short && lessWork) {
    var total = planWorkTotalText_(pooled, planned);
    if (total) flag = total;
  }
  var missed = !!flag && !!c.notDone;
  var also = items.filter(function (x) { return !x.open; });
  openItems.forEach(function (x) {
    g.rows.push({ e: x.e, pieces: w.best.pieces, flag: missed ? flag + '; under half of the planned work' : flag, missed: missed, warmCool: warmCool, also: also });
  });
  if (settled && !held) items.forEach(function (x) { settled[x.e['Entry ID']] = true; });
}

/**
 * When practice is over for a squad on a day: the latest Window end (End + shift.window_pad_min, 30 min) of that day's
 * Practices rows for the squad, not canceled, as a time in ms. 0 when there is no such row (a make-up on an off day). Pure.
 */
function planPracticeEndMs_(practices, squad, day) {
  var end = 0;
  (practices || []).forEach(function (p) {
    if (!isDate_(p.Date) || dayKey_(p.Date) !== day || /cancel/i.test(String(p.Status || '')) || !practiceForSquad_(p.Squad, squad)) return;
    var w = p['Window end'], h, m;
    if (isDate_(w)) { h = w.getHours(); m = w.getMinutes(); } else {
      var hm = /^\s*(\d{1,2}):(\d{2})/.exec(String(w || ''));
      if (!hm) return;
      h = Number(hm[1]); m = Number(hm[2]);
    }
    var ms = new Date(p.Date.getFullYear(), p.Date.getMonth(), p.Date.getDate(), h, m).getTime();
    if (ms > end) end = ms;
  });
  return end;
}

/** After the day is over, wait this long after the athlete's last save before judging a short day (a burst of photos). */
var PLAN_SETTLE_MS = 10 * 60 * 1000;

/**
 * "43:00 of 60:00 min logged" (a timed plan) or "5270 of 6000 m logged" (a distance plan): the work done against the work
 * planned, pooled over every piece. '' when the plan mixes time and distance. Pure.
 */
function planWorkTotalText_(done, planned) {
  if (!planned.length || !planned.every(function (p) { return p.workType === planned[0].workType; })) return '';
  var time = planned[0].workType === 'Time';
  var want = 0, got = 0;
  planned.forEach(function (p) { want += (time ? p.workS : p.workM) || 0; });
  done.forEach(function (iv) { got += Number(time ? iv['Work s'] : iv['Work m']) || 0; });
  if (!(want > 0)) return '';
  if (time) {
    var fmt = function (s) { return formatTime(s).replace(/\.0$/, ''); };
    return fmt(got) + ' of ' + fmt(want) + ' min logged';
  }
  return Math.round(got) + ' of ' + Math.round(want) + ' m logged';
}

/**
 * Drops an entry that is a copy of another one logged by a different route (Dec 1: a 4x4 came from a Logbook
 * result and an ErgBot photo, so the day read "7 intervals logged, plan has 4"). Entry x is a copy of y when their
 * sources differ and x's pieces are the first pieces of y's, each within 0.5 s and 2 m (and the same split rows when both have them); the one with more pieces
 * is kept (the earlier one when they tie). Pure.
 */
function planDedupeItems_(items) {
  // The same pieces as photoSameReading_ (0.5 s and 2 m, never 2%): repeat pieces are close but they are different workouts.
  var sorted = function (x) { return x.ivs.slice().sort(function (a, b) { return Number(a['Interval #']) - Number(b['Interval #']); }); };
  var piece = function (iv) { return { workS: iv['Work s'], workM: iv['Work m'] }; };
  var startsWith = function (a, b) {
    if (!a.length || a.length > b.length) return false;
    for (var k = 0; k < a.length; k++) if (!photoSamePiece_(piece(a[k]), piece(b[k]))) return false;
    return true;
  };
  // Single pieces that both carry split rows (a Logbook result's splits, a photo's "Splits:" note) must agree.
  var splitsAgree = function (x, y, a, b) {
    if (a.length !== 1 || b.length !== 1) return true;
    var xs = photoSplitPaces_(x.e), ys = photoSplitPaces_(y.e);
    if (!xs || !ys) return true;
    if (xs.length !== ys.length) return false;
    for (var k = 0; k < xs.length; k++) if (Math.abs(xs[k] - ys[k]) > SAME_PIECE_S) return false;
    return true;
  };
  var drop = {};
  items.forEach(function (x, i) {
    items.forEach(function (y, j) {
      if (i === j || drop[i] || drop[j] || String(x.e.Source || '') === String(y.e.Source || '')) return;
      var a = sorted(x), b = sorted(y);
      if (!startsWith(a, b) || !splitsAgree(x, y, a, b)) return;
      // A shorter entry that is itself a finished single-piece workout is not a partial copy of the longer one: a 1000m,
      // a machine reset, then 3 x 1000m (Dec 10, David) is 4 x 1000m, not one workout seen twice.
      if (a.length < b.length && planWholeSinglePiece_(x.e, a)) return;
      if (a.length < b.length || (a.length === b.length && j < i)) drop[i] = true;
    });
  });
  return items.filter(function (x, i) { return !drop[i]; });
}

/**
 * Is this entry a finished one-piece workout rather than a cut-off look at a longer one? A Logbook result of type ...Splits or
 * JustRow (or a single calorie or watt-minute piece) is one piece by itself; a photo whose title is a plain single piece
 * ("1000m", "1,000m", "2k", "15:00") is too. An untitled photo or
 * an interval title ("4x1000m/5:00r") is not known to be whole. Pure.
 */
function planWholeSinglePiece_(e, ivs) {
  if (!ivs || ivs.length !== 1) return false;
  var set = String(e['Main set'] || '').trim();
  // Main set for a Logbook row is the athlete's Logbook comment when there is one, so read the type from 'Logbook type'.
  if (String(e.Source || '') === 'Logbook') return PLAN_LOGBOOK_SINGLE_.test(String(e['Logbook type'] || set).trim());
  return PLAN_SINGLE_TITLE_.some(function (re) { return re.test(set); });
}

/** Concept2 Logbook workout types that are one piece by themselves (log.concept2.com/developers/documentation). */
var PLAN_LOGBOOK_SINGLE_ = /^(JustRow|FixedDistanceSplits|FixedTimeSplits|FixedCalorie|FixedWattMinute)$/;

/**
 * Photo titles that name one plain piece, with an optional "1 x" in front and "row" after: a distance ("1000m", "1,000m",
 * "1000 meters", "2k", "300 cal"), a clock time ("15:00", "1:00:00", "30:00.0") or minutes ("20'", "20 min").
 */
var PLAN_SINGLE_TITLE_ = [
  /^(1\s*x\s*)?(\d{1,3}(,\d{3})+|\d+(\.\d+)?)\s*(m|meters?|metres?|k|km|cals?|calories)?(\s*row)?$/i,
  /^(1\s*x\s*)?\d+(:\d{2}){1,2}(\.\d)?\s*(min)?(\s*row)?$/i,
  /^(1\s*x\s*)?\d+\s*('|mins?|minutes?)(\s*row)?$/i
];

/**
 * The detail text for one Slack item: each flagged entry, then the entries already reviewed that day for the same workout
 * (David, 2026-12-02: only 2 of 4 pieces were listed, so "4 intervals logged" looked wrong). Pure.
 */
function planFlagDetails_(hit, byEntry) {
  var ids = {};
  hit.forEach(function (x) { ids[x.e['Entry ID']] = true; });
  var filled = function (e) { return /left the last piece out/.test(String(e['Coach note'] || '')) ? '\n_One piece was added from the Logbook totals (Concept2 left it out of its list)._' : ''; };
  var parts = hit.map(function (x) { return planFlagDetail(x.e, byEntry[x.e['Entry ID']] || [], x.pieces) + filled(x.e); });
  var seen = {};
  hit.forEach(function (x) {
    (x.also || []).forEach(function (a) {
      var id = a.e['Entry ID'];
      if (ids[id] || seen[id]) return;
      seen[id] = true;
      parts.push('_Already reviewed:_\n' + planFlagDetail(a.e, byEntry[id] || [], x.pieces) + filled(a.e));
    });
  });
  return parts.join('\n\n').slice(0, 2400);
}

/**
 * Entries the plan check flagged ("Auto Modified", still Completed) whose day now judges fine: later entries were added,
 * or a duplicate was dropped (Dec 1: 80 minutes against a 60 minute plan, flagged after the first photo).
 * Returns the Entry IDs. Only Full entries the check itself flagged, and only a workout judged for good (the day is
 * over and the athlete has stopped sending). Pure.
 */
function planStaleAutoFlags(entries, intervals, squads, inp, today) {
  var autos = {};
  var copy = entries.map(function (e) {
    if (String(e['Review status'] || '').trim() === PLAN_FLAG_AUTO && String(e.Status) === 'Full') {
      autos[e['Entry ID']] = true;
      return Object.assign({}, e, { 'Review status': '' });
    }
    return e;
  });
  if (!Object.keys(autos).length) return [];
  var settled = {};
  var flagged = {};
  pendingPlanFlags(copy, intervals, squads, inp, today, [], settled).forEach(function (it) {
    it.entryIds.forEach(function (id) { flagged[id] = true; });
  });
  return Object.keys(autos).filter(function (id) { return settled[id] && !flagged[id]; });
}

/** "Open workout: 48 of 60 weighted minutes (80%)" for a day under its target. Pure. */
function planOpenFlagText_(res) {
  var min = function (s) { return Math.round(s / 60 * 10) / 10; };
  return 'Open workout: ' + min(res.gotS) + ' of ' + min(res.wantS) + ' weighted minutes (' + Math.round(res.fraction * 100) + '%)';
}

/** Extra practice work moves to OYO from this many seconds of work (David, 2026-11-21: 15 minutes, like the OYO minimum idea). */
var PLAN_EXTRA_MIN_S = 900;
/** Review status of a practice entry moved to OYO as extra work. */
var PLAN_EXTRA_REVIEW = 'Extra work, OYO';

/**
 * Extra work at practice (David, 2026-11-21: "someone showed up early to erg for 30 minutes before doing the
 * assigned workout"). Once a day is over, each athlete's Practice entries that day are matched to the planned
 * workouts (plannedBestAll) and each workout keeps its best fit. An entry is extra when
 *   (a) another entry is a better fit for the same workout and that one did at least 90% of it, or
 *   (b) it is a poor guess (plannedBest `poor`) at a warm-up or cool-down while every other planned workout
 *       has an entry that is not a guess.
 * Only 15:00 or more of work (PLAN_EXTRA_MIN_S), never a test, a make-up, Lifting, an Out, or an entry a coach
 * reviewed (only blank or the plan check's own "Auto Modified" Review status). An entry within 2% of its
 * keeper's time and meters is left alone: it is more likely the same workout logged twice (photo and Logbook)
 * than extra work, and moving it would count it twice as OYO. Returns [{ entryId, workout, why }].
 * An extra entry counts as OYO, quietly (no Slack message). Pure.
 */
function planExtras(entries, intervals, squads, inp, today) {
  var from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - PLAN_FLAG_LOOKBACK_DAYS);
  var todayKey = dayKey_(today);
  var byEntry = {};
  intervals.forEach(function (iv) { (byEntry[iv['Entry ID']] = byEntry[iv['Entry ID']] || []).push(iv); });
  var names = {};
  (inp.workouts || []).forEach(function (w) { var id = String(w['Workout ID']).trim(); if (id && !(id in names)) names[id] = String(w.Name || id); });
  var practice = entries.filter(function (e) {
    return String(e['Session type']) === 'Practice' && isDate_(e.Date) && e.Date >= from && dayKey_(e.Date) < todayKey;
  });
  var bestOf = plannedBestAll(practice, squads, inp.schedule, inp.workouts, byEntry);
  var days = {}, order = [];
  practice.forEach(function (e) {
    var best = bestOf[e['Entry ID']];
    if (!best || !best.row || !best.pieces.length || planIsOpen_(best.pieces)) return;   // open days: every entry counts toward the total
    var key = e['Athlete ID'] + '|' + dayKey_(e.Date);
    if (!days[key]) { days[key] = []; order.push(key); }
    days[key].push({ e: e, best: best, id: String(best.row['Workout ID']).trim() });
  });
  var out = [];
  order.forEach(function (key) {
    var list = days[key];
    var keeper = {};
    list.forEach(function (x) {
      var k = keeper[x.id];
      if (!k || x.best.score < k.best.score - PLAN_TIE) keeper[x.id] = x;
    });
    var movable = function (x) {
      var e = x.e, review = String(e['Review status'] || '').trim();
      return (review === '' || review === PLAN_FLAG_AUTO) && String(e['Benchmark ID'] || '') === '' &&
        String(e.Status) !== 'Out' && !/lifting/i.test(String(e.Activity || '')) && Number(e['Work s']) >= PLAN_EXTRA_MIN_S;
    };
    if (list.some(function (x) { return String(x.e.Status) === 'Out'; })) return;
    var first = list[0].e;
    var mains = planCandidates(first, squads[first['Athlete ID']], inp.schedule, inp.workouts).filter(function (r) {
      return isActive_(r.Published) && !isWarmCoolWorkout_(names[String(r['Workout ID']).trim()]);
    });
    var mainsDone = mains.every(function (r) {
      var k = keeper[String(r['Workout ID']).trim()];
      return k && !k.best.poor;
    });
    list.forEach(function (x) {
      if (!movable(x)) return;
      var k = keeper[x.id];
      var beaten = k !== x && k.best.fraction >= 0.9 && !planSameWork_(x.e, k.e);
      var stray = k === x && x.best.poor && isWarmCoolWorkout_(names[x.id]) && mains.length > 0 && mainsDone;
      var name = names[x.id] || x.id;
      if (beaten) out.push({ entryId: x.e['Entry ID'], workout: name, why: name + ' was done by another entry' });
      else if (stray) out.push({ entryId: x.e['Entry ID'], workout: name, why: 'fits no planned workout and the planned workouts were all logged' });
    });
  });
  return out;
}

/** Two entries with time and meters within 2% of each other: likely the same workout logged twice. */
function planSameWork_(a, b) {
  var near = function (x, y) { x = Number(x) || 0; y = Number(y) || 0; return Math.abs(x - y) <= 0.02 * Math.max(x, y); };
  return near(a['Work s'], b['Work s']) && near(a['Work m'], b['Work m']);
}

/** The reason for a session that doesn't clearly match any planned workout that day (David, 2026-11-21). */
function planPoorFitReason_(closest, fraction) {
  return "Doesn't clearly match a planned workout (closest: " + closest + ', ' + Math.round((Number(fraction) || 0) * 100) + '% of its work)';
}

/**
 * A Main set the Sheet turned into a time of day ("20:00" typed into a cell becomes 20:00:00 on 1899-12-30, which
 * showed in Slack as "Sat Dec 30 1899 20:00:00 GMT-0500") reads as the original text again. Pure.
 */
function planMainSetText_(v) {
  if (isDate_(v)) {
    // A typed "30:00" is 30 hours: Sheets rolls it into the next day (1899-12-31 06:00), so add the days back.
    var days = Math.round((Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()) - Date.UTC(1899, 11, 30)) / 86400000);
    var h = v.getHours() + 24 * Math.max(0, days), m = v.getMinutes(), sec = v.getSeconds(), two = function (n) { return (n < 10 ? '0' : '') + n; };
    return sec ? h + ':' + two(m) + ':' + two(sec) : two(h) + ':' + two(m);
  }
  return String(v === undefined || v === null ? '' : v);
}

/** "Tue Oct 28" */
function planFlagDay_(d) {
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' +
    ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + ' ' + d.getDate();
}

/** pieceLabel in plain words for a message: "4 x 6:00, rest 2:00, Aerobic, rate 22". */
function planFlagPieceLabel_(p) {
  return pieceLabel(p)
    .replace(/ r undefined/, ', undefined rest')
    .replace(/ start every (\d+:\d\d)/, ', start every $1')
    .replace(/ r(\d+:\d\d)/, ', rest $1')
    .replace(new RegExp(' (' + ZONES.join('|') + ')\\b'), ', $1')
    .replace(/ @ r(\S+)/, ', rate $1');
}

var PLAN_FLAG_SOURCES = { Form: 'Google Form', Logbook: 'Concept2 Logbook', Slack: 'Slack' };

/**
 * What the coach needs to decide: the planned workout and what was logged
 * (pieces, totals, source). Athlete and coach notes, Out notes and weights are
 * left out, as everywhere in Slack. `pieces` are the planned workout pieces.
 */
function planFlagDetail(entry, intervals, pieces) {
  var time = function (s) { return formatTime(Number(s)); };
  var round = function (s) { return time(s).replace(/\.0$/, ''); };
  var lines = [];
  lines.push('*Planned:* ' + (pieces.map(planFlagPieceLabel_).join('; ') || 'not found'));
  var source = PLAN_FLAG_SOURCES[String(entry.Source)] || String(entry.Source || 'unknown');
  var by = String(entry['Entered by'] || '').trim();
  var head = '*Logged* (' + source + (by && by !== String(entry.Athlete) ? ', entered by ' + by : '') + '): ' + (entry.Activity || 'activity not given');
  var mainSet = planMainSetText_(entry['Main set']);
  if (mainSet) head += ', "' + mainSet + '"';
  if (entry.Zone) head += ', ' + entry.Zone;
  lines.push(head);
  intervals.slice().sort(function (a, b) { return Number(a['Interval #']) - Number(b['Interval #']); }).forEach(function (iv) {
    var bits = [time(iv['Work s']), (Number(iv['Work m']) || 0) + ' m'];
    if (Number(iv['Avg rate']) > 0) bits.push(iv['Avg rate'] + ' spm');
    if (Number(iv['Rest s']) > 0) bits.push('rest ' + round(iv['Rest s']));
    lines.push(iv['Interval #'] + '. ' + bits.join(', '));
  });
  lines.push('Total: ' + intervals.length + ' piece' + (intervals.length === 1 ? '' : 's') + ', ' + (Number(entry['Work m']) || 0) + ' m in ' + time(entry['Work s']));
  var extra = [];
  if (Number(entry.RPE) > 0) extra.push('RPE ' + entry.RPE);
  if (Number(entry['Warmup s']) > 0) extra.push('warmup ' + round(entry['Warmup s']));
  if (Number(entry['Cooldown s']) > 0) extra.push('cooldown ' + round(entry['Cooldown s']));
  if (extra.length) lines.push(extra.join(', '));
  return lines.join('\n').slice(0, 2400);
}

/** This many "Not logged" items in one sweep are posted as one summary (David, 2026-11-23: a dozen alerts at midnight). */
var PLAN_BATCH_MIN = 3;

/**
 * Items that only say a planned workout was not logged ("Not logged: 6 x 0:30 Sprint") and were all flagged in one
 * sweep for the same day and session become one summary item, with each athlete listed. Anything else is untouched.
 * The summary's buttons cover every Entry ID. Pure.
 */
function planBatchItems(items) {
  var groups = {}, order = [], out = [];
  items.forEach(function (it) {
    if (/^Not logged: /.test(it.flag) && !(it.missedIds && it.missedIds.length)) {
      var k = dayKey_(it.date) + '|' + it.sessionType;
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(it);
    } else {
      out.push(it);
    }
  });
  order.forEach(function (k) {
    var list = groups[k];
    if (list.length < PLAN_BATCH_MIN) { list.forEach(function (it) { out.push(it); }); return; }
    var flags = list.map(function (it) { return it.flag; }).filter(function (f, i, all) { return all.indexOf(f) === i; });
    var ids = [];
    list.forEach(function (it) { it.entryIds.forEach(function (id) { ids.push(id); }); });
    out.push({
      members: list.map(function (it) { return { athleteId: it.athleteId, day: it.day, ids: it.entryIds, sig: planAlertSig_(it) }; }),
      entryIds: ids, entryId: ids[0], missedIds: [], athlete: list.length + ' athletes', date: list[0].date, sessionType: list[0].sessionType,
      flag: flags.join('. '),
      detail: list.map(function (it) { return '\u2022 ' + it.athlete + ': ' + it.flag; }).join('\n').slice(0, 2400)
    });
  });
  return out;
}

/** The Slack message for one flagged item: text plus Block Kit buttons. The buttons carry every Entry ID it covers. */
function planFlagMessage(item, sheetUrl, updated) {
  // Since 2026-11-23 (David) any log in the practice window is Completed by default, even under half of the plan;
  // the coach downgrades it with a button. `missedIds` now only says the entry did under half of the plan.
  var underHalf = !!(item.missedIds && item.missedIds.length);
  var text = ':warning: Plan check' + (updated ? ' (updated)' : '') + ': ' + item.athlete + ', ' + planFlagDay_(item.date) + ', ' + item.sessionType + '. ' +
    'Counted as Completed, but it may be ' + (underHalf ? 'Modified or Missed' : 'Modified') +
    ': ' + item.flag + '.' + (item.detail ? '\n' + item.detail : '');
  var ids = (item.entryIds || [item.entryId]).join(',');
  var buttons = [{ type: 'button', action_id: 'plan_confirm', value: ids, text: { type: 'plain_text', text: 'Mark Modified' } }];
  if (underHalf) buttons.push({ type: 'button', action_id: 'plan_missed', value: ids, text: { type: 'plain_text', text: 'Mark Missed' } });
  if (item.makeupFor) {
    var mp = String(item.makeupFor).split('-');
    var mday = planFlagDay_(new Date(Number(mp[0]), Number(mp[1]) - 1, Number(mp[2])));
    text += '\nLooks like the make-up for ' + mday + '\'s workout.';
    buttons.push({ type: 'button', action_id: 'plan_makeup', value: ids + '|' + item.makeupFor, text: { type: 'plain_text', text: 'Make-up for ' + mday } });
  }
  buttons.push({ type: 'button', action_id: 'plan_full', value: ids, text: { type: 'plain_text', text: 'Keep Completed' } });
  buttons.push({ type: 'button', action_id: 'plan_open', url: sheetUrl, text: { type: 'plain_text', text: 'Open in Sheet' } });
  return { text: text, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: text } }, { type: 'actions', elements: buttons }] };
}

/** Slack member IDs allowed to press the buttons, from Settings slack.coach_ids. */
function slackCoachIds_(settings) {
  return String(settings['slack.coach_ids'] || '').split(/[\s,;]+/).filter(function (x) { return x; });
}

/**
 * What a button press does. `row` is the entry's current Status and Review status. Ops: 'confirm' and
 * 'full' (since 2026-11-17), and 'modified' and 'reviewed' from older messages. Returns
 * { status: 'forbidden' | 'missing' | 'already' | 'ok', set } where `set` holds the cells to write on 'ok'.
 */
function decidePlanFlagAction(row, op, slackUserId, coachIds, makeupFor) {
  if (!slackUserId || coachIds.indexOf(String(slackUserId)) < 0) return { status: 'forbidden' };
  if (!row) return { status: 'missing' };
  var review = String(row['Review status'] || '').trim();
  if (['confirm', 'full', 'modified', 'reviewed', 'missed', 'makeup'].indexOf(op) < 0) return { status: 'error', error: 'unknown action' };
  if (op === 'makeup') {
    var mp = String(makeupFor || '').split('-');
    if (mp.length !== 3 || String(row['Session type']) !== 'Practice') return { status: 'error', error: 'not a practice entry or no make-up day' };
    if (review !== PLAN_FLAG_AUTO && review !== '') return { status: 'already', reviewStatus: review };
    return { status: 'ok', mark: 'Make-up', set: { 'Session type': 'Make-up', 'Make-up for date': new Date(Number(mp[0]), Number(mp[1]) - 1, Number(mp[2])), 'Review status': PLAN_FLAG_REVIEWED } };
  }
  if (op === 'missed' && (review === PLAN_FLAG_AUTO || review === '')) return { status: 'ok', mark: 'Missed', set: { 'Status': 'Missed', 'Review status': PLAN_FLAG_MISSED } };
  if (review === PLAN_FLAG_AUTO) {
    var wasMissed = String(row.Status) === 'Missed';
    // A flagged entry is still Completed (Full) until the coach says otherwise; older ones were already marked Modified.
    if (op === 'confirm') return { status: 'ok', mark: wasMissed ? 'Missed' : 'Modified', set: wasMissed ? { 'Review status': PLAN_FLAG_MISSED } : { 'Status': 'Modified', 'Review status': PLAN_FLAG_MODIFIED } };
    if (op === 'modified') return { status: 'ok', set: { 'Status': 'Modified', 'Review status': PLAN_FLAG_MODIFIED } };
    return { status: 'ok', set: { 'Status': 'Full', 'Review status': PLAN_FLAG_REVIEWED } };
  }
  if (review !== '') return { status: 'already', reviewStatus: review };
  if (op === 'modified' || op === 'confirm') return { status: 'ok', set: { 'Status': 'Modified', 'Review status': PLAN_FLAG_MODIFIED } };
  return { status: 'ok', set: { 'Review status': PLAN_FLAG_REVIEWED } };
}

/**
 * The cells the plan check writes on an entry it marks: null when the entry is no longer a Full entry with no
 * Review status. `missed` (under half of the planned work, David 2026-11-18) marks it Missed, not Modified. Pure.
 */
function planFlagAutoSet_(row, missed) {
  if (!row || String(row.Status) !== 'Full' || String(row['Review status'] || '').trim() !== '') return null;
  // David, 2026-11-23: any log in the practice window is Completed by default, even under half; a coach downgrades it.
  return { 'Review status': PLAN_FLAG_AUTO };
}

// ---- One alert per athlete and day (David, 2026-12-02) ----
// Each alert is remembered in a Script property PLAN_ALERT|<Athlete ID>|<day>: { ts, ch, sig, at, head, ids, batch, closed }.
// ts/ch: the Slack message (blank when it went through the webhook, which cannot be edited); sig: what it said; at: when
// first posted (ms); head: its first line; ids: the Entry IDs its buttons cover; batch: part of a "Not logged" summary.

var PLAN_ALERT_PREFIX = 'PLAN_ALERT|';
var PLAN_ALERT_CLOSE_MS = 7 * 24 * 3600 * 1000;    // unanswered this long: closed as Completed (David, 2026-12-02)
var PLAN_ALERT_KEEP_MS = 21 * 24 * 3600 * 1000;    // records older than this are dropped

function planAlertKey_(athleteId, day) { return PLAN_ALERT_PREFIX + athleteId + '|' + day; }

/** A short fingerprint of a string (djb2), so a record stays small. Pure. */
function planHash_(str) {
  var h = 5381;
  str = String(str || '');
  for (var i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** What an alert said: its entries, reason and detail. A change means the message is rewritten. Pure. */
function planAlertSig_(item) {
  return (item.entryIds || []).slice().sort().join(',') + '|' + item.flag + '|' + planHash_(item.detail);
}

/** The alert's first line, kept for the closed/cleared rewrite. Pure. */
function planAlertHead_(item) {
  return ('Plan check: ' + item.athlete + ', ' + planFlagDay_(item.date) + ', ' + item.sessionType + '. ' + item.flag).slice(0, 300);
}

/**
 * Splits the plan check's items by the alert already posted for that athlete and day: `fresh` (no alert yet),
 * `changed` ({ item, rec }: the alert says something else now, or it was closed and the day is flagged again: rewrite
 * it), `adopt` (every entry was already flagged before alert records existed: remember it, post nothing); the rest are
 * unchanged and left alone. Pure.
 */
function planAlertSort_(items, records) {
  var out = { fresh: [], changed: [], adopt: [] };
  items.forEach(function (it) {
    var rec = records[planAlertKey_(it.athleteId, it.day)];
    var auto = it.autoIds || [];
    if (!rec && it.entryIds.length && it.entryIds.every(function (id) { return auto.indexOf(id) >= 0; })) out.adopt.push(it);
    else if (!rec) out.fresh.push(it);
    else if (rec.closed || rec.sig !== planAlertSig_(it)) out.changed.push({ item: it, rec: rec });
  });
  return out;
}

/** Entry ID -> { key, rec } for every alert record. Pure. */
function planAlertByEntry_(records) {
  var out = {};
  Object.keys(records).forEach(function (k) { (records[k].ids || []).forEach(function (id) { out[id] = { key: k, rec: records[k] }; }); });
  return out;
}

/**
 * Entries flagged by the plan check (Full, Auto Modified) that no coach answered for 7 days after the alert: they close
 * as Completed (David, 2026-12-02). With no record, or one adopted from before 2026-12-02 (`legacy`), the 7 days run
 * from the end of the entry's day. Returns Entry IDs. Pure.
 */
function planAutoCloseIds_(entries, records, nowMs) {
  var byEntry = planAlertByEntry_(records);
  return entries.filter(function (e) {
    if (String(e.Status) !== 'Full' || String(e['Review status'] || '').trim() !== PLAN_FLAG_AUTO || !isDate_(e.Date)) return false;
    var found = byEntry[e['Entry ID']];
    var from = found && found.rec.at && !found.rec.legacy ? found.rec.at : new Date(e.Date.getFullYear(), e.Date.getMonth(), e.Date.getDate() + 1).getTime();
    return nowMs >= from + PLAN_ALERT_CLOSE_MS;
  }).map(function (e) { return e['Entry ID']; });
}

/** Record keys to drop: first posted more than 21 days ago. Pure. */
function planAlertStale_(records, nowMs) {
  return Object.keys(records).filter(function (k) { return !(records[k].at > nowMs - PLAN_ALERT_KEEP_MS); });
}

/** The rewrite of an alert that is over (closed after 7 days, or cleared by later entries): its first line and why, no buttons. Pure. */
function planClosedMessage_(rec, line) {
  var text = ':white_check_mark: ' + (rec.head || 'Plan check') + '\n' + line;
  return { text: text, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: rec.head || 'Plan check' } }, { type: 'context', elements: [{ type: 'mrkdwn', text: line }] }] };
}

// ---- Sheet side ----

/** Every-15-minutes trigger: marks and posts every newly flagged item. */
function sweepPlanFlags() {
  var lock = lockTry_('sweepPlanFlags', 5000);
  if (!lock) return [];
  try {
    var squads = {};
    readObjects_(TABS.ROSTER).forEach(function (r) { squads[r['Athlete ID']] = r.Squad; });
    // One read of Entries, Intervals and Settings serves all three steps; they are read again only after a step wrote.
    var data = { entries: readObjects_(TABS.ENTRIES), intervals: readObjects_(TABS.INTERVALS), inp: planInputs_() };
    var reload = function () { data.entries = readObjects_(TABS.ENTRIES); data.intervals = readObjects_(TABS.INTERVALS); };
    if (moveExtrasToOyo_(squads, data)) reload();
    if (clearStaleAutoFlags_(squads, data)) reload();
    if (closeUnansweredFlags_(data)) reload();
    return runPlanFlags_(function (posted) {
      return pendingPlanFlags(data.entries, data.intervals, squads, data.inp, new Date(), posted);
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * Takes the "Auto Modified" mark off entries whose day now judges fine (planStaleAutoFlags): a later photo, or a copy
 * dropped, made the workout complete. The entry goes back to no Review status (Completed) with each change in the Change
 * log (Who = Plan check), and one short note goes to the coach channel because the original alert still has its buttons.
 * The caller holds the script lock. Never throws, so the flags still run.
 */
function clearStaleAutoFlags_(squads, data) {
  try {
    data = data || { entries: readObjects_(TABS.ENTRIES), intervals: readObjects_(TABS.INTERVALS), inp: planInputs_() };
    var ids = planStaleAutoFlags(data.entries, data.intervals, squads, data.inp, new Date());
    var n = planCloseFlags_(ids, '', 'later entries made the day complete',
      'Cleared: later entries made the workout complete, counted as Completed.',
      ':white_check_mark: Plan check cleared (later entries made the workout complete, counted as Completed): ');
    return n > 0;
  } catch (err) {
    logChange_({ Who: 'plan check', Tab: TABS.ENTRIES, Note: 'CLEAR FLAGS ERROR: ' + err.message });
    return true;
  }
}

/**
 * Closes flags no coach answered within 7 days of the alert (planAutoCloseIds_): Review status "Reviewed, Full" (kept
 * Completed), a Change log line "no coach answer in 7 days, kept Completed" (Who = Plan check), and the Slack alert
 * rewritten without buttons (David, 2026-12-02). The caller holds the script lock. Never throws.
 */
function closeUnansweredFlags_(data) {
  try {
    var ids = planAutoCloseIds_(data.entries, planAlertRecords_(), Date.now());
    return planCloseFlags_(ids, PLAN_FLAG_REVIEWED, 'no coach answer in 7 days, kept Completed',
      'Closed: kept Completed (no answer in 7 days).',
      ':white_check_mark: Plan check closed with no coach answer in 7 days, kept Completed: ') > 0;
  } catch (err) {
    logChange_({ Who: 'plan check', Tab: TABS.ENTRIES, Note: 'CLOSE FLAGS ERROR: ' + err.message });
    return true;
  }
}

/**
 * Ends flags on these entries: each still Full and Auto Modified gets `review` as its Review status (Change log note
 * `note`); each alert they belong to is rewritten in place with `line` and no buttons. Entries whose alert can't be
 * edited (a webhook post, a "Not logged" summary, an alert from before 2026-12-02) are listed in one short note that
 * starts with `summary`. Returns how many entries changed.
 */
function planCloseFlags_(ids, review, note, line, summary) {
  if (!ids.length) return 0;
  var props = PropertiesService.getScriptProperties();
  var records = planAlertRecords_(props);
  var byEntry = planAlertByEntry_(records);
  var edit = {}, listed = [], n = 0;
  ids.forEach(function (id) {
    var entry = entryRowById_(id);
    if (!entry || String(entry.Status) !== 'Full' || String(entry['Review status'] || '').trim() !== PLAN_FLAG_AUTO) return;
    writeEntryCells_(entry, { 'Review status': review }, 'Plan check', note);
    n++;
    var found = byEntry[id];
    if (found && found.rec.ts && !found.rec.batch) { edit[found.key] = found.rec; return; }
    var who = entry.Athlete + ', ' + planFlagDay_(entry.Date);
    if (listed.indexOf(who) < 0) listed.push(who);
  });
  if (!n) return 0;
  SpreadsheetApp.flush();
  Object.keys(edit).forEach(function (k) {
    var rec = edit[k];
    if (planSlackSend_(planClosedMessage_(rec, line), rec.ts).ok) {
      rec.closed = true;
      props.setProperty(k, JSON.stringify(rec));
    } else {
      var who = String(rec.head || '').replace(/^Plan check: /, '').split('. ')[0];
      if (listed.indexOf(who) < 0) listed.push(who);
    }
  });
  if (listed.length) planSlackSend_({ text: summary + listed.join('; ') + '.' }, '', true);
  return n;
}

/** Every alert record: key -> record. */
function planAlertRecords_(props) {
  var all = (props || PropertiesService.getScriptProperties()).getProperties();
  var out = {};
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(PLAN_ALERT_PREFIX) !== 0) return;
    try { out[k] = JSON.parse(all[k]); } catch (err) { /* a bad record is dropped by the next prune */ out[k] = {}; }
  });
  return out;
}

/**
 * Posts a message to #ergbot-coaches, or rewrites the one at `ts`, through the site's ErgBot app (/api/coach-alert, the
 * feed key; the bot token stays in Netlify). A new post falls back to the alert webhook, which cannot be edited later
 * (ts ''). `plain` skips the app and uses the webhook (one-off notes). { ok, ts, channel }.
 */
var planSiteUrl_ = '';   // read once per run
function planSlackSend_(msg, ts, plain) {
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty(FEED_KEY_PROP);
  if (!plain && key) {
    try {
      planSiteUrl_ = planSiteUrl_ || String(getSettings()['site.url'] || 'https://whitmanrowingcentral.netlify.app').replace(/\/+$/, '');
      var site = planSiteUrl_;
      var res = UrlFetchApp.fetch(site + '/api/coach-alert', {
        method: 'post', contentType: 'text/plain', muteHttpExceptions: true,
        payload: JSON.stringify({ key: key, ts: ts || '', text: msg.text, blocks: msg.blocks || null })
      });
      var body = JSON.parse(res.getContentText());
      if (body && body.ok) return { ok: true, ts: String(body.ts || ''), channel: String(body.channel || '') };
    } catch (err) {
      // fall through to the webhook
    }
  }
  if (ts) return { ok: false };   // an edit needs the app
  var hook = props.getProperty(SLACK_WEBHOOK_PROP);
  if (!hook) return { ok: !key, ts: '' };   // nothing set up at all: entries are still marked (the site shows why)
  var r = UrlFetchApp.fetch(hook, { method: 'post', contentType: 'application/json', payload: JSON.stringify(msg), muteHttpExceptions: true });
  return { ok: r.getResponseCode() === 200, ts: '' };
}

/**
 * Moves extra practice work (planExtras) to OYO: Session type OYO, Status blank (as OYO rows are), Review status
 * "Extra work, OYO", a Coach note, each change in the Change log (Who = Plan check). No Slack message (David,
 * 2026-11-21: quiet). The caller holds the script lock. Never throws, so the flags still run.
 */
function moveExtrasToOyo_(squads, data) {
  try {
    data = data || { entries: readObjects_(TABS.ENTRIES), intervals: readObjects_(TABS.INTERVALS), inp: planInputs_() };
    var extras = planExtras(data.entries, data.intervals, squads, data.inp, new Date());
    extras.forEach(function (x) {
      var entry = entryRowById_(x.entryId);
      if (!entry || String(entry['Session type']) !== 'Practice') return;
      var note = String(entry['Coach note'] || '');
      writeEntryCells_(entry, {
        'Session type': 'OYO', 'Status': '', 'Review status': PLAN_EXTRA_REVIEW,
        'Coach note': (note ? note + ' | ' : '') + 'Extra work at practice, counted as OYO (' + x.why + ')'
      }, 'Plan check', 'extra work at practice, counted as OYO');
    });
    if (extras.length) SpreadsheetApp.flush();
    return extras.length > 0;
  } catch (err) {
    logChange_({ Who: 'plan check', Tab: TABS.ENTRIES, Note: 'EXTRA WORK CHECK ERROR: ' + err.message });
    return true;
  }
}

/**
 * Settings `athlete.incomplete_msgs` (David, 2026-11-30): 'on' lets ErgBot tell an athlete their workout was not the plan
 * in full (Logbook DM, photo and /log save replies). Off when missing or anything else: athletes were told they were
 * incomplete the moment a Logbook piece synced mid-workout (20 of 60 min, switching bike to rower). Coach alerts and
 * the plan check itself are not affected. Pure.
 */
function athleteIncompleteMsgsOn_(settings) {
  return /^(on|yes|y|true)$/i.test(String((settings || {})['athlete.incomplete_msgs'] || '').trim());
}

/**
 * planFlagsAfterSave_ for a caller that has already let go of the lock (slackSave_): takes the lock for the check and
 * gives up after 10 s. The 15-minute sweep then finds the entry, so nothing is lost. Never throws.
 */
function planFlagsAfterSaveLocked_(entry, squads) {
  var lock = lockTry_('planFlagsAfterSaveLocked_', 10000);
  if (!lock) return false;
  try {
    return planFlagsAfterSave_(entry, squads);
  } finally {
    lock.releaseLock();
  }
}

/**
 * After a save, only the saved entry's own day is judged and posted (Dec 9: a Tuesday Logbook save re-judged the athlete's
 * Monday and posted Monday's alert Tuesday evening). Other days wait for the 15-minute sweep. Pure.
 */
function planItemsForSavedDay_(items, entry) {
  var day = isDate_(entry.Date) ? dayKey_(entry.Date) : '';
  return items.filter(function (it) { return !day || it.day === day; });
}

/**
 * Right after a Slack or site save (the caller holds the script lock): runs the plan check for that
 * athlete's recent entries, so a workout that isn't the plan is marked Modified and posted at once.
 * 'Missed' or 'Modified' when the saved entry was flagged (so the reply says the mark it got), else false.
 * Never throws: the save has already happened.
 */
function planFlagsAfterSave_(entry, squads) {
  try {
    var id = String(entry['Athlete ID']), ids = {};
    var mine = readObjects_(TABS.ENTRIES).filter(function (e) { return String(e['Athlete ID']) === id; });
    mine.forEach(function (e) { ids[e['Entry ID']] = true; });
    var ivs = readObjects_(TABS.INTERVALS).filter(function (iv) { return ids[iv['Entry ID']]; });
    var hit = false;
    runPlanFlags_(function (posted) {
      var items = planItemsForSavedDay_(pendingPlanFlags(mine, ivs, squads, planInputs_(), new Date(), posted), entry);
      items.forEach(function (it) {
        if (it.entryIds.indexOf(entry['Entry ID']) < 0) return;
        hit = (it.missedIds || []).indexOf(entry['Entry ID']) >= 0 ? 'Missed' : 'Modified';
      });
      return items;
    });
    return hit;
  } catch (err) {
    logChange_({ Who: 'plan check', Tab: TABS.ENTRIES, 'Row ID': entry['Entry ID'], Note: 'PLAN CHECK ERROR: ' + err.message });
    return false;
  }
}

/**
 * Sends the plan check's alerts: one #ergbot-coaches message per athlete and day (David, 2026-12-02). A day with no
 * alert yet gets a new post (three or more "Not logged" days become one summary); a day whose alert now says something
 * else (a later entry, a new reason) has its message rewritten in place, marked "(updated)"; an unchanged day is left
 * alone. Entries still blank get Review status "Auto Modified" (they stay Completed). The caller holds the script lock.
 * A failed post stops here and is retried at the next sweep. Returns the Entry IDs marked.
 */
function runPlanFlags_(findItems) {
  var props = PropertiesService.getScriptProperties();
  var records = planAlertRecords_(props);
  var now = Date.now();
  // Days already alerted are judged again every time; planAlertSort_ decides what changed.
  var sorted = planAlertSort_(findItems([]), records);
  sorted.adopt.forEach(function (it) {   // flagged before 2026-12-02: its webhook alert can't be edited, but it is not posted twice
    props.setProperty(planAlertKey_(it.athleteId, it.day), JSON.stringify({
      ts: '', ch: '', sig: planAlertSig_(it), at: now, head: planAlertHead_(it), ids: it.entryIds, batch: false, legacy: true
    }));
  });
  var sends = planBatchItems(sorted.fresh).map(function (it) { return { item: it, rec: null }; })
    .concat(sorted.changed.map(function (c) { return { item: c.item, rec: c.rec }; }));
  var marked = [];
  if (sends.length) {
    var sheetUrl = ss_().getUrl() + '#gid=' + tab_(TABS.ENTRIES).getSheetId();
    for (var i = 0; i < sends.length; i++) {
      var it = sends[i].item, rec = sends[i].rec;
      var msg = planFlagMessage(it, sheetUrl, !!rec);
      // A batch summary covers other athletes, so a changed day gets its own message instead of rewriting it.
      var editTs = rec && rec.ts && !rec.batch ? rec.ts : '';
      var res = planSlackSend_(msg, editTs);
      if (!res.ok && editTs) res = planSlackSend_(msg, '');   // the old message is gone: post again
      if (!res.ok) break;   // retried at the next sweep
      var members = it.members || [{ athleteId: it.athleteId, day: it.day, ids: it.entryIds, sig: planAlertSig_(it) }];
      members.forEach(function (m) {
        props.setProperty(planAlertKey_(m.athleteId, m.day), JSON.stringify({
          ts: res.ts || '', ch: res.channel || '', sig: m.sig, at: rec && rec.at ? rec.at : now,
          head: planAlertHead_(it), ids: m.ids, batch: !!it.members, legacy: !!(rec && rec.legacy)
        }));
      });
      it.entryIds.forEach(function (id) {
        var entry = entryRowById_(id);
        var set = planFlagAutoSet_(entry, (it.missedIds || []).indexOf(id) >= 0);
        if (!set) return;
        writeEntryCells_(entry, set, 'Plan check', 'not the planned workout: ' + it.flag);
        marked.push(id);
      });
    }
    SpreadsheetApp.flush();
  }
  planAlertStale_(records, now).forEach(function (k) { props.deleteProperty(k); });
  return marked;
}

/** Writes cells on one Entries row (from entryRowById_), each change logged to the Change log. */
function writeEntryCells_(entry, set, who, note) {
  var sheet = tab_(TABS.ENTRIES);
  var headers = HEADERS[TABS.ENTRIES];
  Object.keys(set).forEach(function (field) {
    var cell = sheet.getRange(entry.row, headers.indexOf(field) + 1);
    logChange_({
      Who: who, Tab: TABS.ENTRIES, Cell: cell.getA1Notation(), 'Row ID': entry['Entry ID'],
      Field: field, 'Old value': entry[field], 'New value': set[field], Note: String(note || '').slice(0, 200)
    });
    cell.setValue(set[field]);
  });
}

/** Entries row for an Entry ID: {row, status, review} or null. */
function entryRowById_(entryId) {
  var sheet = tab_(TABS.ENTRIES);
  var last = sheet.getLastRow();
  if (last < 2) return null;
  var found = sheet.getRange(2, 1, last - 1, 1).createTextFinder(String(entryId)).matchEntireCell(true).findNext();
  if (!found) return null;
  var headers = HEADERS[TABS.ENTRIES];
  var values = sheet.getRange(found.getRow(), 1, 1, headers.length).getValues()[0];
  var out = { row: found.getRow() };
  headers.forEach(function (h, i) { out[h] = values[i]; });
  return out;
}

/**
 * doPost action from the Slack function: body { entryId (one ID, or several joined by commas), op,
 * slackUserId, slackName }. Decides and writes under the script lock so two coaches pressing together
 * can't both win.
 */
function applyPlanFlagAction_(body) {
  // Many buttons pressed at once queue on the lock. A timeout used to escape as Google's HTML error page; answer 'busy' so the site retries.
  var lock = lockTry_('applyPlanFlagAction_', 30000);
  if (!lock) return { status: 'busy' };
  try {
    var idPart = String(body.entryId || '').split('|');   // 'E1,E2|2026-12-10': the make-up button adds its day
    var makeupFor = idPart[1] || '';
    var ids = idPart[0].split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x; });
    if (!ids.length) return { status: 'missing' };
    var coachIds = slackCoachIds_(getSettings());
    var who = 'Slack, ' + String(body.slackName || body.slackUserId).slice(0, 40);
    var first = null, changed = 0;
    ids.forEach(function (id) {
      var entry = entryRowById_(id);
      var d = decidePlanFlagAction(entry, body.op, body.slackUserId, coachIds, makeupFor);
      if (!first) first = d;
      if (d.status !== 'ok') return;
      writeEntryCells_(entry, d.set, who, 'plan flag button');
      changed++;
    });
    SpreadsheetApp.flush();
    if (!changed) return first;
    return { status: 'ok', op: body.op, by: String(body.slackName || ''), mark: first && first.mark ? first.mark : '' };
  } catch (err) {
    return { status: 'error', error: err.message };
  } finally {
    lock.releaseLock();
  }
}
