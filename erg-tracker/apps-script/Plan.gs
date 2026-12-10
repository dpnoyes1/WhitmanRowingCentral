/**
 * Weekly plan: workout library, schedule, per-athlete targets and plan checks.
 * Pure functions only (no Sheet calls) so the Netlify site can port them.
 *
 * Targets come from watts only: a % of the athlete's season-best 2k or 20'
 * watts. Weight is never an input here.
 */

var PLAN_BASES = { '2k': '2000m', "20'": '20min' };
var PLAN_RANGE_ZONES = ['Aerobic'];   // steady state shows a range; the Threshold zones and Anaerobic a single number

/** Concept2 pace/watts: watts = 2.80 / (sec per meter)^3. */
function wattsFromSplit(split500) {
  if (!split500) return null;
  return 2.80 / Math.pow(split500 / 500, 3);
}

function splitFromWatts(watts) {
  if (!watts) return null;
  return 500 * Math.pow(2.80 / watts, 1 / 3);
}

/** Watts for a 2000m (Time s) or 20min (Meters) benchmark row. */
function benchmarkWatts(test, timeS, meters) {
  if (test === '2000m' && Number(timeS) > 0) return wattsFromSplit(Number(timeS) / 4);
  if (test === '20min' && Number(meters) > 0) return wattsFromSplit(1200 * 500 / Number(meters));
  return null;
}

/** Start of the school year containing `date`. mmdd like "07-01". */
function schoolYearStart(date, mmdd) {
  var p = String(mmdd || '07-01').split('-').map(Number);
  var start = new Date(date.getFullYear(), p[0] - 1, p[1]);
  if (start > date) start = new Date(date.getFullYear() - 1, p[0] - 1, p[1]);
  return start;
}

/**
 * Season-best watts for an athlete on a base ('2k' or "20'") as of `onDate`.
 * Uses this school year's best; if there is none, last school year's best.
 * Rows with a Review status containing "reject" are ignored.
 * Returns { watts, date, test, season: 'current' | 'previous' } or null.
 */
function seasonBestWatts(benchmarks, athleteId, base, onDate, yearStartMMDD) {
  var test = PLAN_BASES[base];
  if (!test) return null;
  var start = schoolYearStart(onDate, yearStartMMDD);
  var prevStart = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate());
  var best = { current: null, previous: null };
  benchmarks.forEach(function (b) {
    if (b['Athlete ID'] !== athleteId || b.Test !== test) return;
    if (/reject/i.test(String(b['Review status'] || ''))) return;
    var d = b.Date;
    if (!isDate_(d) || d > onDate || d < prevStart) return;
    var w = benchmarkWatts(test, b['Time s'], b.Meters);
    if (!w) return;
    var season = d >= start ? 'current' : 'previous';
    if (!best[season] || w > best[season].watts) best[season] = { watts: w, date: d, test: test, season: season };
  });
  return best.current || best.previous;
}

/**
 * Open workouts (David, 2026-11-23: "60' of work in any format"). A Workouts row with Work type Open and Work
 * = the target in counted time (like 60:00). Every Practice entry the athlete logs that day, any activity and
 * any shape, counts its work time x its activity multiplier toward the target (48:00 of running at 1.25 is 60:00).
 * 100% or more is Completed; the plan check judges it once, when the day is over (planOpenDayItems_ in PlanFlags.gs).
 */
var PLAN_OPEN_ACTIVITY = 'Any activity';
/** An open day is met within this many seconds of the target (a 59:59.9 photo read counts). */
var PLAN_OPEN_SLACK_S = 1;

/** The multiplier for an activity: Settings `multiplier.<activity>` (0 counts), else the built-in default, else 1. Pure. */
function planActivityMultiplier_(activity, settings) {
  var v = (settings || {})['multiplier.' + activity];
  if (v !== undefined && v !== null && String(v).trim() !== '' && isFinite(Number(v))) return Number(v);
  for (var i = 0; i < ACTIVITIES.length; i++) if (ACTIVITIES[i][0] === activity) return Number(ACTIVITIES[i][1]);
  return 1;
}

/** The multiplier for one entry: HR-rated activities (Bike, Stair stepper, Swim, Elliptical, Other) count 1 at or above the Settings full-effort average HR, else the lower multiplier, also with no HR saved (David, 2026-11-25); everything else uses its activity multiplier. Pure. */
function planEntryMultiplier_(entry, settings) {
  var activity = String(entry.Activity || '');
  if (HR_RATED_ACTIVITIES.indexOf(activity) < 0) return planActivityMultiplier_(activity, settings);
  var st = settings || {};
  var high = parseFloat(st['hr.high_bpm']); if (isNaN(high)) high = 145;
  var low = parseFloat(st['hr.low_multiplier']); if (isNaN(low)) low = 0.75;
  var hr = parseFloat(entry['Avg HR']);
  // Other (David, 2026-12-03) also needs a saved photo: a typed HR alone stays at the low multiplier.
  if (activity === 'Other' && !String(entry['Photo link'] || '').trim()) return low;
  return !isNaN(hr) && hr >= high ? 1 : low;
}

/** Counted seconds of work in these entries (Work s x activity multiplier); Out entries count 0. Pure. */
function planOpenCountedS_(entries, settings) {
  var sum = 0;
  entries.forEach(function (e) {
    if (String(e.Status) === 'Out') return;
    sum += (Number(e['Work s']) || 0) * planEntryMultiplier_(e, settings);
  });
  return sum;
}

/** { gotS, wantS, fraction, met, missed } for an open day. met = 100% or more (within PLAN_OPEN_SLACK_S); missed = under half. Pure. */
function planOpenResult_(gotS, wantS) {
  var frac = wantS > 0 ? gotS / wantS : 1;
  return { gotS: gotS, wantS: wantS, fraction: frac, met: gotS + PLAN_OPEN_SLACK_S >= wantS, missed: frac < PLAN_NOT_DONE_BELOW };
}

/** True when a planned workout's pieces are an open workout. */
function planIsOpen_(pieces) {
  return !!(pieces && pieces.length && pieces[0].workType === 'Open');
}

/** Workouts tab rows for one Workout ID, parsed and in Piece # order. Throws on bad rows. */
function workoutPieces(workoutRows, workoutId) {
  return workoutRows
    .filter(function (r) { return String(r['Workout ID']).trim() === String(workoutId).trim(); })
    .sort(function (a, b) { return Number(a['Piece #']) - Number(b['Piece #']); })
    .map(function (r) {
      var where = 'Workout ' + workoutId + ' piece ' + r['Piece #'];
      var type = String(r['Work type']).trim();
      var reps = Number(r.Reps || 1);
      if (!(reps >= 1)) throw new Error(where + ': Reps must be 1 or more');
      var piece = {
        piece: Number(r['Piece #']),
        name: String(r.Name || '').trim(),
        reps: reps,
        workType: type,
        workS: null,
        workM: null,
        // Rest: a time, blank, or "Undefined" (PM5 undefined rest). "Start every"
        // is a common send-off (8 x 500m start every 3:30), so rest varies by athlete.
        restS: /^undef/i.test(String(r.Rest || '').trim()) ? null : (parseTime(r.Rest) || 0),
        restUndefined: /^undef/i.test(String(r.Rest || '').trim()) || !!String(r['Start every'] || '').trim(),
        startEveryS: parseTime(r['Start every']) || null,
        activity: String(r.Activity || 'Erg (RowErg)').trim(),
        // An old plain "Threshold" row becomes 2k or 20' Threshold by its Base (David, 2026-11-30).
        zone: normalizeZone_(r.Zone, String(r.Base || '').trim() === "20'"),
        base: String(r.Base || '').trim(),
        lowPct: r['Target low %'] === '' || r['Target low %'] === undefined ? null : Number(r['Target low %']),
        highPct: r['Target high %'] === '' || r['Target high %'] === undefined ? null : Number(r['Target high %']),
        rate: String(r.Rate || '').trim(),
        notes: String(r.Notes || '').trim(),
        unit: String(r.Unit || '').trim(),
        paceS: String(r['Pace target'] === undefined ? '' : r['Pace target']).trim() ? parseTime(r['Pace target']) : null
      };
      if (type === 'Time') piece.workS = parseTime(r.Work);
      else if (type === 'Distance') piece.workM = Number(String(r.Work).replace(/\s*m$/i, ''));
      else if (type === 'Open') { piece.workS = parseTime(r.Work); piece.activity = PLAN_OPEN_ACTIVITY; piece.reps = 1; piece.restS = 0; piece.restUndefined = false; }
      else throw new Error(where + ': Work type must be Time, Distance or Open');
      if (!(piece.workS > 0 || piece.workM > 0)) throw new Error(where + ': Work is missing or not a number');
      return piece;
    });
}

/** Metres in a mile, for run distances kept in metres and shown in miles. */
var METERS_PER_MILE = 1609.344;

/** "3 mi" or "5 km" for a Run piece kept in metres, else "500m". Pure. */
function pieceDistanceText_(p) {
  if (p.activity === 'Run' && p.unit === 'km') return Math.round(p.workM / 10) / 100 + ' km';
  if (p.activity === 'Run') return Math.round(p.workM / METERS_PER_MILE * 100) / 100 + ' mi';
  return p.workM + 'm';
}

/** A coach's custom goal pace as text: "1:45.0 /500m", or "8:00 /mi" for a Run. '' when none. Pure. */
function pieceGoalText_(p) {
  if (!p.paceS) return '';
  return formatTime(p.paceS).replace(/\.0$/, '') + (p.activity === 'Run' ? (p.unit === 'km' ? ' /km' : ' /mi') : ' /500m');
}

/** "3 x 20:00 r2:00 Aerobic" style label for one piece row. */
function pieceLabel(p) {
  if (p.workType === 'Open') return 'Open: ' + formatTime(p.workS).replace(/\.0$/, '') + ' of any activity (counted at activity multipliers)';
  var work = p.workType === 'Time' ? formatTime(p.workS).replace(/\.0$/, '') : pieceDistanceText_(p);
  var rest = p.startEveryS ? ' start every ' + formatTime(p.startEveryS).replace(/\.0$/, '')
    : p.restUndefined ? ' r undefined'
    : p.restS ? ' r' + formatTime(p.restS).replace(/\.0$/, '') : '';
  var rate = p.rate ? ' @ r' + p.rate : '';
  var goal = p.paceS ? ' goal ' + pieceGoalText_(p) : '';
  return (p.activity === 'Run' ? 'Run ' : '') + (p.reps > 1 ? p.reps + ' x ' : '') + work + rest + (p.zone ? ' ' + p.zone : '') + rate + goal;
}

/**
 * Target % for a piece: the piece's own % if set, else the zone default from
 * Settings (target.<zone>.<2000m|20min>, "55-65" or "80"). Returns
 * { base, low, high } or null when the piece has no erg target.
 */
function pieceTargetPct(p, settings) {
  if (p.activity !== 'Erg (RowErg)') return null;
  if (p.paceS) return null;   // the coach typed a goal pace: that is the target, no % of her test
  // A coach-typed "X% of Y" (Target % plus Base, David 2026-11-30) is each rower's own target off their own test, in any zone.
  var custom = (p.lowPct !== null && p.lowPct !== undefined) || (p.highPct !== null && p.highPct !== undefined);
  // Sprint work (the builder's Sprint category = Anaerobic zone) gets no default target (David, 2026-11-16).
  if (p.zone === 'Anaerobic' && !custom) return null;
  // Aerobic zones work like cycling power zones off FTP: % of her 20' watts first, the 2k only when she has no 20' (David, 2026-11-16).
  // A Threshold zone names its own test, so the zone sets the base whatever the Base column says.
  var zone = normalizeZone_(p.zone, p.base === "20'");
  var base = (custom && p.base) || ZONE_BASE[zone] || p.base || (zone === 'Aerobic' ? "20'" : (settings['target.default_base'] || '2k'));
  if (!PLAN_BASES[base]) return null;
  var low = p.lowPct;
  var high = p.highPct;
  if (low === null && high === null) {
    if (!zone) return null;
    var def = settings['target.' + zone + '.' + PLAN_BASES[base]];
    if (!def) return null;
    var parts = String(def).split('-').map(Number);
    low = parts[0];
    high = parts.length > 1 ? parts[1] : parts[0];
  }
  if (low === null) low = high;
  if (high === null) high = low;
  if (!(low > 0)) return null;
  return { base: base, low: Math.min(low, high), high: Math.max(low, high) };
}

/** "95-100% of 2k" (or "80% of 20'") for a piece: its own % or the zone default, and the test it is based on. '' with no % target. */
function pieceTargetPctText_(p, settings) {
  var pct = pieceTargetPct(p, settings);
  if (!pct) return '';
  var n = pct.low === pct.high ? String(pct.low) : pct.low + '-' + pct.high;
  return n + '% of ' + pct.base;
}

/**
 * Target for one athlete on one piece. baseWatts is their season-best watts on
 * the piece's base. Returns watts and splits (seconds per 500m, slow edge and
 * fast edge), or null if no target applies.
 */
function pieceTarget(p, baseWatts, settings) {
  var pct = pieceTargetPct(p, settings);
  if (!pct || !baseWatts) return null;
  var lowW = Math.round(baseWatts * pct.low / 100);
  var highW = Math.round(baseWatts * pct.high / 100);
  return {
    base: pct.base,
    lowPct: pct.low,
    highPct: pct.high,
    range: lowW !== highW,
    lowW: lowW,
    highW: highW,
    slowSplit: roundTenths_(splitFromWatts(lowW)),
    fastSplit: roundTenths_(splitFromWatts(highW))
  };
}

/**
 * Target for a piece from an athlete's season-best watts per base ({ '2k': w, "20'": w }).
 * Uses the piece's own base; with no test on that base it falls back to the other one,
 * using that zone's own % for the other test (David, 2026-11-16), so a rower with only a 20'
 * still gets an aerobic target. Null when she has neither, or the piece has no erg target.
 */
function pieceTargetFromBases(p, baseWatts, settings) {
  var pct = pieceTargetPct(p, settings);
  if (!pct) return null;
  if (baseWatts[pct.base]) return pieceTarget(p, baseWatts[pct.base], settings);
  // A typed "X% of Y" is only ever a % of that test: no stand-in, so a rower without it shows "No target yet" (David, 2026-11-30).
  if (p.base && ((p.lowPct !== null && p.lowPct !== undefined) || (p.highPct !== null && p.highPct !== undefined))) return null;
  // 2k Threshold and 20' Threshold are tied to their own test: no stand-in from the other one (David, 2026-11-30).
  if (ZONE_BASE[normalizeZone_(p.zone, p.base === "20'")]) return null;
  var other = pct.base === '2k' ? "20'" : '2k';
  if (!baseWatts[other]) return null;
  return pieceTarget(Object.assign({}, p, { base: other }), baseWatts[other], settings);
}

/** "2:05.3 to 2:00.1 /500m (150-170 W)" or "1:48.2 /500m (220 W)". */
function formatTarget(t) {
  if (!t) return '';
  if (!t.range) return formatTime(t.fastSplit) + ' /500m (' + t.highW + ' W)';
  return formatTime(t.slowSplit) + ' to ' + formatTime(t.fastSplit) + ' /500m (' + t.lowW + '-' + t.highW + ' W)';
}

/** Date check that also works across contexts (Node tests). */
function isDate_(d) {
  return Object.prototype.toString.call(d) === '[object Date]' && !isNaN(d);
}

function dayKey_(d) {
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}

/** Alum is an explicit squad: only the All Time boards show alumni. */
function isAlumSquad_(squad) {
  return /^alum$/i.test(String(squad || '').trim());
}

function squadMatches_(planSquad, athleteSquad) {
  if (isAlumSquad_(athleteSquad)) return false;   // Alum: no weekly plan (David, 2026-10-27)
  var s = String(planSquad || 'All').trim();
  return s === '' || s === 'All' || s === String(athleteSquad).trim();
}

/**
 * Novices do the Varsity workout when no Novice workout is scheduled for that day and session
 * (David, 2026-11-03: workouts rarely differ, so no Novice row means everyone does the Varsity one).
 * hasNoviceRow: true when the day and session has a row tagged Novice.
 */
function noviceDoesVarsity_(planSquad, athleteSquad, hasNoviceRow) {
  return !hasNoviceRow && String(planSquad || '').trim() === 'Varsity' && String(athleteSquad || '').trim() === 'Novice';
}

/**
 * Pure (David, 2026-11-30): the squads ('Varsity', 'Novice') with no published
 * Practice workout on a day. A day with no workout assigned is never an
 * absence (Thanksgiving had Practices rows but no plan). A row for All / blank
 * covers everyone; a Novice also does the Varsity workout when no Novice one
 * is scheduled (same rule as the Week page). Unpublished rows are hidden from
 * athletes, so they do not count as assigned. schedule = Schedule tab rows,
 * day(date) -> 'YYYY-MM-DD'.
 */
function noWorkoutSquads_(date, schedule, day) {
  var all = false, varsity = false, novice = false;
  schedule.forEach(function (r) {
    if (!(r.Date instanceof Date) || day(r.Date) !== date || !isActive_(r.Published)) return;
    if (String(r['Workout ID'] || '').trim() === '' || /^oyo$/i.test(String(r.Session || '').trim())) return;
    var sq = String(r.Squad || '').trim().toLowerCase();
    if (sq === 'varsity') varsity = true;
    else if (sq === 'novice') novice = true;
    else all = true;
  });
  var out = [];
  if (!(all || varsity)) out.push('Varsity');
  if (!(all || novice || varsity)) out.push('Novice');
  return out;
}

/** Pure: true when this practice (with a noWorkout list) has no workout for the athlete's squad. */
function practiceNoWorkoutFor_(practice, athleteSquad) {
  var list = practice.noWorkout || [];
  var sq = String(athleteSquad || '').trim().toLowerCase();
  return list.some(function (x) { return String(x).toLowerCase() === sq; });
}

/**
 * The week ahead: every scheduled session from weekStart for 7 days, with each
 * active rower's targets, plus coach flags for athletes missing a benchmark.
 * opts: { schedule, workouts, roster, benchmarks, settings, weekStart, publishedOnly }
 * roster rows should already be active rowers.
 */
function buildWeekPlan(opts) {
  var s = opts.settings;
  var start = new Date(opts.weekStart.getFullYear(), opts.weekStart.getMonth(), opts.weekStart.getDate());
  var end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  var rows = opts.schedule.filter(function (r) {
    return isDate_(r.Date) && r.Date >= start && r.Date < end && String(r['Workout ID']).trim() !== '' &&
      (!opts.publishedOnly || isActive_(r.Published));
  });
  var nameById = {};
  (opts.workouts || []).forEach(function (w) { var id = String(w['Workout ID']).trim(); if (id && !(id in nameById)) nameById[id] = String(w.Name || ''); });
  rows = scheduleSorted_(rows, function (id) { return nameById[String(id).trim()] || ''; });   // by day, then the coach's Order

  var flags = {};
  var noviceRows = {};
  rows.forEach(function (r) { if (String(r.Squad || '').trim() === 'Novice') noviceRows[dayKey_(r.Date) + '|' + (r.Session || 'Practice')] = true; });
  var sessions = rows.map(function (r) {
    var hasNovice = !!noviceRows[dayKey_(r.Date) + '|' + (r.Session || 'Practice')];
    var pieces = workoutPieces(opts.workouts, r['Workout ID']);
    if (!pieces.length) {
      flags['missing ' + r['Workout ID']] = { athleteId: '', athlete: '', base: '',
        message: 'Workout ' + r['Workout ID'] + ' on ' + dayKey_(r.Date) + ' is not on the Workouts tab' };
    }
    var athletes = opts.roster.filter(function (a) { return squadMatches_(r.Squad, a.Squad) || noviceDoesVarsity_(r.Squad, a.Squad, hasNovice); }).map(function (a) {
      var bests = {};
      Object.keys(PLAN_BASES).forEach(function (b) { bests[b] = seasonBestWatts(opts.benchmarks, a['Athlete ID'], b, r.Date, s.school_year_start); });
      var bases = {};
      Object.keys(bests).forEach(function (b) { if (bests[b]) bases[b] = bests[b].watts; });
      var targets = pieces.map(function (p) {
        if (p.paceS) return { label: pieceLabel(p), text: pieceGoalText_(p) };   // custom goal pace: the same for everyone
        var pct = pieceTargetPct(p, s);
        if (!pct) return { label: pieceLabel(p), text: '' };
        var t = pieceTargetFromBases(p, bases, s);
        if (!t) {
          flags[a['Athlete ID'] + 'none'] = { athleteId: a['Athlete ID'], athlete: a.Name, base: "2k or 20'",
            message: 'No 2k or 20\' test this season or last; no target shown' };
          return { label: pieceLabel(p), text: '' };
        }
        return { label: pieceLabel(p), text: formatTarget(t), target: t, from: bests[t.base] };
      });
      return { athleteId: a['Athlete ID'], athlete: a.Name, squad: a.Squad, targets: targets };
    });
    return {
      date: r.Date, day: dayKey_(r.Date), squad: r.Squad || 'All', session: r.Session || 'Practice',
      workoutId: String(r['Workout ID']).trim(), name: pieces.length ? pieces[0].name : '',
      notes: r.Notes || '', published: isActive_(r.Published),
      pieces: pieces.map(function (p) { return { label: pieceLabel(p), notes: p.notes, reps: p.reps, workS: p.workS > 0 ? p.workS * p.reps : null, pct: pieceTargetPctText_(p, s) }; }),
      athletes: athletes
    };
  });
  return { weekStart: start, sessions: sessions, flags: Object.keys(flags).map(function (k) { return flags[k]; }) };
}

/**
 * Every Schedule row an entry could be checked against, in the day's order (the coach's Order, else warm up,
 * the work, cool down). Make-ups use the missed date's practice. A day can hold several workouts (David,
 * 2026-11-17). A novice also gets the Varsity workouts when no Novice workout is scheduled that day and
 * session. `workouts` is optional (used only to order rows with no Order by name).
 */
function planCandidates(entry, athleteSquad, schedule, workouts) {
  var type = entry['Session type'];
  var date = type === 'Make-up' ? entry['Make-up for date'] : entry.Date;
  var session = type === 'OYO' ? 'OYO' : 'Practice';
  if (!isDate_(date)) return [];
  var key = dayKey_(date);
  var hasNovice = false, own = [], varsity = [];
  for (var i = 0; i < schedule.length; i++) {
    var r = schedule[i];
    if (!isDate_(r.Date) || dayKey_(r.Date) !== key) continue;
    if ((r.Session || 'Practice') !== session) continue;
    if (String(r['Workout ID']).trim() === '') continue;
    if (String(r.Squad || '').trim() === 'Novice') hasNovice = true;
    if (squadMatches_(r.Squad, athleteSquad)) own.push(r);
    else if (noviceDoesVarsity_(r.Squad, athleteSquad, false)) varsity.push(r);
  }
  // No Novice workout that day: a novice is held to the Varsity ones.
  var rows = own.concat(hasNovice ? [] : varsity);
  if (rows.length < 2) return rows;
  var names = {};
  (workouts || []).forEach(function (w) { var id = String(w['Workout ID']).trim(); if (id && !(id in names)) names[id] = String(w.Name || ''); });
  var keys = scheduleOrderKeys_(rows, function (id) { return names[String(id).trim()] || ''; });
  return rows.map(function (r, i) { return i; }).sort(function (a, b) {
    return (own.indexOf(rows[a]) < 0) - (own.indexOf(rows[b]) < 0) || (keys[a] - keys[b]) || (a - b);
  }).map(function (i) { return rows[i]; });
}

/** The first Schedule row for the entry's day (see planCandidates), or null. */
function plannedFor(entry, athleteSquad, schedule, workouts) {
  return planCandidates(entry, athleteSquad, schedule, workouts)[0] || null;
}

/**
 * How far logged intervals are from a planned workout: 0 is an exact match. Each planned interval adds its
 * relative difference in time (or meters for a distance piece), capped at 1; a missing or extra interval
 * adds 1; a run against an erg plan (or the other way) adds 1. Lower is closer. Pure.
 */
function planFitScore_(intervals, pieces, activity) {
  var planned = [];
  pieces.forEach(function (p) { for (var i = 0; i < p.reps; i++) planned.push(p); });
  var done = intervals.slice().sort(function (a, b) { return Number(a['Interval #']) - Number(b['Interval #']); });
  var score = Math.abs(done.length - planned.length);
  for (var i = 0; i < Math.min(done.length, planned.length); i++) {
    var p = planned[i];
    var got = p.workType === 'Time' ? Number(done[i]['Work s']) : Number(done[i]['Work m']);
    var want = p.workType === 'Time' ? p.workS : p.workM;
    score += want > 0 ? Math.min(1, Math.abs((got || 0) - want) / want) : 1;
  }
  // A session saved as one total row (a photo saved from its total row, a totals-only Logbook result) can't line
  // up piece by piece with a several-piece plan, so it is also compared on total work. The closer of the two
  // counts, plus 0.5 so a workout that lines up piece by piece still wins (David, 2026-11-21: a 3:00 total of a
  // 6 x 0:30 sprint was matched to the 15:00 warm-up).
  if (done.length === 1 && planned.length > 1) {
    var byTotal = Math.min(1, Math.abs(planWorkFraction_(done, planned) - 1)) + 0.5;
    if (byTotal < score) score = byTotal;
  }
  var isRun = String(activity || '') === 'Run';
  var planRun = pieces.length > 0 && pieces.every(function (p) { return p.activity === 'Run'; });
  if (isRun !== planRun) score += 1;
  return score;
}

/**
 * The planned workout a logged session was most likely meant for (David, 2026-11-17: a practice can have a
 * 20:00 and a 40:00 erg; the 40:00 must be checked against the 40:00). The first one it matches exactly,
 * else the closest (planFitScore_). Ties go to a workout not in `taken` (Workout IDs the athlete's earlier
 * entries that day already took; see plannedBestAll), then to the earlier one in the day. `intervals` are the
 * entry's own Intervals rows (BikeErg meters are halved here). Returns { row, pieces, exact, score, fraction,
 * poor } or null with no plan that day: `exact` it matches the plan, `score` planFitScore_ (0 when exact),
 * `fraction` the share of the planned work done, `poor` (David, 2026-11-21) the day has several workouts, none
 * matches exactly, and the closest got under half or over double its planned work, so it is a guess.
 */
function plannedBest(entry, athleteSquad, schedule, workouts, intervals, taken) {
  var rows = planCandidates(entry, athleteSquad, schedule, workouts);
  if (!rows.length) return null;
  var ivs = rowEquivalentIntervals(intervals || [], entry.Activity);
  var isTaken = function (r) { return !!(taken && taken[String(r['Workout ID']).trim()]); };
  var result = function (c, poorOk) {
    var planned = [];
    c.pieces.forEach(function (p) { for (var k = 0; k < p.reps; k++) planned.push(p); });
    var frac = planWorkFraction_(ivs, planned);
    return { row: c.row, pieces: c.pieces, exact: !!c.exact, score: c.exact ? 0 : c.score, fraction: frac,
      poor: !!poorOk && !c.exact && (frac < 0.5 || frac > 2) };
  };
  var exact = null, best = null, tied = [];
  for (var i = 0; i < rows.length; i++) {
    var pieces;
    try { pieces = workoutPieces(workouts || [], rows[i]['Workout ID']); } catch (err) { continue; }
    if (!pieces.length) continue;
    var c = { row: rows[i], pieces: pieces };
    // A run and an erg are never the same workout, even when the minutes match (Leni, 2026-12-02: a 15:00 BikeErg took the 15:00 Run slot).
    // RowErg and BikeErg still swap freely (rotation rule), so only the run / not-run split counts.
    var runKind = String(entry.Activity || '') === 'Run' === pieces.every(function (p) { return p.activity === 'Run'; });
    if (runKind && checkAgainstPlan(ivs, pieces, {}, {}, entry.Activity).matches) {
      c.exact = true;
      if (!isTaken(rows[i])) return result(c, rows.length > 1);
      if (!exact) exact = c;
      continue;
    }
    c.score = planFitScore_(ivs, pieces, entry.Activity);
    if (!best || c.score < best.score - PLAN_TIE) { best = c; tied = [c]; }
    else if (Math.abs(c.score - best.score) <= PLAN_TIE) tied.push(c);
  }
  if (exact) return result(exact, rows.length > 1);
  if (best) return result(tied.filter(function (x) { return !isTaken(x.row); })[0] || best, rows.length > 1);
  return { row: rows[0], pieces: [], exact: false, score: null, fraction: null, poor: false };
}

/** Fit scores this close count as a tie (plannedBest). */
var PLAN_TIE = 1e-6;

/**
 * plannedBest for many entries at once, so two workouts that fit equally well (a 15:00 warm-up and a 15:00
 * cool-down) go in the order they were done (David, 2026-11-21): each athlete's entries for a planned day are
 * taken in the order they were submitted, and an earlier one keeps its workout from the later ones on a tie.
 * Photos carry the time they were sent, so a cool-down photo sent first still takes the warm-up. Out,
 * rejected and pending entries are left out. Returns { entryId: best }.
 */
function plannedBestAll(entries, squadOf, schedule, workouts, ivByEntry) {
  var groups = {}, order = [];
  entries.forEach(function (e, i) {
    if (!isDate_(e.Date) || String(e.Status) === 'Out' || /reject|^pending/i.test(String(e['Review status'] || ''))) return;
    var type = e['Session type'];
    var day = type === 'Make-up' ? e['Make-up for date'] : e.Date;
    if (!isDate_(day)) return;
    var key = e['Athlete ID'] + '|' + dayKey_(day) + '|' + (type === 'OYO' ? 'OYO' : 'Practice');
    if (!groups[key]) { groups[key] = []; order.push(key); }
    groups[key].push({ e: e, i: i, t: planSubmittedMs_(e['Submitted at']) });
  });
  var out = {};
  order.forEach(function (key) {
    var taken = {};
    groups[key].sort(function (a, b) { return (a.t - b.t) || (a.i - b.i); }).forEach(function (x) {
      var best = plannedBest(x.e, squadOf[x.e['Athlete ID']], schedule, workouts, ivByEntry[x.e['Entry ID']] || [], taken);
      out[x.e['Entry ID']] = best;
      if (best && best.row) taken[String(best.row['Workout ID']).trim()] = true;
    });
  });
  return out;
}

/** "2026-11-20 16:01" or a Date -> milliseconds for ordering; 0 when unreadable. */
function planSubmittedMs_(v) {
  if (v instanceof Date) return v.getTime();
  var m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime() : 0;
}

/** A warm-up or cool-down scheduled as its own workout. It is logged in the session's warmup and cooldown, so it is never "skipped". */
function isWarmCoolWorkout_(name) {
  return /warm|cool/i.test(String(name || ''));
}

/**
 * BikeErg intervals as RowErg-equivalent meters. Same monitor, double the
 * distance: 2:00/1000m on the bike = 2:00/500m on the rower = 202.5 W
 * (David, 2026-10-23). Other activities come back unchanged.
 */
function rowEquivalentIntervals(intervals, activity) {
  if (!/bikeerg/i.test(String(activity || ''))) return intervals;
  return intervals.map(function (iv) {
    var out = Object.assign({}, iv);
    ['Work m', 'Rest m'].forEach(function (k) { if (Number(iv[k]) > 0) out[k] = Number(iv[k]) / 2; });
    return out;
  });
}

/**
 * Checks a logged session against its planned pieces.
 * baseWatts: { '2k': w, "20'": w } season bests (missing = no target check).
 * Returns { matches, reason, hit, logged, planned, intervals: [{ n, watts, status }] } where
 * status is 'in' | 'below' | 'above' | '' (no target). hit is null when no
 * piece had a target; 'above' (faster than the range) counts as a hit. Computed at display, never stored.
 */
function checkAgainstPlan(intervals, pieces, baseWatts, settings, activity) {
  // An open workout has no shape to match: whatever was logged fits. The day's total is judged in PlanFlags.gs.
  if (planIsOpen_(pieces)) return { matches: true, reason: '', hit: null, logged: intervals.length, planned: intervals.length, intervals: [], short: false, notDone: false, open: true };
  // A planned run is matched loosely: reasonably close or longer counts, and its goal pace (if any) is checked (David, 2026-11-17).
  if (String(activity || '') === 'Run' && pieces.length && pieces.every(function (p) { return p.activity === 'Run'; })) {
    var loose = checkRunAgainstPlan_(intervals, pieces, settings);
    if (loose) return loose;
  }
  var planned = [];
  pieces.forEach(function (p) { for (var i = 0; i < p.reps; i++) planned.push(p); });
  var done = intervals.slice().sort(function (a, b) { return Number(a['Interval #']) - Number(b['Interval #']); });
  var out = { matches: true, reason: '', hit: null, logged: done.length, planned: planned.length, intervals: [], short: false };
  if (done.length !== planned.length) {
    out.matches = false;
    out.reason = done.length + ' intervals logged, plan has ' + planned.length;
  }
  var cut = planShortReason_(done, planned);
  if (cut) { out.matches = false; out.short = true; out.reason = cut; }
  // Under half of the planned work is Not done (David, 2026-11-18): Missed with an open make-up, minutes still count.
  out.notDone = planWorkFraction_(done, planned) < PLAN_NOT_DONE_BELOW;
  var tol = Number(settings['target.single_tolerance_pct'] || 2) / 100;
  var anyTarget = false;
  var allIn = true;
  done.forEach(function (iv, i) {
    var p = planned[i];
    var ws = Number(iv['Work s']);
    var wm = Number(iv['Work m']);
    var watts = ws > 0 && wm > 0 ? Math.round(wattsFromSplit(ws * 500 / wm)) : null;
    var row = { n: i + 1, watts: watts, status: '' };
    if (p) {
      var same = p.workType === 'Time' ? Math.abs(ws - p.workS) <= 1 : Math.abs(wm - p.workM) <= Math.max(1, p.workM * 0.005);
      if (!same && out.matches) {
        out.matches = false;
        out.reason = 'Interval ' + (i + 1) + ' is not ' + pieceLabel(Object.assign({}, p, { reps: 1 }));
      }
      var goalW = p.paceS && p.activity === 'Erg (RowErg)' ? wattsFromSplit(p.paceS) : null;
      var t = pieceTargetFromBases(p, baseWatts, settings);
      if (goalW && watts) {
        // A custom goal pace is met at that pace or faster, or within the tolerance of it.
        anyTarget = true;
        row.status = watts >= goalW * (1 - tol) ? 'in' : 'below';
        if (row.status !== 'in') allIn = false;
      } else if (t && watts) {
        anyTarget = true;
        var lo = t.range ? t.lowW : t.lowW * (1 - tol);
        var hi = t.range ? t.highW : t.highW * (1 + tol);
        row.status = watts < lo ? 'below' : watts > hi ? 'above' : 'in';
        if (row.status === 'below') allIn = false;   // over the range beats the target: still a hit (David, 2026-12-10)
      }
    }
    out.intervals.push(row);
  });
  out.hit = anyTarget ? allIn : null;
  return out;
}

/** Under this share of the planned work, a workout counts as Not done (David, 2026-11-18). */
var PLAN_NOT_DONE_BELOW = 0.5;

/**
 * The share of the planned work that was done: all logged work over all planned work, in the planned unit
 * (seconds for a timed plan, meters for a distance plan; the first planned piece decides). A plan that mixes
 * time and distance averages each piece's own share, each capped at 1. 1 when nothing is planned. Pure.
 */
function planWorkFraction_(done, planned) {
  if (!planned.length) return 1;
  var val = function (iv, p) { return Number(p.workType === 'Time' ? iv['Work s'] : iv['Work m']) || 0; };
  var want = function (p) { return p.workType === 'Time' ? p.workS : p.workM; };
  var sameType = planned.every(function (p) { return p.workType === planned[0].workType; });
  if (sameType) {
    var total = 0, got = 0;
    planned.forEach(function (p) { total += want(p) || 0; });
    done.forEach(function (iv) { got += val(iv, planned[0]); });
    return total > 0 ? got / total : 1;
  }
  var sum = 0;
  planned.forEach(function (p, i) { sum += done[i] && want(p) > 0 ? Math.min(1, val(done[i], p) / want(p)) : 0; });
  return sum / planned.length;
}

/** "11:32" for a time, "1450 m" for meters: a short form for reasons. */
function planShortAmount_(p, iv) {
  if (p.workType === 'Time') return formatTime(Number(iv['Work s'])).replace(/\.0$/, '') + ' of ' + formatTime(p.workS).replace(/\.0$/, '');
  return (Number(iv['Work m']) || 0) + ' of ' + p.workM + ' m';
}

/**
 * The reason for a workout that stopped early, or '' (David, 2026-11-17): every logged piece matches the plan
 * except that the last one may be shorter, and there are no more pieces than planned. "3 of 4 pieces done",
 * "Piece 4 stopped at 11:32 of 15:00", or both. Pure.
 */
function planShortReason_(done, planned) {
  if (!done.length || done.length > planned.length) return '';
  var sameAt = function (i) {
    var p = planned[i], ws = Number(done[i]['Work s']), wm = Number(done[i]['Work m']);
    return p.workType === 'Time' ? Math.abs(ws - p.workS) <= 1 : Math.abs(wm - p.workM) <= Math.max(1, p.workM * 0.005);
  };
  for (var i = 0; i < done.length - 1; i++) if (!sameAt(i)) return '';
  var n = done.length - 1, p = planned[n];
  var lastShort = !sameAt(n) && (p.workType === 'Time' ? Number(done[n]['Work s']) < p.workS : Number(done[n]['Work m']) < p.workM);
  if (!lastShort && sameAt(n) && done.length === planned.length) return '';
  if (!lastShort && !sameAt(n)) return '';
  var parts = [];
  if (lastShort) parts.push('Piece ' + done.length + ' stopped at ' + planShortAmount_(p, done[n]));
  var finished = lastShort ? done.length - 1 : done.length;
  if (done.length < planned.length) parts.push(finished + ' of ' + planned.length + ' pieces done');
  return parts.join(', ');
}

/**
 * A logged run against a planned run. It matches when the logged total is at least 90% of the planned total
 * (time for a plan by time, meters for one by distance); longer always counts. A goal pace is met at that pace
 * or faster, or within the single-target tolerance. Null when the plan mixes time and distance (the usual check runs).
 */
function checkRunAgainstPlan_(intervals, pieces, settings) {
  var byTime = pieces.every(function (p) { return p.workType === 'Time'; });
  var byDist = pieces.every(function (p) { return p.workType === 'Distance'; });
  if (!byTime && !byDist) return null;
  var tol = Number(settings['target.single_tolerance_pct'] || 2) / 100;
  var planned = [];
  pieces.forEach(function (p) { for (var i = 0; i < p.reps; i++) planned.push(p); });
  var done = intervals.slice().sort(function (a, b) { return Number(a['Interval #']) - Number(b['Interval #']); });
  var planS = 0, planM = 0, ws = 0, wm = 0;
  planned.forEach(function (p) { planS += p.workS || 0; planM += p.workM || 0; });
  done.forEach(function (iv) { ws += Number(iv['Work s']) || 0; wm += Number(iv['Work m']) || 0; });
  var out = { matches: true, reason: '', hit: null, logged: done.length, planned: planned.length, intervals: [] };
  var plan = byTime ? planS : planM, got = byTime ? ws : wm;
  if (got > 0 && plan > 0 && got < plan * 0.9) {
    out.matches = false;
    out.reason = 'Run is ' + Math.round(got / plan * 100) + '% of the plan';
  }
  out.notDone = got > 0 && plan > 0 && got < plan * PLAN_NOT_DONE_BELOW;
  var anyGoal = false, allIn = true;
  done.forEach(function (iv, i) {
    var p = planned[Math.min(i, planned.length - 1)], row = { n: i + 1, watts: null, status: '' };
    var s = Number(iv['Work s']), m = Number(iv['Work m']);
    if (p && p.paceS && s > 0 && m > 0) {
      anyGoal = true;
      var pace = s / (m / (p.unit === 'km' ? 1000 : METERS_PER_MILE));   // seconds per mile or km
      row.status = pace <= p.paceS * (1 + tol) ? 'in' : 'below';
      if (row.status !== 'in') allIn = false;
    }
    out.intervals.push(row);
  });
  out.hit = anyGoal ? allIn : null;
  return out;
}

/**
 * The plan-check flag for a session marked Full that is not exactly what was planned, '' when fine.
 * Since 2026-11-17 (David) such a session is marked Modified automatically and the coaches are told,
 * with buttons to confirm Modified or set it back to Full (PlanFlags.gs).
 */
function planFlag(entry, check) {
  if (check.matches || String(entry.Status) !== 'Full') return '';
  if (check.short) return check.reason;
  if (check.logged < check.planned && /intervals logged/.test(check.reason)) return check.logged + ' of ' + check.planned + ' pieces logged';
  return 'Not the planned workout (' + check.reason + ')';
}

/**
 * Schedule rows for the week starting toStart, copied from the week before
 * with dates moved forward 7 days. Copies are drafts (Published = false) so
 * coaches edit them before athletes see anything.
 */
function copyWeekRows(schedule, toStart) {
  var from = new Date(toStart.getFullYear(), toStart.getMonth(), toStart.getDate() - 7);
  var to = new Date(toStart.getFullYear(), toStart.getMonth(), toStart.getDate());
  return schedule.filter(function (r) {
    return isDate_(r.Date) && r.Date >= from && r.Date < to;
  }).sort(function (a, b) { return a.Date - b.Date; }).map(function (r) {
    return {
      'Date': new Date(r.Date.getFullYear(), r.Date.getMonth(), r.Date.getDate() + 7),
      'Squad': r.Squad,
      'Session': r.Session,
      'Workout ID': r['Workout ID'],
      'Published': false,
      'Notes': r.Notes
    };
  });
}
