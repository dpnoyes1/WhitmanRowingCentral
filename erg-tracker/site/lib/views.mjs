// Shapes the feed into what each page shows. Everything returned here goes to
// a browser behind the sign-in, so it must never carry weight or
// birthdays (the feed has neither) and GMS % only on an athlete's own page.

import {
  addDays, weekStart, schoolYearStart, rawMinutes, weightedMinutes, bucket, practiceRecord,
  practiceStreak, openMakeups, pacingFor, teamRank, gmsSummary, weekMinutes, oyoStatus, oyoWeekStreak, zoneMinutes, normZone, daysBetween, personalBests,
  resultValue, better, boardGroup, schoolYearLabel, TESTS, loadTrend, steadySplits, splitTrend, projected2k, monthConsistency, LOAD_JUMP_PCT, oyoGoals, isBreakWeek, meterTotal,
  balanceGap, balanceRatio, balanceMiddle, balanceLean, balanceTags, balanceTrend, balanceSentence, balanceTeamChange, balanceQuantile, BALANCE_MIN_TEAM, ruleSplits, wattsFromSplit, BALANCE_WINDOW_DAYS, BALANCE_HALF_LIFE_DAYS, BALANCE_WEAK_WEIGHT, BALANCE_TESTS
} from './stats.mjs';

const WEEKS_SHOWN = 8;
const ZONE_WEEKS = 4;
const round = (x, p = 0) => (x === null || x === undefined ? null : Math.round(x * 10 ** p) / 10 ** p);

/** Alum is an explicit squad; alumni show only on the All Time boards (David, 2026-10-27). */
export const isAlum = (a) => /^alum$/i.test(a.squad || '');

export function activeRowers(feed) {
  return feed.athletes.filter((a) => a.active && a.role === 'Rower' && !isAlum(a));
}

function pct(done, of) {
  return of ? round((100 * done) / of) : null;
}

function athleteSummary(a) {
  return { id: a.id, name: a.name, squad: a.squad, grade: a.grade };
}

/** Team dashboard, for All / Varsity / Novice. Averages and totals, no individual misses. */
export function teamView(feed, today) {
  const monday = weekStart(today);
  const yearStart = schoolYearStart(today, feed.settings.schoolYearStart);
  const rowers = activeRowers(feed);
  const starsOf = (id) => seasonStars(feed, id, yearStart, today).stars;
  const weeks = Array.from({ length: WEEKS_SHOWN }, (_, i) => addDays(monday, -7 * (WEEKS_SHOWN - 1 - i)));
  const byWeek = Object.fromEntries(weeks.map((w) => [w, weekMinutes(feed.entries, feed.settings, w)]));
  const zoneFrom = addDays(monday, -7 * (ZONE_WEEKS - 1));

  const group = (members) => {
    const ids = new Set(members.map((a) => a.id));
    let weekDone = 0, weekExpected = 0, seasonDone = 0, seasonExpected = 0;
    members.forEach((a) => {
      practiceRecord(a, feed, today).forEach((r) => {
        if (r.date >= yearStart) { seasonExpected++; if (r.done) seasonDone++; }
        if (r.date >= monday) { weekExpected++; if (r.done) weekDone++; }
      });
    });
    const thisWeek = byWeek[monday];
    let practiceMin = 0, oyoMin = 0, met = 0, elite = 0, anyOyo = 0;
    members.forEach((a) => {
      const w = thisWeek[a.id] || { practice: 0, oyo: 0 };
      practiceMin += w.practice;
      oyoMin += w.oyo;
      if (w.oyo > 0) anyOyo++;
      const s = oyoStatus(w.oyo, oyoGoals(a, monday, feed.settings));
      if (s !== 'short') met++;
      if (s === 'elite') elite++;
    });
    const n = members.length || 1;
    return {
      rowers: members.length,
      week: {
        completionPct: pct(weekDone, weekExpected), practicesDone: weekDone, practicesExpected: weekExpected,
        trainingMin: round(practiceMin + oyoMin), oyoMin: round(oyoMin), avgPerRower: round((practiceMin + oyoMin) / n),
        oyoLogged: anyOyo, oyoMetRequired: met, oyoElite: elite
      },
      season: { completionPct: pct(seasonDone, seasonExpected) },
      weekly: weeks.map((w) => {
        let p = 0, o = 0;
        Object.entries(byWeek[w]).forEach(([id, t]) => { if (ids.has(id)) { p += t.practice; o += t.oyo; } });
        return { weekStart: w, practiceAvg: round(p / n, 1), oyoAvg: round(o / n, 1) };
      }),
      zones: roundZones(zoneMinutes(feed.entries.filter((e) => ids.has(e.athleteId)), zoneFrom, today))
    };
  };

  const recent = feed.entries
    .filter((e) => e.status !== 'Out' && e.date <= today && rowers.some((a) => a.id === e.athleteId))
    .sort((a, b) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1))
    .slice(0, 12)
    .map((e) => ({ ...sessionRow(e, feed.settings), athleteId: e.athleteId }));

  return {
    today, weekStart: monday, zonesFrom: zoneFrom,
    athletes: rowers.map((a) => ({ ...athleteSummary(a), stars: starsOf(a.id) })).sort((a, b) => a.name.localeCompare(b.name)),
    groups: {
      all: group(rowers),
      varsity: group(rowers.filter((a) => /^varsity$/i.test(a.squad))),
      novice: group(rowers.filter((a) => /^novice$/i.test(a.squad)))
    },
    recent
  };
}

function roundZones(z) {
  return Object.fromEntries(Object.entries(z).map(([k, v]) => [k, round(v)]));
}

function sessionRow(e, settings) {
  return {
    id: e.id, date: e.date, type: e.type, status: e.status, activity: e.activity, mainSet: e.mainSet, zone: normZone(e.zone, e.mainSet),
    makeupFor: e.makeupFor || '', minutes: round(rawMinutes(e)), weighted: round(weightedMinutes(e, settings)),
    meters: meterTotal(e) ? round(meterTotal(e)) : null, rpe: e.rpe, test: !!e.benchmarkId,
    // Drag factor shows only on workouts imported from Logbook (David, 2026-11-12).
    drag: e.source === 'Logbook' && e.dragFactor ? e.dragFactor : null,
    // An erg screen can be drawn when interval rows were saved (David, 2026-12-03).
    screen: /rowerg/i.test(e.activity || 'RowErg') && e.intervals > 0
  };
}

/** One athlete's page. Returns null for an unknown ID. */
export function athleteView(feed, id, today) {
  const a = feed.athletes.find((x) => x.id === id);
  if (!a) return null;
  const monday = weekStart(today);
  const yearStart = schoolYearStart(today, feed.settings.schoolYearStart);
  const mine = feed.entries.filter((e) => e.athleteId === id);
  const record = practiceRecord(a, feed, today);
  const season = record.filter((r) => r.date >= yearStart);
  const week = record.filter((r) => r.date >= monday);
  const thisWeek = weekMinutes(mine, feed.settings, monday)[id] || { practice: 0, oyo: 0, total: 0 };
  const goals = oyoGoals(a, monday, feed.settings);

  let seasonMin = 0, seasonMeters = 0;
  mine.forEach((e) => {
    if (e.date < yearStart || e.date > today) return;
    seasonMin += weightedMinutes(e, feed.settings);
    seasonMeters += meterTotal(e);
  });

  const weeks = Array.from({ length: WEEKS_SHOWN }, (_, i) => addDays(monday, -7 * (WEEKS_SHOWN - 1 - i)));
  const pbs = personalBests(id, feed.benchmarks, yearStart);
  const tests = feed.benchmarks.filter((b) => b.athleteId === id)
    .sort((x, y) => (x.date < y.date ? 1 : -1))
    .map((b) => ({ ...testRow(b), id: b.id }));
  const activeIds = activeRowers(feed).map((r) => r.id);
  // Pacing look-back for her 2k and 20' tests, newest first (api.mjs sends it to her and coaches only).
  const pacing = feed.benchmarks.filter((b) => b.athleteId === id && b.date <= today)
    .sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : x.id < y.id ? 1 : -1))
    .map(pacingFor).filter(Boolean);
  const gms = athleteGms(feed, id, today);

  return {
    today, weekStart: monday, yearStart,
    athlete: { ...athleteSummary(a), active: a.active, oyoRequired: goals.oyoRequired, oyoElite: goals.oyoElite, breakWeek: goals.breakWeek },
    week: {
      practicesDone: week.filter((r) => r.done).length, practicesExpected: week.length,
      practiceMin: round(thisWeek.practice), oyoMin: round(thisWeek.oyo), oyoStatus: oyoStatus(thisWeek.oyo, goals)
    },
    season: {
      practicesDone: season.filter((r) => r.done).length, practicesExpected: season.length,
      completionPct: pct(season.filter((r) => r.done).length, season.length),
      trainingMin: round(seasonMin), meters: round(seasonMeters),
      makeupsDone: season.filter((r) => r.how === 'Make-up').length,
      // Practices done as Modified (partial: cut short, different or a workout skipped; David, 2026-11-17).
      partials: season.filter((r) => r.how === 'Modified').length
    },
    streaks: { practices: practiceStreak(record), oyoWeeks: oyoWeekStreak(a, feed, today) },
    // A coxswain has no make-ups (David, 2026-11-19): they are not counted in attendance.
    openMakeups: a.role === 'Coxswain' ? [] : openMakeups(record, today, feed.settings.makeupWindowDays).map((m) => ({ ...m, sessions: dayPlan(feed, m.date, a) })),
    recentPractices: record.slice(-10).reverse(),
    weekly: weeks.map((w) => {
      const t = weekMinutes(mine, feed.settings, w)[id] || { practice: 0, oyo: 0 };
      return { weekStart: w, practice: round(t.practice, 1), oyo: round(t.oyo, 1) };
    }),
    zones: roundZones(zoneMinutes(mine, addDays(monday, -7 * (ZONE_WEEKS - 1)), today)),
    bests: TESTS.filter((t) => pbs[t]).map((t) => ({
      test: t, count: pbs[t].count,
      season: pbs[t].season && { ...bestRow(pbs[t].season, feed.settings.schoolYearStart), id: pbs[t].season.id }, allTime: { ...bestRow(pbs[t].allTime, feed.settings.schoolYearStart), id: pbs[t].allTime.id },
      rank: teamRank(t, id, feed.benchmarks, activeIds)
    })),
    tests,
    gms,
    gmsSummary: gmsSummary(gms),
    // What the stars mean: GMS % for each star and its boat label, from the live Settings (David, 2026-11-16).
    starKey: feed.settings.starPcts ? [5, 4, 3, 2].map((n) => ({ stars: n, pct: feed.settings.starPcts[n], label: (feed.settings.starLabels || {})[n] || '' })) : null,
    pacing,
    madeUp: record.filter((r) => r.how === 'Make-up').slice(-3).reverse().map((r) => ({ date: r.date, makeupDate: r.makeupDate })),
    insights: athleteInsights(feed, a, mine, record, weeks, yearStart, today),   // her own page and coaches only (api.mjs)
    todayPlan: (weekView(feed, today, id, { results: 'own' }).days.find((d) => d.day === today) || { sessions: [] }).sessions,   // her own page and coaches only (api.mjs strips it for anyone else)
    sessions: mine.filter((e) => e.date <= today)
      .sort((x, y) => (x.date === y.date ? (x.id < y.id ? 1 : -1) : x.date < y.date ? 1 : -1))
      .slice(0, 30)
      .map((e) => sessionRow(e, feed.settings)),
    // Every workout she has logged, for "My workouts" (api.mjs sends it to her and coaches only).
    workouts: mine.filter((e) => e.date <= today && e.status !== 'Out')
      .sort((x, y) => (x.date === y.date ? (x.id < y.id ? 1 : -1) : x.date < y.date ? 1 : -1))
      .map((e) => sessionRow(e, feed.settings))
  };
}

/**
 * One logged workout for "My workouts" click-in. Totals always; splits against
 * targets only for the current school year (feed.logged). null for an unknown ID.
 */
export function workoutView(feed, id, today) {
  const e = feed.entries.find((x) => x.id === id);
  if (!e) return null;
  const a = feed.athletes.find((x) => x.id === e.athleteId);
  return {
    today,
    athlete: a ? athleteSummary(a) : null,
    workout: { ...sessionRow(e, feed.settings), photo: !!e.hasPhoto },
    detail: (feed.logged || []).find((x) => x.id === id) || null
  };
}

// ---- load, effort, progress and consistency (David, 2026-10-23) ---------------

function loadRow(w) {
  return { weekStart: w.weekStart, total: round(w.total, 1), rpe: round(w.rpe, 1), sessions: w.sessions,
    trailing: round(w.trailing, 1), trailingWeeks: w.trailingWeeks, changePct: round(w.changePct), flag: w.flag };
}

function trendRow(t) {
  return t && { changeS: round(t.changeS, 1), recentS: round(t.recentS, 1), earlierS: round(t.earlierS, 1), weeksEach: t.weeksEach };
}

/**
 * Private insights for her own page and coaches: weekly load with RPE and the
 * jump flag (api.mjs keeps the flag for coaches), steady-state split by week,
 * 2k and 20' this school year with the change from the one before, a projected
 * 2k from a newer 20', and this month's consistency.
 */
function athleteInsights(feed, a, mine, record, weeks, yearStart, today) {
  const steady = steadySplits(mine, weeks);
  const progress = {};
  ['2000m', '20min'].forEach((t) => {
    let prev = null;
    progress[t] = feed.benchmarks
      .filter((b) => b.athleteId === a.id && b.test === t && b.valid && b.date >= yearStart && resultValue(b))
      .sort((x, y) => (x.date < y.date ? -1 : 1))
      .map((b) => {
        const row = { ...testRow(b), change: prev === null ? null : round(resultValue(b) - prev, 1) };
        prev = resultValue(b);
        return row;
      });
  });
  const proj = projected2k(a.id, feed.benchmarks, yearStart);
  return {
    jumpPct: feed.settings.loadJumpPct ?? LOAD_JUMP_PCT,
    load: loadTrend(mine, feed.settings, weeks).map(loadRow),
    steady: steady.map((w) => ({ weekStart: w.weekStart, splitS: round(w.splitS, 1), meters: round(w.meters) })),
    splitTrend: trendRow(splitTrend(steady)),
    progress,
    projected2k: proj && { ...proj, timeS: round(proj.timeS, 1) },
    month: { ...monthConsistency(record, today), streak: practiceStreak(record) }
  };
}

/**
 * Coaches' table, one row per active rower: load this week so far and last
 * week against the trailing average, RPE, steady-split trend, projected 2k and
 * this month's consistency. Rowers missing practices first, load jumps second.
 */
export function insightsView(feed, today) {
  const monday = weekStart(today);
  const last = addDays(monday, -7);
  const yearStart = schoolYearStart(today, feed.settings.schoolYearStart);
  const splitWeeks = Array.from({ length: WEEKS_SHOWN }, (_, i) => addDays(monday, -7 * (WEEKS_SHOWN - 1 - i)));
  const thisWeekMin = weekMinutes(feed.entries, feed.settings, monday);
  const rows = activeRowers(feed).map((a) => {
    const mine = feed.entries.filter((e) => e.athleteId === a.id);
    const [prev, cur] = loadTrend(mine, feed.settings, [last, monday]).map(loadRow);
    const record = practiceRecord(a, feed, today);
    const proj = projected2k(a.id, feed.benchmarks, yearStart);
    const season = record.filter((r) => r.date >= yearStart), recent = record.slice(-ATTENDANCE_RECENT);
    const oyoNow = round((thisWeekMin[a.id] || { oyo: 0 }).oyo), goals = oyoGoals(a, monday, feed.settings);
    return {
      ...athleteSummary(a), lastWeek: prev, thisWeek: cur,
      attendance: { season: pct(season.filter((r) => r.done).length, season.length), recent: pct(recent.filter((r) => r.done).length, recent.length), recentOf: recent.length },
      oyo: { minutes: oyoNow, standard: goals.oyoRequired, pct: goals.oyoRequired ? round((100 * oyoNow) / goals.oyoRequired) : null },
      tests: { has2k: hasTest(feed, a.id, '2000m', yearStart, today), has20: hasTest(feed, a.id, '20min', yearStart, today) },
      splitTrend: trendRow(splitTrend(steadySplits(mine, splitWeeks))),
      projected2k: proj && round(proj.timeS, 1),
      month: { ...monthConsistency(record, today), streak: practiceStreak(record) },
      missed: missedNotMadeUp(record, today, feed.settings.makeupWindowDays ?? 7)
    };
  });
  // Missed practices lead; a load jump only breaks ties (David, 2026-11-03).
  const bad = (r) => Number(r.missed.flag) * 2 + Number(r.thisWeek.flag || r.lastWeek.flag);
  rows.sort((x, y) => (bad(y) - bad(x)) || (y.missed.count - x.missed.count) || x.name.localeCompare(y.name));
  // A test is only "missing" once the team has done it this school year (David, 2026-11-12: no team 2k yet, so nobody is
  // flagged for it): at least half of the active rowers have a valid result.
  return { today, weekStart: monday, lastWeekStart: last, testsRun: teamTestsRun(rows), jumpPct: feed.settings.loadJumpPct ?? LOAD_JUMP_PCT,
    missedFlagAt: MISSED_FLAG_AT, missedWindowDays: MISSED_WINDOW_DAYS, overreachPct: OYO_OVERREACH_PCT, attendanceRecent: ATTENDANCE_RECENT, rowers: rows };
}

/** The Missing Logbook account card starts on this date (David, 2026-11-12). */
export const LOGBOOK_MISSING_FROM = '2026-12-01';

/**
 * Insights card "Missing Logbook account" (David, 2026-11-12): active rowers with no Concept2 Logbook connection, shown
 * from December 1. connectedIds is the set of athlete IDs the site holds a Logbook connection for, or null when it could
 * not be read (then `missing` is null and the page says so rather than listing everyone).
 */
export function logbookMissingView(feed, connectedIds, today) {
  const active = today >= LOGBOOK_MISSING_FROM;
  if (!active) return { from: LOGBOOK_MISSING_FROM, active, missing: [] };
  if (!connectedIds) return { from: LOGBOOK_MISSING_FROM, active, missing: null };
  const have = new Set(connectedIds);
  return { from: LOGBOOK_MISSING_FROM, active, missing: activeRowers(feed).filter((a) => !have.has(a.id)).map((a) => athleteSummary(a)).sort((x, y) => x.name.localeCompare(y.name)) };
}

/** Overreaching on OYO (David, 2026-11-11): 150% or more of the Standard goal. Replaces the old 200% idea. */
export const OYO_OVERREACH_PCT = 150;
/** "Past 2 weeks" on Insights attendance = the last 10 practices (David, 2026-11-11). */
export const ATTENDANCE_RECENT = 10;

/** A test counts as run by the team once at least half the active rowers have a valid result this school year. rows: [{ tests: { has2k, has20 } }]. */
export function teamTestsRun(rows) {
  const did = (k) => rows.length > 0 && rows.filter((r) => r.tests[k]).length * 2 >= rows.length;
  return { has2k: did('has2k'), has20: did('has20') };
}

function hasTest(feed, id, test, yearStart, today) {
  return feed.benchmarks.some((b) => b.athleteId === id && b.test === test && b.date >= yearStart && b.date <= today && b.valid !== false);
}

/**
 * Coaches only: what the Lineups page needs per rower (David, 2026-11-11). Best 2k time, best 20' meters and
 * the combined GMS % (average of her best 2k % and best 20' %; one test: that test). A rower with no GMS % (no test,
 * or no weight on file so the Sheet gave none) has gmsPct null and sits in a boat but is left out of the averages.
 * Times and meters are raw, never weight.
 */
export function lineupsView(feed, today) {
  const yearStart = schoolYearStart(today, feed.settings.schoolYearStart);
  const rowers = activeRowers(feed).map((a) => {
    const mine = feed.benchmarks.filter((b) => b.athleteId === a.id && b.date >= yearStart && b.date <= today && b.valid !== false);
    const k2 = mine.filter((b) => b.test === '2000m' && b.timeS).reduce((m, b) => (m === null || b.timeS < m ? b.timeS : m), null);
    const m20 = mine.filter((b) => b.test === '20min' && b.meters).reduce((m, b) => (m === null || b.meters > m ? b.meters : m), null);
    const g = STAR_TESTS.map((t) => bestGms(feed, a.id, t, yearStart, today)).filter(Boolean).map((b) => b.gmsPct);
    return { ...athleteSummary(a), k2S: k2, m20, gmsPct: g.length ? round(g.reduce((x, y) => x + y, 0) / g.length, 1) : null };
  }).sort((x, y) => x.name.localeCompare(y.name));
  return { today, yearStart, rowers };
}

/** Completion grid: the last 10 practice days shown (David, 2026-11-01); the % is the whole school year. */
export const COMPLETION_DAYS = 15;

/**
 * Coaches' grid, one row per active rower: season completion %, then one cell
 * per recent practice day (F full, M modified, U made up, P missed with the
 * make-up window open, O missed and closed, null = not expected), then OYO for
 * last week and this week (done / short / open for a week still running).
 */
export function completionView(feed, today) {
  const monday = weekStart(today);
  const yearStart = schoolYearStart(today, feed.settings.schoolYearStart);
  const windowDays = feed.settings.makeupWindowDays ?? 7;
  const rowers = activeRowers(feed);
  const records = rowers.map((a) => practiceRecord(a, feed, today));
  const dates = [...new Set(records.flatMap((r) => r.map((x) => x.date)))].sort().slice(-COMPLETION_DAYS);
  const weeks = [addDays(monday, -7), monday];
  const mins = Object.fromEntries(weeks.map((w) => [w, weekMinutes(feed.entries, feed.settings, w)]));
  const rows = rowers.map((a, i) => {
    const byDate = new Map(records[i].map((r) => [r.date, r]));
    const season = records[i].filter((r) => r.date >= yearStart);
    const cell = (d) => {
      const r = byDate.get(d);
      if (!r) return null;
      if (r.done) return r.how === 'Full' ? 'F' : r.how === 'Modified' ? 'M' : 'U';
      return daysBetween(d, today) <= windowDays ? 'P' : 'O';
    };
    return {
      ...athleteSummary(a),
      pct: pct(season.filter((r) => r.done).length, season.length),
      done: season.filter((r) => r.done).length, expected: season.length,
      cells: dates.map(cell),
      oyo: weeks.map((w) => {
        const m = (mins[w][a.id] || { oyo: 0 }).oyo;
        const goals = oyoGoals(a, w, feed.settings);
        const st = oyoStatus(m, goals);
        return { minutes: round(m), required: goals.oyoRequired, code: st !== 'short' ? 'F' : w === monday ? 'W' : 'O' };
      })
    };
  }).sort((x, y) => x.name.localeCompare(y.name));
  return { today, yearStart, weekStarts: weeks, dates, rows };
}

/** Practice days a coach can change a mark for (David, 2026-11-18): not canceled, up to today, newest first. */
export function markDays(feed, today) {
  return [...new Set(feed.practices.filter((p) => !p.canceled && (p.noWorkout || []).length < 2 && p.date <= today).map((p) => p.date))].sort().reverse().slice(0, COMPLETION_DAYS);
}

/** Missed practices in the last 4 weeks (David, 2026-10-28): 2 or more not made up is flagged. */
export const MISSED_FLAG_AT = 2;
export const MISSED_WINDOW_DAYS = 28;

/** Practices missed in the window with no make-up: still inside the make-up window (open) or past it (overdue). */
export function missedNotMadeUp(record, today, makeupWindowDays) {
  const from = addDays(today, -(MISSED_WINDOW_DAYS - 1));
  const missed = record.filter((r) => !r.done && r.date >= from);
  const open = missed.filter((r) => daysBetween(r.date, today) <= makeupWindowDays).length;
  return { count: missed.length, open, overdue: missed.length - open, flag: missed.length >= MISSED_FLAG_AT };
}

// A best on the athlete page: an imported result carries a placeholder date, so it shows its school year instead (David, 2026-12-01).
function bestRow(b, st) {
  return { ...testRow(b), dateApprox: !!b.dateApprox, schoolYear: schoolYearLabel(b.date, st) };
}

function testRow(b) {
  return { date: b.date, test: b.test, timeS: b.timeS, meters: b.meters, avgRate: b.avgRate, valid: b.valid, result: resultValue(b) };
}

// ---- layer 2: leaderboards, stars, OYO board, GMS ---------------------------

const STAR_TESTS = ['2000m', '20min'];

/**
 * One board per test: best valid raw result per athlete, ranked, for this
 * school year and all time, for All pieces and for Freshman (7th-9th grade when
 * the piece was done) and Varsity (10th-12th) separately, so a freshman record
 * stays frozen after she moves up (David, 2026-10-25). Grade comes from Grad
 * year and the piece's date. All time keeps inactive and graduated athletes.
 * Raw erg scores only; no GMS on boards.
 */
export function leaderboardsView(feed, today, { gms = false } = {}) {
  const yearStart = schoolYearStart(today, feed.settings.schoolYearStart);
  const starCache = {};
  const opts = (from, group) => ({ from, to: today, group, today, starCache, gms });
  const all = '0000-00-00';
  const board = (test, from, group) => testBoard(feed, test, opts(from, group));
  return {
    today, yearStart,
    tests: TESTS.map((t) => ({
      test: t, season: board(t, yearStart, null), allTime: board(t, all, null),
      freshman: { season: board(t, yearStart, 'freshman'), allTime: board(t, all, 'freshman') },
      varsity: { season: board(t, yearStart, 'varsity'), allTime: board(t, all, 'varsity') }
    }))
  };
}

/**
 * One board: best valid raw result per rower for `test` from `from` to `to`
 * (dates inclusive), ranked. group: null = all pieces; 'freshman' / 'varsity' =
 * pieces done in those grades. Alumni appear only on boards that start at the
 * beginning of time (All Time), or, with opts.pastYear, on a past school year's
 * board, since they were on the team then (ErgBot questions, 2026-11-07).
 */
export function testBoard(feed, test, { from, to, group = null, today, starCache = {}, pastYear = false, gms = false }) {
  const st = feed.settings.schoolYearStart;
  const yearStart = schoolYearStart(today, st);
  const byId = Object.fromEntries(feed.athletes.filter((a) => a.role === 'Rower').map((a) => [a.id, a]));
  const stars = (id) => (id in starCache ? starCache[id] : (starCache[id] = seasonStars(feed, id, yearStart, today).stars));
  const allTime = from === '0000-00-00';
  const best = {};
  feed.benchmarks.forEach((b) => {
    const a = byId[b.athleteId];
    if (!a || b.test !== test || !b.valid || !resultValue(b) || b.date < from || b.date > to || b.date > today) return;
    if (isAlum(a) && !allTime && !pastYear) return;   // Alum: All Time boards only (All, Varsity, Fr/Nov)
    if (group && boardGroup(a.gradYear, b.date, st) !== group) return;
    if (!best[a.id] || better(test, b, best[a.id])) best[a.id] = b;
  });
  return Object.values(best)
    .sort((x, y) => (better(test, x, y) ? -1 : better(test, y, x) ? 1 : x.date < y.date ? -1 : 1))
    .map((b, i) => {
      const a = byId[b.athleteId];
      return {
        rank: i + 1, ...athleteSummary(a), active: a.active, alum: isAlum(a) || a.grade === 'Graduated', stars: stars(a.id), ...testRow(b),
        dateApprox: !!b.dateApprox, schoolYear: schoolYearLabel(b.date, st), group: boardGroup(a.gradYear, b.date, st),
        ...(gms ? { gmsPct: typeof b.gmsPct === 'number' ? b.gmsPct : null } : {})
      };
    });
}

// ---- coach split averages (David, 2026-10-25) --------------------------------

const SPLIT_GROUPS = [
  { key: 'top8', label: 'Top 8' },
  { key: 'second8', label: 'Second 8' },
  { key: 'top16', label: 'Top 16' },
  { key: 'varsity', label: 'Varsity' },
  { key: 'freshman', label: 'Freshman' },
  { key: 'all', label: 'All' }
];

/**
 * A result as seconds per 500m. 2k: time / 4. 20': its 2k-equivalent split
 * (20' split minus 8.5 s, as in GMS and twoKFrom20), so both tests compare.
 */
function splitOf(b) {
  const v = resultValue(b);
  if (!v) return null;
  if (b.test === '2000m') return v / 4;
  if (b.test === '20min') return (1200 * 500) / v - 8.5;
  return null;
}

/**
 * Coaches only. Each rower's season-best split (2k or 20'), ranked fastest
 * first (team-wide, all rowers), then the average split of each group. Every
 * average is shown, however few rowers it has. Freshman = the 9th-grade
 * class, as the feed works it out from Grad year.
 */
/**
 * Coaches only. Active rowers with no logged session yet this week (Monday to today), so a coach sees who to
 * nudge without opening the Completion grid. Out days do not count as a log.
 */
export function notLoggedView(feed, today) {
  const monday = weekStart(today);
  const logged = new Set(feed.entries.filter((e) => e.date >= monday && e.date <= today && e.status !== 'Out').map((e) => e.athleteId));
  const rowers = activeRowers(feed).filter((a) => !logged.has(a.id)).map((a) => ({ id: a.id, name: a.name, squad: a.squad }));
  return { weekStart: monday, rowers, today: dayNotLogged(feed, today), yesterday: dayNotLogged(feed, addDays(today, -1)) };
}

/**
 * One day's flags for the Not Logged card (David, 2026-12-02). Only rowers with a published workout for that day count
 * (the attendance rule; a Novice follows the Varsity workout when none is set for Novice). None = nothing logged for any
 * of the day's workouts; Partial = some of them logged, with the missing ones named. A warm-up or cool-down planned
 * as its own workout is never required (David, 2026-12-11; it counted before): only the main work is tracked, so
 * skipping a warm-up is not Partial. A day with nothing logged is still None, and a day with only warm-ups and
 * cool-downs published still needs a log. Out for the day = not flagged.
 */
function dayNotLogged(feed, day) {
  const plan = (feed.weeks || []).find((w) => w.weekStart === weekStart(day)) || { sessions: [] };
  const daySessions = plan.sessions.filter((s) => s.day === day);
  const out = { date: day, planned: daySessions.length > 0, none: [], partial: [] };
  if (!daySessions.length) return out;
  const away = new Set(feed.entries.filter((e) => e.date === day && e.status === 'Out').map((e) => e.athleteId));
  activeRowers(feed).filter((a) => !away.has(a.id)).sort((x, y) => x.name.localeCompare(y.name)).forEach((a) => {
    const all = daySessions.filter((s) => inSquadDay(s, a.squad, plan.sessions));
    if (!all.length) return;
    const main = all.filter((s) => !WARM_COOL.test(s.workout || ''));
    const mine = main.length ? main : all;
    const has = (s) => (s.results || []).some((r) => r.athleteId === a.id);
    const done = mine.filter(has), missing = mine.filter((s) => !has(s));
    if (!missing.length) return;
    const row = { id: a.id, name: a.name, squad: a.squad, planned: mine.length, done: done.map((s) => s.workout), missing: missing.map((s) => s.workout) };
    (done.length ? out.partial : out.none).push(row);
  });
  return out;
}

export function teamSplitsView(feed, today) {
  const yearStart = schoolYearStart(today, feed.settings.schoolYearStart);
  const rowers = activeRowers(feed);
  const best = {};
  // Each rower's best 2k split (s/500m) and best 20' meters, separately (David, 2026-10-28).
  const best2k = {}, best20 = {};
  feed.benchmarks.forEach((b) => {
    if (!STAR_TESTS.includes(b.test) || !b.valid || b.date < yearStart || b.date > today) return;
    const s = splitOf(b);
    if (s === null || !(s > 0)) return;
    if (!(b.athleteId in best) || s < best[b.athleteId]) best[b.athleteId] = s;
    if (b.test === '2000m' && (!(b.athleteId in best2k) || resultValue(b) / 4 < best2k[b.athleteId])) best2k[b.athleteId] = resultValue(b) / 4;
    if (b.test === '20min' && (!(b.athleteId in best20) || resultValue(b) > best20[b.athleteId])) best20[b.athleteId] = resultValue(b);
  });
  const mean = (xs) => (xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : null);
  const rank = {};
  rowers.filter((a) => a.id in best)
    .sort((x, y) => best[x.id] - best[y.id])
    .forEach((a, i) => { rank[a.id] = i + 1; });

  const inGroup = {
    top8: (a) => rank[a.id] <= 8,
    second8: (a) => rank[a.id] >= 9 && rank[a.id] <= 16,
    top16: (a) => rank[a.id] <= 16,
    varsity: (a) => /^varsity$/i.test(a.squad),
    freshman: (a) => a.grade === '9th',
    all: () => true
  };
  const groups = SPLIT_GROUPS.map(({ key, label }) => {
    const members = rowers.filter(inGroup[key]);
    const splits = members.filter((a) => a.id in best).map((a) => best[a.id]);
    const avg = splits.length ? splits.reduce((x, y) => x + y, 0) / splits.length : null;
    const k = members.filter((a) => a.id in best2k).map((a) => best2k[a.id]);
    const m = members.filter((a) => a.id in best20).map((a) => best20[a.id]);
    const avgM = mean(m);
    const stars = mean(members.map((a) => seasonStars(feed, a.id, yearStart, today).stars).filter((x) => x !== null));
    const avgS20 = mean(m.map((x) => (1200 * 500) / x)); // average of each rower's real 20' split
    return {
      key, label, avgSplit: round(avg, 1), n: splits.length, rowers: members.length,
      twoK: { n: k.length, avgSplit: round(mean(k), 1), avgTime: round(mean(k) === null ? null : mean(k) * 4, 1) },
      twenty: { n: m.length, avgMeters: round(avgM), avgSplit: round(avgS20, 1) },
      avgStars: round(stars, 1)
    };
  });
  return { today, yearStart, groups };
}

/** Best result by GMS % this season for one athlete and test, or null. */
function bestGms(feed, id, test, yearStart, today) {
  let best = null;
  feed.benchmarks.forEach((b) => {
    if (b.athleteId !== id || b.test !== test || b.gmsPct === null || b.date < yearStart || b.date > today) return;
    if (!best || b.gmsPct > best.gmsPct) best = b;
  });
  return best;
}

/**
 * Stars this season: the average of her 2k and 20' stars, so halves are
 * possible (David, 2026-10-23). One test only: that test's stars. None: null.
 */
export function seasonStars(feed, id, yearStart, today) {
  const byTest = {};
  STAR_TESTS.forEach((t) => {
    const b = bestGms(feed, id, t, yearStart, today);
    byTest[t] = b ? b.stars : null;
  });
  const have = Object.values(byTest).filter((s) => s !== null);
  const stars = have.length ? Math.round((2 * have.reduce((x, y) => x + y, 0)) / have.length) / 2 : null;
  return { stars, byTest };
}

/** Public stars board (stars only, never GMS %) plus team GMS averages. */
export function starsView(feed, today) {
  const yearStart = schoolYearStart(today, feed.settings.schoolYearStart);
  // Coaches only (/api/stars is 403 for athletes): GMS % per test, the combined % (average of the two) and the next star.
  // Season = this school year; life = every test on file (David, 2026-11-14: Season Best / Life Time Best toggle).
  const build = (from) => activeRowers(feed).map((a) => {
    const best = Object.fromEntries(STAR_TESTS.map((t) => [t, bestGms(feed, a.id, t, from, today)]));
    const pcts = STAR_TESTS.map((t) => best[t] && best[t].gmsPct).filter((x) => typeof x === 'number');
    const nextFrom = STAR_TESTS.find((t) => best[t] && best[t].nextStar);
    return { ...athleteSummary(a), ...seasonStars(feed, a.id, from, today),
      tests: { has2k: hasTest(feed, a.id, '2000m', from, today), has20: hasTest(feed, a.id, '20min', from, today) },
      k2Pct: best['2000m'] && typeof best['2000m'].gmsPct === 'number' ? best['2000m'].gmsPct : null,
      m20Pct: best['20min'] && typeof best['20min'].gmsPct === 'number' ? best['20min'].gmsPct : null,
      combined: pcts.length ? round(pcts.reduce((x, y) => x + y, 0) / pcts.length, 1) : null,
      // The results the GMS % and stars come from (best by GMS % in the window), shown when a row is opened. Never weight.
      used: STAR_TESTS.map((t) => best[t] && { test: t, id: best[t].id, date: best[t].date, timeS: best[t].timeS, meters: best[t].meters, gmsPct: best[t].gmsPct, stars: best[t].stars }).filter(Boolean),
      next: nextFrom ? { test: nextFrom, nextStar: best[nextFrom].nextStar } : null };
  }).sort((x, y) => (y.combined ?? -1) - (x.combined ?? -1) || (y.stars ?? -1) - (x.stars ?? -1) || x.name.localeCompare(y.name));
  const rowers = build(yearStart), lifeRowers = build('0000-00-00');
  return { today, yearStart, rowers, lifeRowers, testsRun: teamTestsRun(rowers), starPcts: feed.settings.starPcts || null, starLabels: { 5: '1v8', 4: '2v8', 3: '3v8 / Fr 8', 2: '', 1: '', ...(feed.settings.starLabels || {}) }, teamGms: feed.teamGms };
}

/** Public OYO board: this week's and last week's weighted OYO minutes vs each goal. */
export function oyoView(feed, today) {
  const monday = weekStart(today);
  const lastMonday = addDays(monday, -7);
  const thisWeek = weekMinutes(feed.entries, feed.settings, monday);
  const lastWeek = weekMinutes(feed.entries, feed.settings, lastMonday);
  const rowers = activeRowers(feed).map((a) => {
    const now = (thisWeek[a.id] || { oyo: 0 }).oyo, before = (lastWeek[a.id] || { oyo: 0 }).oyo;
    const g = oyoGoals(a, monday, feed.settings), lg = oyoGoals(a, lastMonday, feed.settings);
    return {
      ...athleteSummary(a), required: g.oyoRequired, elite: g.oyoElite,
      minutes: round(now), status: oyoStatus(now, g),
      lastWeek: { minutes: round(before), status: oyoStatus(before, lg), required: lg.oyoRequired, elite: lg.oyoElite },
      streak: oyoWeekStreak(a, feed, today)
    };
  }).sort((x, y) => y.minutes / y.required - x.minutes / x.required || x.name.localeCompare(y.name));
  return { today, weekStart: monday, lastWeekStart: lastMonday, breakWeek: isBreakWeek(monday, feed.settings), lastBreakWeek: isBreakWeek(lastMonday, feed.settings), rowers };
}

/**
 * Total training minutes (David, 2026-11-30): everything an athlete logged,
 * practice + make-ups + OYO, for this week and the school year so far.
 * Weighted and raw minutes both; ranked by season weighted.
 */
export function totalMinutesView(feed, today) {
  const monday = weekStart(today);
  const yearStart = schoolYearStart(today, feed.settings.schoolYearStart);
  const blank = () => ({ weighted: 0, raw: 0, practice: 0, oyo: 0 });
  const by = {};
  feed.entries.forEach((e) => {
    if (e.date < yearStart || e.date > today) return;
    const t = by[e.athleteId] || (by[e.athleteId] = { season: blank(), week: blank() });
    const w = weightedMinutes(e, feed.settings), raw = rawMinutes(e);
    const add = (b) => { b.weighted += w; b.raw += raw; b[bucket(e)] += w; };
    add(t.season);
    if (e.date >= monday) add(t.week);
  });
  const fin = (b) => ({ weighted: round(b.weighted), raw: round(b.raw), practice: round(b.practice), oyo: round(b.oyo) });
  const rowers = activeRowers(feed).map((a) => {
    const t = by[a.id] || { season: blank(), week: blank() };
    return { ...athleteSummary(a), season: fin(t.season), week: fin(t.week) };
  }).sort((x, y) => y.season.weighted - x.season.weighted || x.name.localeCompare(y.name));
  return { today, weekStart: monday, seasonStart: yearStart, rowers };
}

/**
 * GMS for one athlete's own page: best GMS % this season per test, stars,
 * and the next star as time or meters only (never weight).
 */
export function athleteGms(feed, id, today) {
  const yearStart = schoolYearStart(today, feed.settings.schoolYearStart);
  return ['2000m', '20min', '500m', '100m'].map((t) => {
    const b = bestGms(feed, id, t, yearStart, today);
    if (!b) return null;
    return { test: t, date: b.date, result: resultValue(b), timeS: b.timeS, meters: b.meters,
      gmsPct: b.gmsPct, stars: STAR_TESTS.includes(t) ? b.stars : null, nextStar: b.nextStar };
  }).filter(Boolean);
}

// ---- layer 3: the week ahead ----------------------------------------------

/**
 * Monday of the week athletes see: this week Monday to Saturday, and next
 * week from Sunday on (David, 2026-10-23: show only the coming week).
 */
export function comingMonday(today) {
  const dow = new Date(today + 'T00:00:00Z').getUTCDay();
  return dow === 0 ? addDays(today, 1) : weekStart(today);
}

/**
 * One logged result shaped for the page: her splits grouped under each planned
 * piece (a piece with reps gets that many splits), each marked in / below /
 * above her target range. Splits are RowErg /500m; other machines have none.
 */
function resultView(r, pieces) {
  let at = 0;
  return {
    date: r.date, type: r.type, status: r.status, activity: r.activity, test: !!r.test, matches: r.matches, reason: r.reason, hit: r.hit,
    pieces: pieces.map((p) => {
      const ivs = r.intervals.slice(at, at + (p.reps || 1));
      at += p.reps || 1;
      return ivs.map((iv) => ({ splitS: iv.splitS, status: iv.status }));
    }),
    extra: r.intervals.slice(at).map((iv) => ({ splitS: iv.splitS, status: iv.status }))
  };
}

/**
 * A week's published plan, Monday to Saturday: the coming week, or with
 * opts.offset = -1 the one before (coaches look back). With an athlete id,
 * only her squad's sessions and only her own targets (David, 2026-10-23);
 * without one, every session and no targets.
 * opts.results: 'own' adds her result to each session (or missed: true once
 * the day has passed); 'targets' adds every rower with her target only, no
 * results (coxswains); 'all' adds every rower in the session's squad with
 * her result or null (coaches only); 'none' adds nothing.
 */
export function weekView(feed, today, id = null, opts = {}) {
  const a = id ? feed.athletes.find((x) => x.id === id) : null;
  if (id && !a) return null;
  const results = opts.results || 'none';
  const monday = addDays(comingMonday(today), 7 * (opts.offset || 0));
  const plan = (feed.weeks || []).find((w) => w.weekStart === monday) || { sessions: [] };
  const rowers = activeRowers(feed).sort((x, y) => x.name.localeCompare(y.name));
  let pieces = 0, targeted = 0;
  // Who logged something for a workout on a day: a workout someone else on that day's plan was logged for
  // but this one wasn't is "Not done" (skipped at a practice with several workouts; David, 2026-11-17).
  const loggedOn = (day) => new Set(plan.sessions.filter((s) => s.day === day).flatMap((s) => (s.results || []).map((r) => r.athleteId)));
  const days = Array.from({ length: 6 }, (_, i) => addDays(monday, i)).map((day) => ({
    day,
    sessions: plan.sessions.filter((s) => s.day === day && (!a || inSquadDay(s, a.squad, plan.sessions))).map((s) => {
      const out = planSession(s, a);
      if (a) { pieces += out.pieces.length; targeted += out.pieces.filter((p) => p.target).length; }
      const of = (athleteId) => {
        const r = (s.results || []).filter((x) => x.athleteId === athleteId).pop();
        return r ? resultView(r, s.pieces) : null;
      };
      // An older feed has no results yet: say nothing rather than "Not logged".
      if (!Array.isArray(s.results)) return out;
      if (results === 'own' && a) {
        out.result = of(a.id);
        out.missed = !out.result && day < today;
        out.notDone = out.missed && !WARM_COOL.test(s.workout || '') && loggedOn(day).has(a.id);
      }
      // A coxswain sees everyone's target for the practice and nothing logged (David, 2026-11-19).
      if (results === 'targets') {
        out.results = rowers.filter((r) => inSquadDay(s, r.squad, plan.sessions)).map((r) => {
          const t = (s.athletes || []).find((x) => x.athlete === r.name);
          return { ...athleteSummary(r), targets: t ? t.targets.map((x) => x.target || null) : [] };
        });
      }
      if (results === 'all') {
        // Planned work time, when every piece is timed (a distance piece has no minutes).
        out.plannedS = s.pieces.length && s.pieces.every((p) => p.workS > 0) ? s.pieces.reduce((n, p) => n + p.workS, 0) : null;
        out.results = rowers.filter((r) => inSquadDay(s, r.squad, plan.sessions)).map((r) => {
          const t = (s.athletes || []).find((x) => x.athlete === r.name);
          const result = of(r.id);
          // Minutes done for this workout, pooled over every piece and machine she logged for it (David, 2026-11-30).
          const doneS = [...(s.results || []), ...(s.extraWork || [])].filter((x) => x.athleteId === r.id).reduce((n, x) => n + (x.workS || 0), 0);
          return { ...athleteSummary(r), result, doneS: result ? Math.round(doneS) : null, notDone: !result && day < today && !WARM_COOL.test(s.workout || '') && loggedOn(day).has(r.id), targets: t ? t.targets.map((x) => x.target || null) : [] };
        });
      }
      return out;
    })
  }));
  return {
    today, weekStart: monday, weekEnd: addDays(monday, 5), offset: opts.offset || 0,
    athlete: a ? athleteSummary(a) : null,
    days,
    // No 2k or 20' to base targets on: she sees a note; coaches see it as a FLAG row in the Sheet's plan report.
    noTargets: !!a && pieces > 0 && targeted === 0
  };
}

/** A warm-up or cool-down planned as its own workout is logged in the session's warmup and cooldown, never "Not done" (isWarmCoolWorkout_ in Plan.gs). */
const WARM_COOL = /warm|cool/i;
const inSquad = (s, squad) => !/^(varsity|novice)$/i.test(s.squad) || s.squad.toLowerCase() === squad.toLowerCase();
/** inSquad, plus: a novice does the Varsity workout when no Novice one is scheduled for that day and session (David, 2026-11-03). */
const inSquadDay = (s, squad, all) => inSquad(s, squad) ||
  (/^novice$/i.test(squad) && /^varsity$/i.test(s.squad) && !all.some((x) => x.day === s.day && x.session === s.session && /^novice$/i.test(x.squad)));

/** One published session as the athlete sees it: her target per piece (null without an athlete). */
function planSession(s, a) {
  const mine = a && (s.athletes || []).find((x) => x.athlete === a.name);
  return {
    session: s.session, squad: s.squad, workout: s.workout, notes: s.notes || '',
    pieces: s.pieces.map((p, i) => {
      const t = mine && (mine.targets[i] && mine.targets[i].piece === p.label ? mine.targets[i] : mine.targets.find((x) => x.piece === p.label));
      return { label: p.label, notes: p.notes || '', pct: p.pct || '', target: a ? (t && t.target) || null : undefined };
    })
  };
}

/** The workouts published for one past day, in her squad, with her targets. Make-ups use the missed day's plan. */
export function dayPlan(feed, day, a) {
  const plan = (feed.weeks || []).find((w) => w.weekStart === weekStart(day)) || { sessions: [] };
  return plan.sessions.filter((s) => s.day === day && inSquadDay(s, a.squad, plan.sessions)).map((s) => planSession(s, a));
}

// ---- balance: 100m vs 2k vs 20' in watts, coaches only (David, 2026-10-27) --------

/**
 * Per rower, the 100m vs 2k and 2k vs 20' watts ratios from her last 12 months:
 * the best-weighted pair (results close in time count more) and the weighted
 * average of all her pairs, beside what Paul's Law and the tracker's own rules
 * (8.5 s, 0.786) would have predicted from that pair's 2k. No labels or ranges:
 * the point is to compare the rules with Whitman's results and fit our own model.
 * Never sent to athletes.
 */
export function balanceView(feed, today) {
  const ratioPct = (x) => round(100 * x, 1);
  const wattsOfSplit = (s) => wattsFromSplit(s);
  const gapRow = (g, predicted) => {
    if (!g) return null;
    const { best } = g;
    const twoK = best.hi.test === '2000m' ? best.hi : best.lo;
    const split2k = twoK.timeS / 4;
    const rules = Object.fromEntries(Object.entries(predicted(ruleSplits(split2k))).map(([k, s]) => [k, {
      splitS: round(s, 1), ratioPct: ratioPct(best.hi.test === '2000m' ? wattsOfSplit(split2k) / wattsOfSplit(s) : wattsOfSplit(s) / wattsOfSplit(split2k))
    }]));
    return {
      ratioPct: ratioPct(best.ratio), wattsHi: round(best.wattsHi, 0), wattsLo: round(best.wattsLo, 0),
      hiDate: best.hi.date, loDate: best.lo.date, daysApart: best.days, recency: round(best.weight, 2), weak: g.weak,
      avgRatioPct: ratioPct(g.avgRatio), pairs: g.pairs, rules
    };
  };
  const roster = activeRowers(feed);
  const rawGaps = roster.map((a) => ({
    a,
    sprint: balanceGap(a.id, feed.benchmarks, today, '100m', '2000m'),
    endurance: balanceGap(a.id, feed.benchmarks, today, '2000m', '20min')
  }));
  // Team middle, 2k as the anchor; the whole active team, whatever the squad filter shows (David, 2026-11-14).
  const mid = { sprint: balanceMiddle(rawGaps.map((r) => r.sprint)), endurance: balanceMiddle(rawGaps.map((r) => r.endurance)) };
  const leans = { sprint: [], endurance: [] };
  const withLean = (id, key, g) => {
    const row = gapRow(g, key === 'sprint' ? (r) => ({ paul: r.paul100, tracker: r.rule100 }) : (r) => ({ paul: r.paul20, tracker: r.rule20 }));
    if (!row) return null;
    const l = balanceLean(g, mid[key]);
    row.leanPct = l ? l.leanPct : null;
    row.expectedWatts = l ? l.expectedWatts : null;
    row.tag = null;
    if (l && !g.weak) leans[key].push({ id, leanPct: l.leanPct });
    return row;
  };
  const rows = rawGaps.map((r) => {
    const trend = balanceTrend(r.a.id, feed.benchmarks, today);
    return {
      ...athleteSummary(r.a),
      sprint: withLean(r.a.id, 'sprint', r.sprint),
      endurance: withLean(r.a.id, 'endurance', r.endurance),
      trend, sentence: balanceSentence(trend),
      hasAll: BALANCE_TESTS.every((t) => trend[t].best)
    };
  }).sort((x, y) => x.name.localeCompare(y.name));
  const tagged = { sprint: new Set(balanceTags(leans.sprint)), endurance: new Set(balanceTags(leans.endurance)) };
  rows.forEach((r) => {
    if (r.sprint && tagged.sprint.has(r.id)) r.sprint.tag = 'Sprint-leaning';
    if (r.endurance && tagged.endurance.has(r.id)) r.endurance.tag = 'Endurance-leaning';
  });
  const mean = (list) => (list.length ? round(list.reduce((s, v) => s + v, 0) / list.length, 1) : null);
  const summary = (key) => {
    const g = rows.map((r) => r[key]).filter(Boolean);
    return { rowers: g.length, ratioPct: mean(g.map((x) => x.ratioPct)), paulPct: mean(g.map((x) => x.rules.paul.ratioPct)), trackerPct: mean(g.map((x) => x.rules.tracker.ratioPct)) };
  };
  // "Whitman so far": descriptive only, never a target (David, 2026-11-14).
  const middleOf = (key) => {
    const gs = rawGaps.map((r) => r[key]).filter((g) => g && !g.weak);
    const ratios = gs.map(balanceRatio);
    const enough = mid[key] !== null;
    return {
      ratio: enough ? round(mid[key], 3) : null, rowers: gs.length, pairs: gs.reduce((n, g) => n + g.pairs, 0),
      p10: enough && ratios.length >= 10 ? round(balanceQuantile(ratios, 0.1), 3) : null,
      p90: enough && ratios.length >= 10 ? round(balanceQuantile(ratios, 0.9), 3) : null
    };
  };
  const yearStart = schoolYearStart(today, feed.settings && feed.settings.schoolYearStart);
  const ids = roster.map((a) => a.id);
  const out = {
    today, windowDays: BALANCE_WINDOW_DAYS, halfLifeDays: BALANCE_HALF_LIFE_DAYS, weakBelow: BALANCE_WEAK_WEIGHT, minTeam: BALANCE_MIN_TEAM,
    rowers: rows, sprint: summary('sprint'), endurance: summary('endurance'),
    middle: { sprint: middleOf('sprint'), endurance: middleOf('endurance') },
    team: {
      allThree: rows.filter((r) => r.hasAll).length, rowers: rows.length,
      change: Object.fromEntries(BALANCE_TESTS.map((t) => [t, balanceTeamChange(ids, feed.benchmarks, yearStart, today, t)]))
    }
  };
  return out;
}
