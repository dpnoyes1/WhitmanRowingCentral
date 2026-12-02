/**
 * Plan flags in Slack (David, 2026-10-28; changed 2026-11-17). A practice or make-up logged as Full that is not
 * exactly the planned workout (fewer pieces, a piece cut short, a different workout, or a skipped workout on
 * a day with several) gets one message in the coach channel (David, 2026-11-23: it stays Completed until a coach
 * presses Mark Modified; under half of the plan is still marked Missed at once; before that it was marked Modified first)
 * (#ergbot-coaches, through the alert webhook) with three buttons: Mark Modified, Keep Completed, Open
 * in Sheet. It runs right after a Slack or site save, and an every-15-minutes sweep catches the rest (Logbook,
 * Form). The Netlify function behind the Slack app (site/functions/slack-background.mjs) sends a press back
 * here through the feed key. Only member IDs in Settings slack.coach_ids may decide; the first press wins and
 * the other coaches see who pressed.
 */

var PLAN_FLAGS_POSTED_PROP = 'PLAN_FLAGS_POSTED';
var PLAN_FLAG_LOOKBACK_DAYS = 3;
var PLAN_FLAG_ACTION = 'plan-flag-action';
var PLAN_FLAG_REVIEWED = 'Reviewed, Full';
var PLAN_FLAG_MODIFIED = 'Reviewed, Modified';
var PLAN_FLAG_AUTO = 'Auto Modified';   // flagged by the plan check, waiting for a coach: Missed when under half was done, else still Full (Completed) since 2026-11-23
var PLAN_FLAG_MISSED = 'Reviewed, Missed';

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
      if (!groups[key]) { groups[key] = { day: dayKey_(best.row.Date), first: e, rows: [], work: {}, done: {}, out: false }; order.push(key); }
      var g = groups[key];
      if (String(e.Status) === 'Out') { g.out = true; return; }
      g.done[String(best.row['Workout ID']).trim()] = true;
      var open = String(e.Status) === 'Full' && review === '' && posted.indexOf(e['Entry ID']) < 0;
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
    Object.keys(g.work).forEach(function (wid) { planJudgeWorkout_(g, g.work[wid], inp, todayKey, today.getTime(), settled); });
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
      entryIds: hit.map(function (x) { return x.e['Entry ID']; }), entryId: hit[0].e['Entry ID'],
      missedIds: hit.filter(function (x) { return x.missed; }).map(function (x) { return x.e['Entry ID']; }),
      athlete: g.first.Athlete, date: hit[0].e.Date, sessionType: hit[0].e['Session type'], flag: reasons.join('. '),
      detail: planFlagDetails_(hit, byEntry)
    });
  });
  return out;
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
      if (a.length < b.length || (a.length === b.length && j < i)) drop[i] = true;
    });
  });
  return items.filter(function (x, i) { return !drop[i]; });
}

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
      entryIds: ids, entryId: ids[0], missedIds: [], athlete: list.length + ' athletes', date: list[0].date, sessionType: list[0].sessionType,
      flag: flags.join('. '),
      detail: list.map(function (it) { return '\u2022 ' + it.athlete + ': ' + it.flag; }).join('\n').slice(0, 2400)
    });
  });
  return out;
}

/** The Slack message for one flagged item: text plus Block Kit buttons. The buttons carry every Entry ID it covers. */
function planFlagMessage(item, sheetUrl) {
  // Since 2026-11-23 (David) any log in the practice window is Completed by default, even under half of the plan;
  // the coach downgrades it with a button. `missedIds` now only says the entry did under half of the plan.
  var underHalf = !!(item.missedIds && item.missedIds.length);
  var text = ':warning: Plan check: ' + item.athlete + ', ' + planFlagDay_(item.date) + ', ' + item.sessionType + '. ' +
    'Counted as Completed, but it may be ' + (underHalf ? 'Modified or Missed' : 'Modified') +
    ': ' + item.flag + '.' + (item.detail ? '\n' + item.detail : '');
  var ids = (item.entryIds || [item.entryId]).join(',');
  var buttons = [{ type: 'button', action_id: 'plan_confirm', value: ids, text: { type: 'plain_text', text: 'Mark Modified' } }];
  if (underHalf) buttons.push({ type: 'button', action_id: 'plan_missed', value: ids, text: { type: 'plain_text', text: 'Mark Missed' } });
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
function decidePlanFlagAction(row, op, slackUserId, coachIds) {
  if (!slackUserId || coachIds.indexOf(String(slackUserId)) < 0) return { status: 'forbidden' };
  if (!row) return { status: 'missing' };
  var review = String(row['Review status'] || '').trim();
  if (['confirm', 'full', 'modified', 'reviewed', 'missed'].indexOf(op) < 0) return { status: 'error', error: 'unknown action' };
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

// ---- Sheet side ----

/** Every-15-minutes trigger: marks and posts every newly flagged item. */
function sweepPlanFlags() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return [];
  try {
    var squads = {};
    readObjects_(TABS.ROSTER).forEach(function (r) { squads[r['Athlete ID']] = r.Squad; });
    // One read of Entries, Intervals and Settings serves all three steps; they are read again only after a step wrote.
    var data = { entries: readObjects_(TABS.ENTRIES), intervals: readObjects_(TABS.INTERVALS), inp: planInputs_() };
    var reload = function () { data.entries = readObjects_(TABS.ENTRIES); data.intervals = readObjects_(TABS.INTERVALS); };
    if (moveExtrasToOyo_(squads, data)) reload();
    if (clearStaleAutoFlags_(squads, data)) reload();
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
    var cleared = [];
    ids.forEach(function (id) {
      var entry = entryRowById_(id);
      if (!entry || String(entry.Status) !== 'Full' || String(entry['Review status'] || '').trim() !== PLAN_FLAG_AUTO) return;
      writeEntryCells_(entry, { 'Review status': '' }, 'Plan check', 'later entries made the day complete');
      var line = entry.Athlete + ', ' + planFlagDay_(entry.Date);
      if (cleared.indexOf(line) < 0) cleared.push(line);
    });
    if (!cleared.length) return false;
    SpreadsheetApp.flush();
    var hook = PropertiesService.getScriptProperties().getProperty(SLACK_WEBHOOK_PROP);
    if (hook) {
      UrlFetchApp.fetch(hook, {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        payload: JSON.stringify({ text: ':white_check_mark: Plan check cleared (later entries made the workout complete, counted as Completed): ' + cleared.join('; ') + '.' })
      });
    }
    return true;
  } catch (err) {
    logChange_({ Who: 'plan check', Tab: TABS.ENTRIES, Note: 'CLEAR FLAGS ERROR: ' + err.message });
    return true;
  }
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
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return false;
  try {
    return planFlagsAfterSave_(entry, squads);
  } finally {
    lock.releaseLock();
  }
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
      var items = pendingPlanFlags(mine, ivs, squads, planInputs_(), new Date(), posted);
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
 * Posts each item to the coach channel and marks its entries Modified (Review status "Auto Modified").
 * The caller holds the script lock. With no webhook the entries are still marked (the site shows why).
 * A failed post stops here and is retried at the next sweep. Returns the Entry IDs marked.
 */
function runPlanFlags_(findItems) {
  var props = PropertiesService.getScriptProperties();
  var hook = props.getProperty(SLACK_WEBHOOK_PROP);
  var posted = [];
  try { posted = JSON.parse(props.getProperty(PLAN_FLAGS_POSTED_PROP) || '[]'); } catch (err) { posted = []; }
  var items = planBatchItems(findItems(posted));
  if (!items.length) return [];
  var sheetUrl = ss_().getUrl() + '#gid=' + tab_(TABS.ENTRIES).getSheetId();
  var marked = [];
  for (var i = 0; i < items.length; i++) {
    if (hook) {
      var res = UrlFetchApp.fetch(hook, {
        method: 'post', contentType: 'application/json',
        payload: JSON.stringify(planFlagMessage(items[i], sheetUrl)), muteHttpExceptions: true
      });
      if (res.getResponseCode() !== 200) break;   // retried at the next sweep
    }
    items[i].entryIds.forEach(function (id) {
      posted.push(id);
      var entry = entryRowById_(id);
      var set = planFlagAutoSet_(entry, (items[i].missedIds || []).indexOf(id) >= 0);
      if (!set) return;
      writeEntryCells_(entry, set, 'Plan check', 'not the planned workout: ' + items[i].flag);
      marked.push(id);
    });
  }
  props.setProperty(PLAN_FLAGS_POSTED_PROP, JSON.stringify(posted.slice(-300)));
  SpreadsheetApp.flush();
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
  var lock = LockService.getScriptLock();
  // Many buttons pressed at once queue on the lock. A timeout used to escape as Google's HTML error page; answer 'busy' so the site retries.
  if (!lock.tryLock(30000)) return { status: 'busy' };
  try {
    var ids = String(body.entryId || '').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x; });
    if (!ids.length) return { status: 'missing' };
    var coachIds = slackCoachIds_(getSettings());
    var who = 'Slack, ' + String(body.slackName || body.slackUserId).slice(0, 40);
    var first = null, changed = 0;
    ids.forEach(function (id) {
      var entry = entryRowById_(id);
      var d = decidePlanFlagAction(entry, body.op, body.slackUserId, coachIds);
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
