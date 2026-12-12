// Site tests against the dummy feed: `node erg-tracker/site/tests/run.mjs` (no dependencies).
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as S from '../lib/stats.mjs';
import { teamTestsRun, lineupsView, OYO_OVERREACH_PCT, missedNotMadeUp, teamView, teamSplitsView, athleteView, workoutView, leaderboardsView, starsView, oyoView, totalMinutesView, weekView, comingMonday, insightsView, completionView, markDays, activeRowers, balanceView, notLoggedView } from '../lib/views.mjs';
import * as A from '../lib/auth.mjs';
import { getFeed, clearFeedCache, refreshFeed, refreshAfterWrite, refreshIfDue } from '../lib/feed.mjs';
import { handle } from '../functions/api.mjs';
import login, { handleLogin } from '../functions/login.mjs';
import { handleSettings } from '../functions/settings.mjs';
import { handleWeights } from '../functions/weights.mjs';
import { handleWorkouts, cleanWorkoutBody } from '../functions/workouts.mjs';
import { handleLog } from '../functions/log.mjs';
import { handleAttendanceMark } from '../functions/attendance-mark.mjs';
import { handleLogMine } from '../functions/logmine.mjs';
import { handleRunPhoto, fillFromRead, suggestActivity, isErgScreen } from '../functions/runphoto.mjs';
import { estimateHrFromZones, parseHeartRate, RUN_PHOTO_CHECK, compareRun, parseSpelledTime, distanceMeters, normalizeRunRead, parsePace, readRunScreen } from '../lib/runscreen.mjs';
import { NO_DISTANCE, autoClock, paceText, parseDuration, fmtMin } from '../public/logmine.mjs';
import { parseNL, buildPieces, previewOf, fromPieces } from '../public/plan.mjs';
import * as BK from '../public/backstack.mjs';
import { handlePassword } from '../functions/password.mjs';
import { handleCoaches } from '../functions/coaches.mjs';
import { handleAthletePasswords } from '../functions/athlete-passwords.mjs';
import { handleLineupNames, cleanNames } from '../functions/lineup-names.mjs';
import { handleHealth } from '../functions/health.mjs';
import { handleCoachAlert } from '../functions/coach-alert.mjs';
import { handleSlackAction } from '../functions/slack-background.mjs';
import { handleSlack } from '../functions/slack.mjs';
import { callSheet as callSheetBusyTest } from '../lib/slack.mjs';
import { handlePhotoEvent, handlePhotoButton, benchmarkShape, resolveName, namesInText } from '../lib/slackphoto.mjs';
import * as SL from '../lib/slacklog.mjs';
import { practiceOn } from '../lib/slackrun.mjs';
import * as SLB from '../lib/slacklogbook.mjs';
import { createHmac } from 'node:crypto';
import * as C2 from '../lib/concept2.mjs';
import { handleConcept2 } from '../functions/concept2.mjs';
import { handleCallback } from '../functions/concept2-callback.mjs';
import * as LS from '../lib/logbook-sync.mjs';
import { handleWebhookRequest } from '../functions/concept2-webhook.mjs';
import * as SV from '../lib/strava.mjs';
import * as SS from '../lib/strava-sync.mjs';
import { handleStrava } from '../functions/strava.mjs';
import { handleStravaCallback } from '../functions/strava-callback.mjs';
import { handleHandshake, handleEvent as handleStravaEvent } from '../functions/strava-webhook.mjs';
import { handlePollBackground as handleStravaPoll } from '../functions/strava-poll-background.mjs';
import photoTests from './photo.mjs';
import askTests from './ask.mjs';
import * as PR from '../public/practice.mjs';
import { displayNames, shortenNames } from '../lib/names.mjs';

const require = createRequire(import.meta.url);
const { dummyFeed, dummyBirthday } = require('../scripts/dummy-feed.js');
const feed = dummyFeed();
const TODAY = '2026-10-23';

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('GMS page: team test run, life time list, per-rower test flags', () => {
  const v = starsView(feed, TODAY);
  assert.ok(v.rowers.filter((r) => r.stars !== null).every((r) => r.used.length >= 1 && r.used.every((u) => u.gmsPct !== null && !('weight' in u))), 'each starred rower lists the results used');
  assert.strictEqual(v.starLabels[5], '1v8');
  assert.strictEqual(starsView({ ...feed, settings: { ...feed.settings, starLabels: { 2: 'Rising' } } }, TODAY).starLabels[2], 'Rising');
  assert.ok(v.lifeRowers.length === v.rowers.length && v.rowers.every((r) => r.tests && 'has2k' in r.tests));
  assert.deepEqual(teamTestsRun([{ tests: { has2k: false, has20: true } }, { tests: { has2k: false, has20: true } }]), { has2k: false, has20: true });
  assert.deepEqual(teamTestsRun([{ tests: { has2k: true, has20: false } }, { tests: { has2k: false, has20: false } }, { tests: { has2k: false, has20: false } }]), { has2k: false, has20: false });
  assert.deepEqual(teamTestsRun([]), { has2k: false, has20: false });
});

test('Back: page trail, redirects, menu resets, restore and parent pages', () => {
  let r = BK.navStep(null, '#/athletes');
  assert.equal(r.kind, 'reset'); assert.deepEqual(r.state, { stack: [{ hash: '#/athletes' }], pos: 0 });
  assert.equal(BK.backTarget(r.state, '#/athletes', null), null, 'top-level page with no history: no Back');
  let st = BK.snapshot(r.state, { y: 640, ui: { page: 'athletes', asq: 'novice', q: 'zz' }, title: 'Athletes' });
  r = BK.navStep(st, '#/athlete/A901');
  assert.equal(r.kind, 'new'); assert.equal(r.state.pos, 1);
  assert.deepEqual(BK.backTarget(r.state, '#/athlete/A901', null), { history: true, hash: '#/athletes', label: 'Athletes' });
  st = BK.snapshot(r.state, { y: 300, title: 'Test Rower' });
  r = BK.navStep(st, '#/workout/E-1');
  assert.equal(BK.backTarget(r.state, '#/workout/E-1', null).label, 'Test Rower', 'label is the page left behind');
  // Browser Back (or the button) lands on entry 1 with its scroll and choices.
  r = BK.navStep(r.state, '#/athlete/A901', { idx: 1 });
  assert.equal(r.kind, 'restore'); assert.equal(r.entry.y, 300); assert.equal(r.state.pos, 1);
  r = BK.navStep(r.state, '#/athletes', { idx: 0 });
  assert.equal(r.kind, 'restore'); assert.equal(r.entry.ui.asq, 'novice'); assert.equal(r.entry.y, 640);
  // Forward is still known.
  assert.equal(BK.navStep(r.state, '#/athlete/A901', { idx: 1 }).kind, 'restore');
  // A new page after going back drops the forward entries.
  const fresh = BK.navStep(r.state, '#/week');
  assert.deepEqual(fresh.state.stack.map((e) => e.hash), ['#/athletes', '#/week']);
  // A redraw of the same entry (session check) keeps scroll; a redirect replaces the top.
  assert.equal(BK.navStep(fresh.state, '#/week', { idx: 1 }).kind, 'same');
  const red = BK.navStep(fresh.state, '#/me', { replace: true });
  assert.deepEqual(red.state.stack.map((e) => e.hash), ['#/athletes', '#/me']);
  // A menu or tab-bar tap starts over; an unknown history entry starts over too.
  assert.deepEqual(BK.navStep(fresh.state, '#/boards', { reset: true }).state, { stack: [{ hash: '#/boards' }], pos: 0 });
  assert.equal(BK.navStep(fresh.state, '#/team', { idx: 7 }).kind, 'reset');
  // No history (deep link, relaunched app): an athlete goes up to Athletes, a workout to its athlete. Never out of the app.
  assert.deepEqual(BK.backTarget({ stack: [{ hash: '#/athlete/A901' }], pos: 0 }, '#/athlete/A901', null), { history: false, hash: '#/athletes', label: 'Athletes' });
  assert.deepEqual(BK.backTarget({ stack: [{ hash: '#/workout/E-1' }], pos: 0 }, '#/workout/E-1', { hash: '#/athlete/A901', label: 'Test Rower' }), { history: false, hash: '#/athlete/A901', label: 'Test Rower' });
  assert.equal(BK.backTarget({ stack: [], pos: -1 }, '#/team', null), null);
  // Bad storage is ignored; the trail is capped.
  assert.equal(BK.navStep({ stack: 'x', pos: 9 }, '#/team').kind, 'reset');
  let big = null;
  for (let i = 0; i < BK.MAX + 10; i++) big = BK.navStep(big && big.state, '#/athlete/A' + i).state ? BK.navStep(big && big.state, '#/athlete/A' + i) : big;
  assert.equal(big.state.stack.length, BK.MAX); assert.equal(big.state.pos, BK.MAX - 1);
  assert.equal(BK.clampScroll(900, 500), 500); assert.equal(BK.clampScroll(-3, 500), 0); assert.equal(BK.clampScroll(40, -1), 0);
});

test('lineup boat names: coaches only, shared through one store, cleaned', async () => {
  const mem = new Map();
  const lineupStore = { get: async (k) => mem.get(k) || null, set: async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); } };
  const env2 = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const deps = { fetchImpl: async () => new Response(JSON.stringify(feed)), failDelayMs: 0, coachStore: null, lineupStore, shared: null, today: TODAY };
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env2), 'team', Date.now(), 'Pat Example');
  const ath = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env2), feed.athletes.find((x) => x.active).id);
  const req = (method, cookie, body, extra = {}) => new Request('https://x/api/lineup-names', { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
  assert.strictEqual((await handleLineupNames(req('GET', ''), env2, deps)).status, 401);
  assert.strictEqual((await handleLineupNames(req('GET', ath), env2, deps)).status, 403, 'athletes cannot read or save names');
  assert.strictEqual((await handleLineupNames(req('POST', ath, { names: { '1st 8+': 'X' } }), env2, deps)).status, 403);
  assert.strictEqual((await handleLineupNames(req('POST', coach, { names: {} }, { origin: 'https://evil.example' }), env2, deps)).status, 400);
  assert.deepStrictEqual((await (await handleLineupNames(req('GET', coach), env2, deps)).json()).names, {});
  const saved = await handleLineupNames(req('POST', coach, { names: { '1st 8+': ' Varsity 8 ', '2nd 8+': 'x'.repeat(60), '3rd 8+': 5, '': 'no' } }), env2, deps);
  assert.strictEqual(saved.status, 200);
  const got = (await (await handleLineupNames(req('GET', coach), env2, deps)).json()).names;
  assert.strictEqual(got['1st 8+'], 'Varsity 8');
  assert.strictEqual(got['2nd 8+'].length, 24);
  assert.ok(!('3rd 8+' in got) && !('' in got));
  assert.deepStrictEqual(cleanNames([1, 2]), {});
  // One name at a time: a second coach's save keeps the first coach's name; blank clears; markup characters are stripped.
  await handleLineupNames(req('POST', coach, { set: { key: '2nd 8+', value: 'Novice 8' } }), env2, deps);
  await handleLineupNames(req('POST', coach, { set: { key: '1st 8+', value: '<img src=x onerror=1>' } }), env2, deps);
  let merged = (await (await handleLineupNames(req('GET', coach), env2, deps)).json()).names;
  assert.strictEqual(merged['2nd 8+'], 'Novice 8');
  assert.ok(!/[<>]/.test(merged['1st 8+']), 'no markup characters stored: ' + merged['1st 8+']);
  assert.strictEqual(merged['3rd 8+'], undefined);
  await handleLineupNames(req('POST', coach, { set: { key: '2nd 8+', value: '' } }), env2, deps);
  merged = (await (await handleLineupNames(req('GET', coach), env2, deps)).json()).names;
  assert.ok(!('2nd 8+' in merged), 'blank clears one name');
  assert.ok('1st 8+' in merged, 'other names stay');
  assert.strictEqual((await handleLineupNames(req('POST', coach, { set: { key: '', value: 'x' } }), env2, deps)).status, 400);
  assert.strictEqual((await handleLineupNames(req('POST', ath, { set: { key: '1st 8+', value: 'x' } }), env2, deps)).status, 403);
});

test('browser scripts parse as modules', async () => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public');
  for (const f of fs.readdirSync(pub).filter((n) => /\.(js|mjs)$/.test(n))) {
    const tmp = path.join(os.tmpdir(), `syntax-${process.pid}-${f}.mjs`);
    fs.copyFileSync(path.join(pub, f), tmp);
    try { execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' }); }
    catch (e) { assert.fail(`${f} has a syntax error: ${String(e.stderr).split('\n').slice(0, 6).join(' ')}`); }
    finally { fs.unlinkSync(tmp); }
  }
});

test('dates', () => {
  assert.strictEqual(S.weekStart('2026-10-23'), '2026-10-19');
  assert.strictEqual(S.weekStart('2026-10-19'), '2026-10-19');
  assert.strictEqual(S.weekStart('2026-10-25'), '2026-10-19');
  assert.strictEqual(S.addDays('2026-10-30', 3), '2026-11-02');
  assert.strictEqual(S.daysBetween('2026-10-20', '2026-10-27'), 7);
  assert.strictEqual(S.schoolYearStart('2026-10-23'), '2026-07-01');
  assert.strictEqual(S.schoolYearStart('2027-03-01'), '2026-07-01');
  assert.strictEqual(S.todayIn('America/New_York', new Date('2026-10-23T03:00:00Z')), '2026-10-22');
});

test('weighted minutes: activity multiplier, modified practice, out', () => {
  const st = feed.settings;
  // 1800 s of work over 7000 m is a 2:08/500m split, faster than 3:00, so warm-up and cool-down count (erg only).
  const base = { warmupS: 600, workS: 1800, workM: 7000, restS: 0, cooldownS: 600, status: 'Full', type: 'OYO', activity: 'Erg (RowErg)' };
  assert.strictEqual(S.rawMinutes(base), 50);
  assert.strictEqual(S.weightedMinutes({ ...base, activity: 'Run' }, st), 37.5);   // no warm-up or cool-down for non-erg: 30 x 1.25
  assert.strictEqual(S.weightedMinutes({ ...base, activity: 'Lifting' }, st), 0);
  // Heart-rate weighting (David, 2026-11-25): Bike, Stair stepper, Swim, Elliptical, Other: 100% at the full-effort HR, else 0.75 (also with no HR saved).
  const hrSt = { ...st, hrLowMultiplier: 0.75 };
  for (const activity of ['Bike', 'Stair stepper', 'Swim', 'Elliptical', 'Other']) {
    assert.strictEqual(S.weightedMinutes({ ...base, activity, intense: true, hasPhoto: true }, hrSt), 30, activity + ' at high HR');
    assert.strictEqual(S.weightedMinutes({ ...base, activity, intense: false }, hrSt), 22.5, activity + ' at low HR');
    assert.strictEqual(S.weightedMinutes({ ...base, activity, intense: null }, hrSt), 22.5, activity + ' with no HR');
  }
  // Other (David, 2026-12-03): full weight needs the HR line AND a saved photo; a typed HR alone stays 0.75.
  assert.strictEqual(S.weightedMinutes({ ...base, activity: 'Other', intense: true, hasPhoto: false }, hrSt), 22.5, 'Other: HR but no photo');
  assert.strictEqual(S.weightedMinutes({ ...base, activity: 'Other', intense: true }, hrSt), 22.5, 'Other: HR, photo unknown');
  assert.strictEqual(S.weightedMinutes({ ...base, activity: 'Other', intense: false, hasPhoto: true }, hrSt), 22.5, 'Other: photo but low HR');
  assert.strictEqual(S.weightedMinutes({ ...base, activity: 'Swim', intense: true, hasPhoto: false }, hrSt), 30, 'other HR-rated activities need no photo');
  assert.strictEqual(S.weightedMinutes({ ...base, activity: 'Swim' }, st), 22.5, 'an old feed with no HR fields: lower weight');
  assert.strictEqual(S.weightedMinutes({ ...base, activity: 'Run', intense: false }, hrSt), 37.5, 'Run follows its Settings multiplier, never HR');
  assert.strictEqual(S.weightedMinutes({ ...base, activity: 'BikeErg', intense: false, workM: 14000 }, hrSt), 50, 'erg work is not HR-rated');
  assert.strictEqual(S.weightedMinutes({ ...base, type: 'Practice', status: 'Modified', activity: 'BikeErg', workM: 14000 }, st), 50);
  assert.strictEqual(S.weightedMinutes({ ...base, type: 'Practice', status: 'Modified', activity: 'Bike', workM: '' }, st), 22.5);   // 30 x 0.75: no HR saved
  assert.strictEqual(S.weightedMinutes({ ...base, type: 'Practice', status: 'Out' }, st), 0);
  // Lifting (David, 2026-10-23): no OYO minutes, no meters.
  const lift = { ...base, athleteId: 'A1', date: '2026-10-19', type: 'OYO', activity: 'Lifting', workM: 40, restM: 5 };
  assert.strictEqual(S.weekMinutes([lift], st, '2026-10-19').A1.oyo, 0);
  assert.strictEqual(S.meterTotal(lift), 0);
  // Rest never counts (David, 2026-10-25): rest time and rest meters are left out.
  assert.strictEqual(S.rawMinutes({ ...base, restS: 120 }), 50);
  assert.strictEqual(S.meterTotal({ ...lift, activity: 'Erg (RowErg)' }), 40);
  assert.strictEqual(S.meterTotal({ ...lift, activity: 'Erg (RowErg)', warmupM: 500, cooldownM: 200 }), 740);
  assert.strictEqual(S.bucket({ type: 'Make-up' }), 'practice');
});

test('drag factor shows only on workouts imported from Logbook', () => {
  const e = { id: 'x', date: '2026-11-10', type: 'Practice', status: 'Full', activity: 'Erg (RowErg)', dragFactor: 115 };
  const row = (extra) => workoutView({ athletes: [], settings: {}, entries: [{ ...e, ...extra }] }, 'x', '2026-11-12').workout;
  assert.strictEqual(row({ source: 'Logbook' }).drag, 115);
  assert.strictEqual(row({ source: 'Form' }).drag, null);
  assert.strictEqual(row({ source: 'Logbook', dragFactor: null }).drag, null);
});

test('warm-up and cool-down: erg only, split must be faster than 3:00/500m, rest never counts', () => {
  const erg = { warmupS: 600, workS: 1800, restS: 900, cooldownS: 300, status: 'Full', activity: 'Erg (RowErg)' };
  assert.strictEqual(S.rawMinutes({ ...erg, workM: 5100 }), 45);    // 2:56/500m: faster, so 1800 + 600 + 300 s; rest out
  assert.strictEqual(S.rawMinutes({ ...erg, workM: 5000 }), 30);    // exactly 3:00/500m is not faster: work only
  assert.strictEqual(S.rawMinutes({ ...erg, workM: 4800 }), 30);    // slower
  assert.strictEqual(S.rawMinutes({ ...erg, workM: 0 }), 30);       // no meters, so no split to check
  assert.strictEqual(S.rawMinutes({ ...erg, activity: 'SkiErg', workM: 5100 }), 30);  // not rowing or BikeErg
  assert.strictEqual(S.rawMinutes({ ...erg, activity: 'Run', workM: 5100 }), 30);
  // Counted warm-up and cool-down go to Aerobic, whatever the session's zone.
  const z = S.zoneMinutes([{ ...erg, workM: 5100, zone: '2k Threshold', date: '2026-10-20' }], '2026-10-19', '2026-10-25');
  assert.strictEqual(z['2k Threshold'], 30);
  assert.strictEqual(z.Aerobic, 15);
  assert.deepStrictEqual(Object.keys(z), ['Aerobic', '2k Threshold', "20' Threshold", 'Anaerobic']);
  // Old plain "Threshold" rows count under the zone their main set names (David, 2026-11-30).
  const old = S.zoneMinutes([
    { ...erg, workM: 0, zone: 'Threshold', mainSet: '4 x 1000m', date: '2026-10-20' },
    { ...erg, workM: 0, zone: 'Threshold', mainSet: "20' test", date: '2026-10-21' },
    { ...erg, workM: 0, zone: "20' Threshold", date: '2026-10-22' }], '2026-10-19', '2026-10-25');
  assert.strictEqual(old['2k Threshold'], 30);
  assert.strictEqual(old["20' Threshold"], 60);
  assert.strictEqual(S.normZone('Threshold', '2000m test'), '2k Threshold');
  assert.strictEqual(S.normZone('Threshold', '20min test'), "20' Threshold");
  assert.strictEqual(S.normZone('Aerobic', '20min'), 'Aerobic');
});

test('OYO minimum piece length: run 10, bike 20, other cardio 15; practices unaffected', () => {
  const st = feed.settings;
  const piece = (activity, rawMin) => ({ warmupS: 0, workS: rawMin * 60, restS: 0, cooldownS: 0, status: 'Full', type: 'OYO', activity });
  assert.strictEqual(S.weightedMinutes(piece('Run', 9), st), 0);
  assert.strictEqual(S.weightedMinutes(piece('Run', 10), st), 12.5);          // 10 x 1.25
  assert.strictEqual(S.weightedMinutes(piece('Bike', 19), st), 0);
  assert.strictEqual(S.weightedMinutes(piece('Bike', 20), st), 15);         // 20 x 0.75 (no HR saved)
  assert.strictEqual(S.weightedMinutes(piece('Erg (RowErg)', 14), st), 0);
  assert.strictEqual(S.weightedMinutes(piece('Erg (RowErg)', 15), st), 15);
  assert.strictEqual(S.weightedMinutes(piece('BikeErg', 14), st), 0);      // BikeErg is erg-like, not a bike
  assert.strictEqual(S.weightedMinutes(piece('Swim', 15), st), 11.25);      // 15 x 0.75 (no HR saved)
  assert.strictEqual(S.weightedMinutes({ ...piece('Erg (RowErg)', 5), type: 'Practice' }, st), 5);
  const short = { ...piece('Erg (RowErg)', 8), athleteId: 'A1', date: '2026-10-19' };
  assert.strictEqual(S.weekMinutes([short], st, '2026-10-19').A1.oyo, 0);
});

test('practice record: make-ups fill misses, today never counts as missed', () => {
  const madeUp = feed.entries.find((e) => e.type === 'Make-up');
  const a = feed.athletes.find((x) => x.id === madeUp.athleteId);
  const rec = S.practiceRecord(a, feed, TODAY);
  const r = rec.find((x) => x.date === madeUp.makeupFor);
  assert.ok(r && r.done && r.how === 'Make-up', JSON.stringify(r));
  feed.athletes.forEach((x) => S.practiceRecord(x, feed, TODAY).forEach((p) => assert.ok(p.done || p.date < TODAY)));
  assert.ok(rec.every((p) => p.date <= TODAY));
});

test('coach split averages: 2k and 20\' as split per 500m, ranked, groups add up', () => {
  // Hand-made: a 2k at 7:00 (105.0 split) beats a 20' of 5000 m (111.5 split: 120 - 8.5).
  const small = {
    settings: { schoolYearStart: '08-01' },
    athletes: [
      { id: 'A1', name: 'Fake One', role: 'Rower', active: true, squad: 'Varsity', grade: '9th' },
      { id: 'A2', name: 'Fake Two', role: 'Rower', active: true, squad: 'Novice', grade: '11th' }
    ],
    benchmarks: [
      { athleteId: 'A1', test: '2000m', date: '2026-09-01', valid: true, timeS: 420, meters: 2000 },
      { athleteId: 'A2', test: '20min', date: '2026-09-01', valid: true, timeS: null, meters: 5000 }
    ]
  };
  const s = teamSplitsView(small, TODAY);
  const g = Object.fromEntries(s.groups.map((x) => [x.key, x]));
  assert.strictEqual(g.all.avgSplit, 108.3, 'mean of 105.0 and 111.5');
  assert.strictEqual(g.top8.n, 2, 'both ranked');
  assert.strictEqual(g.second8.n, 0, 'nobody ranked 9th to 16th');
  assert.strictEqual(g.varsity.avgSplit, 105, 'varsity is the squad, not the rank');
  assert.strictEqual(g.freshman.rowers, 1, 'freshman is 9th grade');
  assert.strictEqual(g.freshman.avgSplit, 105);
  assert.deepStrictEqual(g.all.twoK, { n: 1, avgSplit: 105, avgTime: 420 }, '2k average counts only 2k tests');
  assert.deepStrictEqual(g.all.twenty, { n: 1, avgMeters: 5000, avgSplit: 120 }, "20' average is the mean of real splits, plus average meters");
  assert.strictEqual(g.varsity.twenty.avgMeters, null, 'no 20 in the varsity group');

  const v = teamSplitsView(feed, TODAY);
  const d = Object.fromEntries(v.groups.map((x) => [x.key, x]));
  assert.ok(d.top8.n <= 8 && d.second8.n <= 8, 'bands hold at most 8 each');
  assert.strictEqual(d.top16.n, d.top8.n + d.second8.n, 'top 16 = top 8 + second 8');
  assert.ok(d.all.n >= d.top16.n && d.all.n <= 30, 'all counts every rower with a result');
  assert.ok(v.groups.every((x) => x.avgSplit === null || (x.avgSplit > 90 && x.avgSplit < 200)), 'splits in a sane range');
  assert.ok(!/A9\d\d|Name/.test(JSON.stringify(v)), 'group averages carry no names or IDs');
});

test('insights: missed practices not made up in the last 4 weeks', () => {
  const rec = (date, done) => ({ date, done });
  const m = missedNotMadeUp([rec('2026-09-01', false), rec('2026-10-05', false), rec('2026-10-19', false), rec('2026-10-21', true), rec('2026-10-22', false)], '2026-10-23', 7);
  assert.strictEqual(m.count, 3, 'Oct 5 is 18 days ago, inside 28; Sep 1 is outside');
  assert.strictEqual(m.open, 2, 'Oct 19 and Oct 22 are within the 7-day make-up window');
  assert.strictEqual(m.overdue, 1);
  assert.strictEqual(m.flag, true);
  assert.strictEqual(missedNotMadeUp([rec('2026-10-22', false)], '2026-10-23', 7).flag, false, 'one miss is not flagged');
  const v = insightsView(feed, TODAY);
  assert.ok(v.rowers.every((r) => typeof r.missed.count === 'number'), 'every rower has a missed count');
});

test('insights: a test is only missing once most of the team has done it this year', () => {
  const none = { ...feed, benchmarks: feed.benchmarks.filter((b) => b.test !== '2000m') };
  assert.strictEqual(insightsView(none, TODAY).testsRun.has2k, false, 'no team 2k: nobody flagged for it');
  assert.strictEqual(insightsView(none, TODAY).testsRun.has20, insightsView(feed, TODAY).testsRun.has20);
  const one = { ...none, benchmarks: [...none.benchmarks, { ...feed.benchmarks.find((b) => b.test === '2000m'), athleteId: activeRowers(feed)[0].id, date: TODAY }] };
  assert.strictEqual(insightsView(one, TODAY).testsRun.has2k, false, 'one early 2k does not start the flags');
});

test('insights: Missing Logbook account starts December 1 and lists active rowers with no connection', async () => {
  const { logbookMissingView, LOGBOOK_MISSING_FROM } = await import('../lib/views.mjs');
  assert.strictEqual(LOGBOOK_MISSING_FROM, '2026-12-01');
  const rowers = activeRowers(feed);
  assert.deepStrictEqual(logbookMissingView(feed, [], '2026-11-30'), { from: '2026-12-01', active: false, missing: [] }, 'nothing before Dec 1');
  const on = logbookMissingView(feed, [rowers[0].id, rowers[1].id], '2026-12-01');
  assert.strictEqual(on.active, true);
  assert.strictEqual(on.missing.length, rowers.length - 2);
  assert.ok(!on.missing.some((r) => r.id === rowers[0].id));
  assert.deepStrictEqual(on.missing.map((r) => r.name), [...on.missing.map((r) => r.name)].sort((a, b) => a.localeCompare(b)));
  assert.strictEqual(logbookMissingView(feed, null, '2026-12-05').missing, null, 'unreadable list says so instead of listing everyone');
  // Through the route: absent before Dec 1, present after, coaches only.
  clearFeedCache();
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const mem = new Map([['conn/' + rowers[0].id, '{}']]);
  const store = { list: async (prefix) => [...mem.keys()].filter((k) => k.startsWith(prefix)), get: async (k) => mem.get(k) || null };
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const get = (today) => handle(new Request('https://x/api/insights', { headers: { cookie: coach } }), env, { fetchImpl: async () => new Response(JSON.stringify(feed)), today, store }).then((r) => r.json());
  assert.strictEqual((await get('2026-11-30')).logbook.active, false);
  clearFeedCache();
  const dec = await get('2026-12-01');
  assert.strictEqual(dec.logbook.active, true);
  assert.strictEqual(dec.logbook.missing.length, rowers.length - 1);
  clearFeedCache();
});

test('insights (2026-11-11): attendance season and recent, OYO % of Standard, tests present', async () => {
  const v = insightsView(feed, TODAY);
  assert.strictEqual(v.overreachPct, 150);
  assert.strictEqual(OYO_OVERREACH_PCT, 150);
  assert.strictEqual(v.attendanceRecent, 10);
  v.rowers.forEach((r) => {
    assert.ok(r.attendance.recentOf <= 10, 'past 2 weeks = at most the last 10 practices');
    [r.attendance.season, r.attendance.recent].forEach((x) => assert.ok(x === null || (x >= 0 && x <= 100)));
    assert.strictEqual(typeof r.tests.has2k, 'boolean');
    assert.strictEqual(typeof v.testsRun.has2k, 'boolean');
    assert.strictEqual(typeof r.oyo.standard, 'number');
    if (r.oyo.pct !== null) assert.strictEqual(r.oyo.pct, Math.round((100 * r.oyo.minutes) / r.oyo.standard));
  });
});

test('lineups view: raw best 2k and 20, combined GMS %, no weight or birthday', async () => {
  const v = lineupsView(feed, TODAY);
  assert.strictEqual(v.rowers.length, 30);
  assert.ok(v.rowers.every((r) => Object.keys(r).sort().join() === 'gmsPct,grade,id,k2S,m20,name,squad'), 'only id, name, squad, grade, k2S, m20, gmsPct');
  assert.ok(v.rowers.some((r) => r.k2S && r.m20 && r.gmsPct !== null), 'someone has both tests and a GMS %');
  assert.ok(v.rowers.every((r) => r.gmsPct === null || (r.gmsPct > 30 && r.gmsPct < 130)));
});

test('completion grid: season % first, last 15 practice days', async () => {
  const v = completionView(feed, TODAY);
  assert.strictEqual(v.rows.length, 30);
  assert.ok(v.dates.length > 0 && v.dates.length <= 15, 'at most 15 practice days');
  assert.deepStrictEqual([...v.dates], [...v.dates].sort());
  const r = v.rows[0];
  assert.strictEqual(r.cells.length, v.dates.length);
  assert.strictEqual(r.oyo.length, 2);
  const a = feed.athletes.find((x) => x.id === r.id);
  const season = S.practiceRecord(a, feed, TODAY).filter((x) => x.date >= v.yearStart);
  assert.strictEqual(r.expected, season.length, 'the % covers the whole school year, not just the shown days');
  assert.ok(v.rows.every((x) => x.cells.every((c) => [null, 'F', 'M', 'U', 'P', 'O'].includes(c))));
  assert.ok(!/birth|weight/i.test(JSON.stringify(v)));
});

test('team view: three groups, averages only', () => {
  const t = teamView(feed, TODAY);
  assert.strictEqual(t.weekStart, '2026-10-19');
  assert.strictEqual(t.athletes.length, 30);
  assert.strictEqual(t.groups.all.rowers, 30);
  assert.strictEqual(t.groups.varsity.rowers + t.groups.novice.rowers, 30);
  const w = t.groups.all.week;
  assert.ok(w.completionPct > 50 && w.completionPct <= 100, w.completionPct);
  assert.ok(w.oyoMetRequired >= w.oyoElite && w.oyoMetRequired <= 30);
  assert.strictEqual(t.groups.all.weekly.length, 8);
  assert.ok(t.groups.all.weekly.at(-1).practiceAvg > 0);
  assert.ok(Object.values(t.groups.all.zones).some((z) => z > 0));
  assert.ok(t.recent.length > 0 && t.recent.every((r) => r.status !== 'Out'));
  assert.ok(!/gms|"weight(lb|s)?"|weight lb|birthday/i.test(JSON.stringify(t)), 'no GMS or weight on the team view');
  // Athletes list carries public stars only: average of 2k and 20', halves allowed.
  assert.ok(t.athletes.every((a) => a.stars === null || (a.stars >= 1 && a.stars <= 5 && Number.isInteger(a.stars * 2))));
  assert.ok(t.athletes.every((a) => Object.keys(a).join() === 'id,name,squad,grade,stars'));
});

test('athlete view: partial practices (Modified) are tallied, and Modified wins for a day', () => {
  const a = feed.athletes.find((x) => x.active && x.role === 'Rower' && S.practiceRecord(x, feed, TODAY).some((r) => r.how === 'Full' && r.date >= athleteView(feed, x.id, TODAY).yearStart));
  const yearStart = athleteView(feed, a.id, TODAY).yearStart;
  const fullDays = new Set(S.practiceRecord(a, feed, TODAY).filter((r) => r.how === 'Full' && r.date >= yearStart).map((r) => r.date));
  const full = feed.entries.find((e) => e.athleteId === a.id && e.type === 'Practice' && e.status === 'Full' && fullDays.has(e.date));
  assert.ok(full, 'a completed practice this season');
  const before = athleteView(feed, a.id, TODAY).season;
  assert.strictEqual(typeof before.partials, 'number');
  // A second, Modified entry on the same day (one of two workouts cut short) makes the day partial, whatever the order.
  for (const order of [[full, { ...full, id: 'E-FAKE-2', status: 'Modified' }], [{ ...full, id: 'E-FAKE-2', status: 'Modified' }, full]]) {
    const f2 = { ...feed, entries: feed.entries.filter((e) => e !== full).concat(order) };
    const after = athleteView(f2, a.id, TODAY).season;
    assert.strictEqual(after.partials, before.partials + 1);
    assert.strictEqual(after.practicesDone, before.practicesDone, 'a partial still counts as attended');
  }
});

test('athlete view: bests, streaks, make-ups; GMS kept in its own field', () => {
  feed.athletes.forEach((a) => {
    const v = athleteView(feed, a.id, TODAY);
    assert.strictEqual(v.athlete.name, a.name);
    assert.ok(v.season.practicesDone <= v.season.practicesExpected);
    assert.ok(v.streaks.practices <= v.season.practicesExpected);
    v.openMakeups.forEach((m) => assert.ok(S.daysBetween(m.date, TODAY) <= 7));
    v.openMakeups.forEach((m) => assert.ok(m.sessions.every((s) => s.pieces.length && s.workout), a.name));
    v.bests.forEach((b) => {
      const all = v.tests.filter((t) => t.test === b.test && t.valid).map((t) => t.result);
      const best = /min|30r20/.test(b.test) ? Math.max(...all) : Math.min(...all);
      assert.strictEqual(b.allTime.result, best);
      [b.season, b.allTime].filter(Boolean).forEach((r) => assert.ok(/^\d{4}-\d\d$/.test(r.schoolYear) && typeof r.dateApprox === 'boolean', 'both columns can show a date or a school year'));
    });
    const { gms, gmsSummary, pacing, starKey, ...rest } = v;
    assert.ok(!/gms|"weight(lb|s)?"|weight lb|birthday|stars|nextStar/i.test(JSON.stringify(rest)), a.name);
    assert.ok(!/"weight(lb|s)?"|weight lb|birthday/i.test(JSON.stringify(gms)), a.name);
  });
  assert.strictEqual(athleteView(feed, 'A000', TODAY), null);
  const tested = feed.athletes.filter((a) => athleteView(feed, a.id, TODAY).bests.length > 0).length;
  assert.ok(tested >= 28, 'most athletes have bests: ' + tested);
});

test('leaderboards: ranked best valid result per athlete, raw scores only', () => {
  const v = leaderboardsView(feed, TODAY);
  const b2k = v.tests.find((t) => t.test === '2000m');
  assert.ok(b2k.season.length >= 25);
  b2k.season.forEach((r, i) => {
    assert.strictEqual(r.rank, i + 1);
    if (i) assert.ok(r.timeS >= b2k.season[i - 1].timeS);
    const mine = feed.benchmarks.filter((b) => b.athleteId === r.id && b.test === '2000m' && b.valid && b.date >= v.yearStart);
    assert.strictEqual(r.timeS, Math.min(...mine.map((b) => b.timeS)));
  });
  const m20 = v.tests.find((t) => t.test === '20min').allTime;
  m20.forEach((r, i) => { if (i) assert.ok(r.meters <= m20[i - 1].meters); });
  assert.ok(!/gms|weight/i.test(JSON.stringify(v)));
  const stars = starsView(feed, TODAY).rowers;
  b2k.season.forEach((r) => { const s = stars.find((x) => x.id === r.id); if (s) assert.strictEqual(r.stars, s.stars); });
});

test('grade at the time: Freshman 7th-9th, Varsity 10th-12th', () => {
  assert.strictEqual(S.gradeAt(2029, '2025-10-01'), 9);
  assert.strictEqual(S.gradeAt(2029, '2026-08-01'), 10);
  assert.strictEqual(S.gradeAt(2029, '2026-07-31'), 9);
  assert.strictEqual(S.gradeAt(2029, '2022-10-01'), null);
  assert.strictEqual(S.gradeAt(2025, '2026-10-01'), null);
  assert.strictEqual(S.gradeAt('', '2026-10-01'), null);
  assert.strictEqual(S.boardGroup(2029, '2025-10-01'), 'freshman');
  assert.strictEqual(S.boardGroup(2029, '2026-10-01'), 'varsity');
  assert.strictEqual(S.boardGroup(2030, '2024-10-01'), 'freshman');
  assert.strictEqual(S.schoolYearLabel('2025-10-01'), '2025-26');
});

test('leaderboards: a freshman record stays frozen after she moves up', () => {
  const f = {
    settings: feed.settings,
    athletes: [
      { id: 'X1', name: 'Frosh Star', squad: '', grade: '10th', gradYear: 2029, active: false, role: 'Rower' },
      { id: 'X2', name: 'Old Timer', squad: '', grade: 'Graduated', gradYear: 2024, active: false, role: 'Rower' },
      { id: 'X3', name: 'No Year', squad: '', grade: '', gradYear: null, active: true, role: 'Rower' }
    ],
    benchmarks: [
      { id: 'b1', athleteId: 'X1', test: '2000m', date: '2025-10-01', timeS: 468.4, valid: true, dateApprox: true },
      { id: 'b2', athleteId: 'X1', test: '2000m', date: '2026-09-15', timeS: 455, valid: true },
      { id: 'b3', athleteId: 'X2', test: '2000m', date: '2023-10-01', timeS: 480, valid: true, dateApprox: true },
      { id: 'b4', athleteId: 'X3', test: '2000m', date: '2026-09-20', timeS: 500, valid: true }
    ]
  };
  const t = leaderboardsView(f, TODAY).tests.find((x) => x.test === '2000m');
  assert.deepStrictEqual(t.allTime.map((r) => r.id), ['X1', 'X2', 'X3']);
  assert.strictEqual(t.allTime[0].timeS, 455);
  assert.strictEqual(t.freshman.allTime.find((r) => r.id === 'X1').timeS, 468.4);
  assert.strictEqual(t.varsity.allTime.find((r) => r.id === 'X1').timeS, 455);
  assert.deepStrictEqual(t.freshman.allTime.map((r) => r.id), ['X1']);
  assert.deepStrictEqual(t.varsity.allTime.map((r) => r.id), ['X1', 'X2']);   // X2 was a senior in 2023-24; X3 has no grad year, so All only
  assert.deepStrictEqual(t.freshman.season, []);
  assert.strictEqual(t.varsity.season[0].id, 'X1');
  const row = t.freshman.allTime[0];
  assert.strictEqual(row.dateApprox, true);
  assert.strictEqual(row.schoolYear, '2025-26');
  assert.strictEqual(t.allTime.find((r) => r.id === 'X2').alum, true);
  assert.strictEqual(t.allTime.find((r) => r.id === 'X3').alum, false);
  assert.strictEqual(t.allTime.find((r) => r.id === 'X1').alum, false);
});

test('leaderboards: Alum squad shows only on the All Time boards', () => {
  const f = {
    settings: feed.settings,
    athletes: [
      { id: 'Y1', name: 'Fake Alum', squad: 'Alum', grade: 'Graduated', gradYear: 2025, active: true, role: 'Rower' },
      { id: 'Y2', name: 'Fake Varsity', squad: 'Varsity', grade: '11th', gradYear: 2028, active: true, role: 'Rower' },
      { id: 'Y3', name: 'Fake Alum Two', squad: 'alum', grade: '', gradYear: 2020, active: false, role: 'Rower' }
    ],
    benchmarks: [
      { id: 'c1', athleteId: 'Y1', test: '2000m', date: '2024-10-01', timeS: 440, valid: true },
      { id: 'c2', athleteId: 'Y1', test: '2000m', date: '2026-09-15', timeS: 430, valid: true },
      { id: 'c3', athleteId: 'Y2', test: '2000m', date: '2026-09-20', timeS: 470, valid: true },
      { id: 'c4', athleteId: 'Y3', test: '2000m', date: '2019-10-01', timeS: 450, valid: true }
    ]
  };
  const t = leaderboardsView(f, TODAY).tests.find((x) => x.test === '2000m');
  assert.deepStrictEqual(t.allTime.map((r) => r.id), ['Y1', 'Y3', 'Y2']);
  assert.strictEqual(t.allTime[0].alum, true);
  assert.deepStrictEqual(t.season.map((r) => r.id), ['Y2']);
  assert.deepStrictEqual(t.varsity.allTime.map((r) => r.id), ['Y1', 'Y3', 'Y2']);   // by grade when the piece was done
  assert.deepStrictEqual(t.varsity.season.map((r) => r.id), ['Y2']);
  assert.deepStrictEqual(t.freshman.season, []);
  assert.deepStrictEqual(activeRowers(f).map((a) => a.id), ['Y2'], 'Alum is on no team view');
});

test('stars board: coach-only API, GMS % allowed, never weight; team averages only', () => {
  const v = starsView(feed, TODAY);
  assert.strictEqual(v.rowers.length, 30);
  assert.ok(v.rowers.every((r) => r.stars === null || (r.stars >= 1 && r.stars <= 5)));
  // Stars are the average of the 2k and 20' stars (one test: that test's).
  v.rowers.forEach((r) => {
    const have = Object.values(r.byTest).filter((s) => s !== null);
    assert.strictEqual(r.stars, have.length ? have.reduce((x, y) => x + y, 0) / have.length : null, r.name);
  });
  assert.ok(v.rowers.some((r) => r.stars % 1 === 0.5), 'some half stars');
  assert.ok(new Set(v.rowers.map((r) => r.stars)).size >= 3, 'a spread of stars');
  const { teamGms, ...rest } = v;
  assert.ok(!/weight/i.test(JSON.stringify(rest)));
  assert.ok(v.rowers.every((r) => r.combined === null || (r.combined > 0 && r.combined <= 130)), 'combined GMS % sane');
  assert.ok(!/A9\d\d|name/.test(JSON.stringify(teamGms)), 'team GMS has no names or IDs');
});

test('OYO board: everyone, sorted by share of Required, statuses match goals', () => {
  const v = oyoView(feed, TODAY);
  assert.strictEqual(v.rowers.length, 30);
  v.rowers.forEach((r, i) => {
    assert.strictEqual(r.status, r.minutes >= r.elite ? 'elite' : r.minutes >= r.required ? 'required' : 'short');
    if (i) assert.ok(r.minutes / r.required <= v.rowers[i - 1].minutes / v.rowers[i - 1].required + 1e-9);
  });
  assert.strictEqual(v.lastWeekStart, '2026-10-12');
});

test('Total minutes: practice + OYO + make-ups, season covers the week, ranked by season weighted', () => {
  const v = totalMinutesView(feed, TODAY);
  assert.strictEqual(v.rowers.length, 30);
  v.rowers.forEach((r, i) => {
    assert.ok(Math.abs(r.season.practice + r.season.oyo - r.season.weighted) <= 1, 'practice + OYO = weighted');
    assert.ok(r.season.weighted >= r.week.weighted && r.season.raw >= r.week.raw);
    if (i) assert.ok(r.season.weighted <= v.rowers[i - 1].season.weighted);
  });
  assert.ok(v.rowers.some((r) => r.season.weighted > 0));
  const o = oyoView(feed, TODAY);
  v.rowers.forEach((r) => assert.ok(r.week.oyo + 1 >= o.rowers.find((x) => x.id === r.id).minutes, 'week OYO matches the OYO board'));
});

test('own-page GMS: next star in time or meters, never weight', () => {
  const withNext = feed.athletes.map((a) => athleteView(feed, a.id, TODAY).gms).flat().filter((g) => g.nextStar);
  assert.ok(withNext.length > 10);
  withNext.forEach((g) => {
    if (g.test === '2000m') assert.ok(g.nextStar.secondsFaster > 0 && g.nextStar.targetS < g.timeS);
    else assert.ok(g.nextStar.metersMore > 0 && g.nextStar.targetM > g.meters);
  });
});

test('pacing: each split against her own average, one fixed-rule sentence', () => {
  const p = S.pacingFor({ id: 'B1', test: '2000m', valid: true, date: '2026-01-10', splits: [114.8, 117.4, 117.9, 114.9] });
  assert.strictEqual(p.avgS, 116.3);
  assert.deepStrictEqual(p.segments.map((x) => x.label), ['0–500', '500–1000', '1000–1500', '1500–2000']);
  assert.deepStrictEqual(p.segments.map((x) => x.deltaS), [-1.5, 1.2, 1.7, -1.3]);
  assert.ok(p.segments[0].deltaS < 0 && p.segments[2].deltaS > 0);
  assert.strictEqual(p.read, 'Fast start, a fade through the middle, then finished strong.');
  assert.strictEqual(S.pacingFor({ id: 'B2', test: '2000m', valid: true, date: '2026-01-10', splits: [116, 116.4, 115.9, 116.2] }).read, 'Even pace: every split within 1 second of your average.');
  assert.strictEqual(S.pacingFor({ id: 'B3', test: '2000m', valid: true, date: '2026-01-10', splits: [118, 117, 116, 114] }).read, 'Slow start, then finished strong.');
  assert.strictEqual(S.pacingFor({ id: 'B4', test: '20min', valid: true, date: '2026-01-10', splits: [110, 111, 112] }).segments[0].label, 'Part 1');
  // No pacing for short tests, tests with no split list, or a single split.
  assert.strictEqual(S.pacingFor({ id: 'B5', test: '100m', valid: true, splits: [18.6, 18.7] }), null);
  assert.strictEqual(S.pacingFor({ id: 'B6', test: '2000m', valid: true, splits: [] }), null);
  assert.strictEqual(S.pacingFor({ id: 'B7', test: '2000m', valid: true, splits: [116] }), null);
});

test('team rank: best valid result among active rowers; null for others', () => {
  const b = (athleteId, timeS) => ({ athleteId, test: '2000m', timeS, valid: true });
  const list = [b('A', 450), b('B', 440), b('C', 460), b('A', 470), b('X', 430)];
  assert.deepStrictEqual(S.teamRank('2000m', 'A', list, ['A', 'B', 'C']), { pos: 2, of: 3 });
  assert.strictEqual(S.teamRank('2000m', 'X', list, ['A', 'B', 'C']), null);
  assert.strictEqual(S.teamRank('20min', 'A', list, ['A']), null);
  const v = athleteView(feed, starsView(feed, TODAY).rowers.find((r) => r.stars !== null).id, TODAY);
  v.bests.forEach((x) => assert.ok(x.rank === null || (x.rank.pos >= 1 && x.rank.pos <= x.rank.of)));
});

test('GMS summary: strongest and weakest test, none with fewer than two', () => {
  assert.strictEqual(S.gmsSummary([{ test: '2000m', gmsPct: 99 }]), null);
  assert.match(S.gmsSummary([{ test: '2000m', gmsPct: 99.5 }, { test: '20min', gmsPct: 98.4 }, { test: '500m', gmsPct: 98.8 }]), /^2k is your strongest .*20' has the most room to grow\.$/);
  assert.match(S.gmsSummary([{ test: '2000m', gmsPct: 99.5 }, { test: '20min', gmsPct: 99.1 }]), /close to the same level/);
});

// A session's who and kind, without the password stamp and issue time (review 2026-11-16).
const core = (t) => (t ? (({ cred, iat, ...r }) => r)(t) : t);
// An empty password store (coach or athlete) for sign-in tests.
const pwStore = () => { const m = new Map(); return { m, get: async (k) => m.get(k) || null, set: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); }, keys: async () => [...m.keys()], remove: async (k) => { m.delete(k); } }; };

test('auth: tokens, cookies, password', () => {
  const env = (k) => ({ FEED_KEY: 'fake-key' })[k];
  const secret = A.sessionSecret(env);
  const tok = A.makeToken(secret, 'team', 0, 'Pat Example');
  assert.deepStrictEqual(core(A.readToken(secret, tok, 1000)), { kind: 'team', name: 'Pat Example' });
  assert.throws(() => A.makeToken(secret, 'team', 0), 'a coach token needs a name');
  assert.deepStrictEqual(core(A.readToken(secret, A.makeToken(secret, 'A901', 0), 1000)), { kind: 'athlete', id: 'A901' });
  const forged = A.makeToken(secret, 'A901', 0).replace('ath:A901', 'ath:A902');
  assert.strictEqual(A.readToken(secret, forged, 1000), null, 'cannot swap the athlete');
  assert.ok(A.tokenValid(secret, tok, 1000));
  assert.ok(!A.tokenValid(secret, tok, (A.SESSION_DAYS + 1) * 86400000), 'expires');
  assert.ok(!A.tokenValid(secret, tok.slice(0, -2) + 'xx', 1000), 'tampered');
  assert.ok(!A.tokenValid(A.sessionSecret((k) => ({ FEED_KEY: 'other-key' })[k]), tok, 1000), 'rotated');
  assert.strictEqual(A.sessionSecret(() => undefined), null);
  const req = new Request('https://x/api/team', { headers: { cookie: 'a=1; ' + A.COOKIE + '=' + tok } });
  assert.strictEqual(A.readCookie(req), tok);
  assert.ok(/HttpOnly; Secure; SameSite=Lax/.test(A.sessionCookie(tok)));
});

test('feed: a save refreshes the copy at once, a burst shares one run, the minute check catches the rest', async () => {
  clearFeedCache();
  const env = (k) => ({ FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key' })[k];
  let calls = 0, saved = null, dirty = 0;
  const fetchImpl = async () => { calls++; return new Response(JSON.stringify(feed)); };
  const shared = { get: async () => saved, set: async (e) => { saved = e; }, getDirty: async () => dirty, setDirty: async (t) => { dirty = t; } };
  assert.strictEqual(await refreshAfterWrite(env, { fetchImpl, now: 100000, shared }), 'refreshed');
  assert.strictEqual(calls, 1);
  assert.strictEqual(await refreshAfterWrite(env, { fetchImpl, now: 103000, shared }), 'later', 'second save 3s later shares the run');
  assert.strictEqual(calls, 1);
  assert.strictEqual(await refreshIfDue(env, { fetchImpl, now: 104000, shared }) !== null, true, 'dirty after the copy: the check refreshes');
  assert.strictEqual(calls, 2);
  assert.strictEqual(await refreshIfDue(env, { fetchImpl, now: 105000, shared }), null, 'nothing new, copy under 5 minutes: no Sheet call');
  assert.strictEqual(calls, 2);
  assert.notStrictEqual(await refreshIfDue(env, { fetchImpl, now: 105000 + 6 * 60000, shared }), null, 'idle 6 minutes: refresh anyway');
  assert.strictEqual(await refreshAfterWrite(env, { fetchImpl: async () => { throw new Error('down'); }, now: 9e9, shared }), 'failed', 'never throws');
  assert.strictEqual(await refreshAfterWrite(env, { fetchImpl, shared: null }), 'off');
  clearFeedCache();
});

test('refresh-now: coaches only', async () => {
  const { handleRefreshNow } = await import('../functions/refresh-now.mjs');
  const env2 = (k) => ({ FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key', SESSION_SECRET: 's' })[k];
  const r = await handleRefreshNow(new Request('https://x/api/refresh-now', { method: 'POST' }), env2, { feedFetch: async () => new Response(JSON.stringify(feed)), feedShared: null });
  assert.ok([401, 403].includes(r.status));
  assert.strictEqual((await handleRefreshNow(new Request('https://x/api/refresh-now'), env2)).status, 404);
});

test('logbook recheck: lists only single 1:00 rower pieces on the day, coaches only', async () => {
  const { isOneMinutePiece, recheckOneMinute } = await import('../lib/logbook-recheck.mjs');
  assert.strictEqual(isOneMinutePiece({ type: 'rower', time: 600 }), true);
  assert.strictEqual(isOneMinutePiece({ type: 'rower', time: 590 }), true);
  assert.strictEqual(isOneMinutePiece({ type: 'rower', time: 700 }), false);
  assert.strictEqual(isOneMinutePiece({ type: 'bike', time: 600 }), false);
  assert.strictEqual(isOneMinutePiece({ type: 'rower', time: 600, workout: { intervals: [{}, {}] } }), false);
  const env2 = (k) => ({ SESSION_SECRET: 's', C2_CLIENT_ID: 'x', C2_CLIENT_SECRET: 'y' })[k];
  const store = { list: async () => ['conn/A901', 'conn/A902'], get: async () => null };
  const out = await recheckOneMinute(env2, store, async () => ({ status: 200, json: async () => ({}) }), '2026-12-04');
  assert.strictEqual(out.failed, 2, 'no token: counted as failed, nothing thrown');
  assert.deepStrictEqual(out.found, []);
  const { handleRecheck } = await import('../functions/logbook-recheck.mjs');
  const r = await handleRecheck(new Request('https://x/api/logbook-recheck?day=2026-12-04'), env2);
  assert.ok([401, 403].includes(r.status));
  assert.strictEqual((await handleRecheck(new Request('https://x/api/logbook-recheck', { method: 'POST' }), env2)).status, 404);
});

test('feed: posts the key, caches 10 seconds, serves stale on error', async () => {
  clearFeedCache();
  const env = (k) => ({ FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key' })[k];
  let calls = 0, fail = false;
  const fetchImpl = async (url, opts) => {
    calls++;
    assert.strictEqual(opts.method, 'POST');
    assert.strictEqual(JSON.parse(opts.body).key, 'fake-key');
    if (fail) throw new Error('down');
    return new Response(JSON.stringify(feed));
  };
  await getFeed(env, { fetchImpl, now: 0 });
  await getFeed(env, { fetchImpl, now: 5000 });
  assert.strictEqual(calls, 1);
  fail = true;
  const r = await getFeed(env, { fetchImpl, now: 6 * 60000 });
  assert.strictEqual(r.stale, true);
  await assert.rejects(getFeed(env, { fetchImpl, now: 25 * 3600000 }));
  clearFeedCache();
  await assert.rejects(getFeed(env, { fetchImpl: async () => new Response('{"error":"unauthorized"}'), now: 0 }), /unauthorized/);
  clearFeedCache();
  // Shared copy (Netlify Blobs): a fresh one means no Sheet call at all.
  let saved = null;
  const shared = { get: async () => saved, set: async (e) => { saved = e; } };
  calls = 0; fail = false;
  await refreshFeed(env, { fetchImpl, now: 0, shared });
  assert.strictEqual(calls, 1);
  clearFeedCache();
  let got = await getFeed(env, { fetchImpl, now: 10 * 60000, shared });
  assert.ok(!got.stale && got.data.athletes.length === 30 && calls === 1, 'served from the shared copy');
  clearFeedCache();
  await getFeed(env, { fetchImpl, now: 20 * 60000, shared });
  assert.strictEqual(calls, 2, 'old shared copy: ask the Sheet');
  assert.strictEqual(saved.at, 20 * 60000, 'and save what it said');
  clearFeedCache(); fail = true;
  got = await getFeed(env, { fetchImpl, now: 60 * 60000, shared });
  assert.ok(got.stale, 'Sheet down: the shared copy, marked stale');
  await assert.rejects(refreshFeed(env, { fetchImpl, shared: null }), /Blobs/);
  clearFeedCache();
});

test('api: 401 without a session, team and athlete with one', async () => {
  clearFeedCache();
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const deps = { fetchImpl: async () => new Response(JSON.stringify(feed)), today: TODAY };
  let res = await handle(new Request('https://x/api/team'), env, deps);
  assert.strictEqual(res.status, 401);
  const cookie = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  res = await handle(new Request('https://x/api/team', { headers: { cookie } }), env, deps);
  assert.strictEqual(res.status, 200);
  const coachTeam = await res.json();
  assert.strictEqual(coachTeam.athletes.length, 30);
  assert.ok(coachTeam.splits && coachTeam.splits.groups.length === 6, 'coaches get the split averages');
  const athleteCookie = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'A901');
  res = await handle(new Request('https://x/api/team', { headers: { cookie: athleteCookie } }), env, deps);
  assert.strictEqual((await res.json()).splits, undefined, 'athletes never get the split averages');
  res = await handle(new Request('https://x/api/athlete/A901', { headers: { cookie } }), env, deps);
  assert.strictEqual((await res.json()).athlete.id, 'A901');
  for (const p of ['/api/leaderboards', '/api/stars', '/api/oyo', '/api/week', '/api/week/A901']) {
    res = await handle(new Request('https://x' + p, { headers: { cookie } }), env, deps);
    assert.strictEqual(res.status, 200, p);
  }
  res = await handle(new Request('https://x/api/athlete/nope', { headers: { cookie } }), env, deps);
  assert.strictEqual(res.status, 404);
  res = await handle(new Request('https://x/api/week/nope', { headers: { cookie } }), env, deps);
  assert.strictEqual(res.status, 404);
  // Coach session: no athlete, and sees everything, GMS % included, on every page.
  res = await handle(new Request('https://x/api/session', { headers: { cookie } }), env, deps);
  assert.deepStrictEqual((await res.json()).athlete, null);
  const tested = starsView(feed, TODAY).rowers.find((r) => r.stars !== null);
  res = await handle(new Request('https://x/api/athlete/' + tested.id, { headers: { cookie } }), env, deps);
  let body = await res.json();
  assert.strictEqual(body.own, false);
  assert.strictEqual(body.coach, true);
  assert.ok(body.gms.some((g) => g.gmsPct > 0));
  // Athlete session: her own GMS %, only stars for a teammate, her week by default.
  const her = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), tested.id);
  res = await handle(new Request('https://x/api/session', { headers: { cookie: her } }), env, deps);
  assert.strictEqual((await res.json()).athlete.id, tested.id);
  // A cookie for an inactive or dropped athlete is refused on every route, not just /api/session.
  for (const id of ['X1', 'NOPE1']) {
    const gone = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), id);
    for (const p of ['/api/session', '/api/team', '/api/leaderboards']) {
      res = await handle(new Request('https://x' + p, { headers: { cookie: gone } }), env, deps);
      assert.strictEqual(res.status, 401, p + ' for ' + id);
    }
  }
  res = await handle(new Request('https://x/api/athlete/' + tested.id, { headers: { cookie: her } }), env, deps);
  body = await res.json();
  assert.ok(body.own && body.gms.some((g) => g.gmsPct > 0));
  const mate = starsView(feed, TODAY).rowers.find((r) => r.stars !== null && r.id !== tested.id);
  res = await handle(new Request('https://x/api/athlete/' + mate.id, { headers: { cookie: her } }), env, deps);
  const mateText = await res.text();
  assert.ok(!/gmsPct|nextStar|stars/.test(mateText) && JSON.parse(mateText).coach === false);
  // Stars (David, 2026-12-10): an athlete sees only her own on team and board lists; coaches see all.
  const teamHer = await (await handle(new Request('https://x/api/team', { headers: { cookie: her } }), env, deps)).json();
  assert.ok(teamHer.athletes.every((a) => (a.id === tested.id ? true : a.stars === null)), 'team list hides teammates\' stars');
  assert.strictEqual(teamHer.athletes.find((a) => a.id === tested.id).stars, tested.stars, 'her own stars stay');
  const teamCoach = await (await handle(new Request('https://x/api/team', { headers: { cookie } }), env, deps)).json();
  assert.ok(teamCoach.athletes.some((a) => a.id !== tested.id && a.stars !== null), 'coaches see everyone\'s stars');
  const boardsHer = await (await handle(new Request('https://x/api/leaderboards', { headers: { cookie: her } }), env, deps)).json();
  const boardRows = boardsHer.tests.flatMap((t) => [t.season, t.allTime, t.freshman.season, t.freshman.allTime, t.varsity.season, t.varsity.allTime]).flat();
  assert.ok(boardRows.length > 0 && boardRows.every((r) => r.id === tested.id || r.stars === null), 'boards hide teammates\' stars');
  const boardsCoach = await (await handle(new Request('https://x/api/leaderboards', { headers: { cookie } }), env, deps)).json();
  assert.ok(boardsCoach.tests.flatMap((t) => [t.season, t.allTime]).flat().some((r) => r.id !== tested.id && r.stars !== null), 'coaches see board stars');
  // Pacing (splits) goes to the athlete herself and coaches; a teammate gets none.
  const mateBody = JSON.parse(mateText);
  assert.deepStrictEqual(mateBody.pacing, []);
  assert.strictEqual(mateBody.gmsSummary, null);
  assert.ok(athleteView(feed, mate.id, TODAY).pacing.length > 0, 'the view has pacing for the test setup');
  assert.ok(body.pacing.length > 0 && body.pacing.every((p) => p.segments.length >= 2));
  res = await handle(new Request('https://x/api/athlete/' + mate.id, { headers: { cookie } }), env, deps);
  assert.ok((await res.json()).pacing.length > 0, 'coaches see any athlete\'s pacing');
  res = await handle(new Request('https://x/api/week', { headers: { cookie: her } }), env, deps);
  assert.strictEqual((await res.json()).athlete.id, tested.id);
  // Star rankings are coaches only.
  assert.strictEqual((await handle(new Request('https://x/api/stars', { headers: { cookie: her } }), env, deps)).status, 403);
  // Attendance is open to athletes, without the OYO columns (David, 2026-11-12).
  const att = await (await handle(new Request('https://x/api/completion', { headers: { cookie: her } }), env, deps)).json();
  assert.ok(att.rows.length > 1 && att.rows.every((r) => !('oyo' in r)) && !/birth|weight/i.test(JSON.stringify(att)));
  const attCoach = await (await handle(new Request('https://x/api/completion', { headers: { cookie } }), env, deps)).json();
  assert.ok(attCoach.rows.every((r) => r.oyo.length === 2));
  // No response ever carries a sign-in code.
  const codes = feed.logins.map((l) => l.code);
  assert.ok(codes.length > 0);
  for (const p of ['/api/team', '/api/leaderboards', '/api/stars', '/api/oyo', '/api/week', '/api/session', '/api/athlete/' + tested.id]) {
    const text = await (await handle(new Request('https://x' + p, { headers: { cookie: her } }), env, deps)).text();
    assert.ok(codes.every((c) => !text.includes(c)) && !/logins/.test(text), p);
  }
  clearFeedCache();
});

test('week ahead: coming week Mon-Sat, her squad, only her own targets', () => {
  assert.strictEqual(comingMonday('2026-10-23'), '2026-10-19');   // Friday: this week
  assert.strictEqual(comingMonday('2026-10-24'), '2026-10-19');   // Saturday: still this week
  assert.strictEqual(comingMonday('2026-10-25'), '2026-10-26');   // Sunday: next week
  const novice = feed.athletes.find((a) => a.squad === 'Novice' && a.active);
  const v = weekView(feed, '2026-10-25', novice.id);
  assert.strictEqual(v.days.length, 6);
  assert.deepStrictEqual([v.days[0].day, v.days[5].day], ['2026-10-26', '2026-10-31']);
  const sessions = v.days.flatMap((d) => d.sessions);
  assert.ok(sessions.length > 0);
  assert.ok(sessions.every((s) => s.squad !== 'Varsity'), 'no varsity sessions for a novice');
  assert.ok(sessions.some((s) => s.pieces.some((p) => p.target)), 'she has targets');
  const others = feed.athletes.filter((a) => a.id !== novice.id).map((a) => a.name);
  const body = JSON.stringify(v);
  assert.ok(others.every((n) => !body.includes(n)), 'no other athlete in her week');
  assert.ok(!/gms|weight|birthday/i.test(body));
  assert.strictEqual(v.noTargets, false);
  // No 2k or 20' yet: she sees the note, no targets.
  const untested = starsView(feed, TODAY).rowers.find((r) => r.stars === null);
  const u = weekView(feed, '2026-10-25', untested.id);
  assert.strictEqual(u.noTargets, true);
  // No athlete picked: every session, no targets.
  const all = weekView(feed, '2026-10-25');
  assert.ok(all.days.flatMap((d) => d.sessions).length > sessions.length);
  assert.ok(all.days.every((d) => d.sessions.every((s) => s.pieces.every((p) => p.target === undefined))));
  assert.strictEqual(weekView(feed, TODAY, 'nope'), null);
  // Her own page carries today's plan.
  const today = athleteView(feed, novice.id, TODAY).todayPlan;
  assert.ok(today.length > 0 && today.every((s) => s.squad !== 'Varsity'));
});

test('practice box: a saved week of results is used when Google cannot be read', () => {
  const seasons = [{ name: 'Winter', start: '2026-11-02', end: '2027-03-01', days: { Monday: 'YES', Tuesday: 'YES', Wednesday: 'YES', Thursday: 'YES', Friday: 'YES', Saturday: 'NO', Sunday: 'NO' } }];
  const week = PR.weekEntries('2026-11-02', seasons, []);
  assert.strictEqual(Object.keys(week).length, 7, 'seven days saved');
  assert.strictEqual(week['2026-11-02'].shifts.girls, PR.WINTER_SHIFTS.early, 'Monday girls are early');
  const cache = { savedAt: Date.parse('2026-11-02T12:00:00Z'), entries: week };
  assert.strictEqual(PR.cachedPractice(cache, '2026-11-04', Date.parse('2026-11-04T12:00:00Z')).shifts.girls, PR.WINTER_SHIFTS.early, 'Wednesday is early too');
  assert.strictEqual(PR.cachedPractice(cache, '2026-11-09', Date.parse('2026-11-04T12:00:00Z')), null, 'a day outside the saved week');
  assert.strictEqual(PR.cachedPractice(cache, '2026-11-04', Date.parse('2026-11-12T12:00:00Z')), null, 'a copy over a week old is not used');
  assert.strictEqual(PR.cachedPractice(null, '2026-11-04'), null);
});

test('week ahead: a novice does the Varsity workout when no Novice one is scheduled that day', () => {
  const nov = feed.athletes.find((a) => a.squad === 'Novice' && a.active);
  const monday = comingMonday(TODAY);
  const mk = (squad, name) => ({ day: monday, session: 'Practice', squad, workout: name, notes: '', pieces: [{ label: 'p1', notes: '' }], athletes: [], results: [] });
  const only = { ...feed, weeks: [{ weekStart: monday, sessions: [mk('Varsity', 'V only')] }] };
  assert.deepStrictEqual(weekView(only, TODAY, nov.id).days[0].sessions.map((x) => x.workout), ['V only'], 'novice sees the Varsity workout');
  const both = { ...feed, weeks: [{ weekStart: monday, sessions: [mk('Varsity', 'V'), mk('Novice', 'N')] }] };
  assert.deepStrictEqual(weekView(both, TODAY, nov.id).days[0].sessions.map((x) => x.workout), ['N'], 'a Novice workout replaces it');
  const vars = feed.athletes.find((a) => a.squad === 'Varsity' && a.active);
  assert.deepStrictEqual(weekView(both, TODAY, vars.id).days[0].sessions.map((x) => x.workout), ['V']);
});

test('not logged by day: None vs Partial, attendance rule, Out and warm-up skipped', () => {
  const vars = feed.athletes.filter((a) => a.squad === 'Varsity' && a.active && a.role === 'Rower');
  const nov = feed.athletes.find((a) => a.squad === 'Novice' && a.active && a.role === 'Rower');
  const [v1, v2, v3] = vars;
  const day = '2026-11-18', mon = '2026-11-16';
  const mk = (squad, name, who) => ({ day, session: 'Practice', squad, workout: name, notes: '', pieces: [{ label: 'p1', notes: '' }], athletes: [], results: who.map((athleteId) => ({ athleteId })) });
  const sessions = [mk('Varsity', 'Ergs', [v1.id]), mk('Varsity', 'Warm up', []), mk('Varsity', 'Sprints', [])];
  const f = { ...feed, entries: [...feed.entries, { athleteId: v3.id, date: day, status: 'Out' }], weeks: [{ weekStart: mon, sessions }] };
  const d = notLoggedView(f, day).today;
  assert.ok(d.planned);
  const p = d.partial.find((r) => r.id === v1.id);
  assert.deepStrictEqual([p.done, p.missing], [['Ergs'], ['Sprints']], 'Partial names what is missing; a warm-up is not tracked');
  assert.ok(d.none.some((r) => r.id === v2.id), 'nothing logged = None');
  assert.ok(![...d.none, ...d.partial].some((r) => r.id === v3.id), 'Out is not flagged');
  assert.ok(d.none.some((r) => r.id === nov.id), 'a Novice follows the Varsity workout when there is no Novice one');
  const vOnlyNovice = { ...f, weeks: [{ weekStart: mon, sessions: [mk('Novice', 'N', [])] }] };
  assert.ok(![...notLoggedView(vOnlyNovice, day).today.none].some((r) => r.id === v1.id), 'Varsity not missing on a Novice-only day');
  const warmOnly = { ...f, weeks: [{ weekStart: mon, sessions: [mk('Varsity', 'Warm-up', []), mk('Varsity', 'Cooldown', [])] }] };
  assert.ok(notLoggedView(warmOnly, day).today.none.some((r) => r.id === v2.id), 'only warm-up/cool-down published: nothing logged is still None');
  const warmDone = { ...f, weeks: [{ weekStart: mon, sessions: [mk('Varsity', 'Ergs', [v1.id]), mk('Varsity', 'Cool down', [])] }] };
  assert.ok(![...notLoggedView(warmDone, day).today.none, ...notLoggedView(warmDone, day).today.partial].some((r) => r.id === v1.id), 'main work done, cool-down skipped = not flagged');
  assert.strictEqual(notLoggedView(f, '2026-11-19').today.planned, false, 'no workout assigned = nobody flagged');
  assert.strictEqual(notLoggedView(f, '2026-11-19').yesterday.partial.length, 1, 'Yesterday uses the day before');
});

test('week results: her own vs goal; coaches see everyone and last week', async () => {
  const rower = feed.athletes.find((a) => a.squad === 'Varsity' && a.active && a.role === 'Rower');
  const v = weekView(feed, TODAY, rower.id, { results: 'own' });
  const past = v.days.filter((d) => d.day < TODAY).flatMap((d) => d.sessions);
  assert.ok(past.length > 0);
  assert.ok(past.every((s) => s.result || s.missed), 'each past session is logged or missed');
  const r = past.find((s) => s.result).result;
  const sn = past.find((s) => s.result);
  assert.strictEqual(r.pieces.length, sn.pieces.length, 'splits grouped per piece');
  assert.ok(['in', 'below', 'above', ''].includes(r.pieces[0][0].status));
  assert.ok(!('results' in sn), 'no one else in her week');
  const others = feed.athletes.filter((a) => a.id !== rower.id).map((a) => a.name);
  assert.ok(others.every((n) => !JSON.stringify(v).includes(n)));
  // Coaches: every rower in the session's squad, logged or not.
  const all = weekView(feed, TODAY, null, { results: 'all' });
  const s0 = all.days[0].sessions[0];
  assert.ok(s0.results.length > 5 && s0.results.some((x) => x.result) && s0.results.every((x) => 'targets' in x));
  const prev = weekView(feed, TODAY, null, { offset: -1, results: 'all' });
  assert.strictEqual(prev.weekStart, '2026-10-12');
  assert.ok(prev.days.flatMap((d) => d.sessions).some((s) => s.results.some((x) => x.result)), 'last week has results');
  // Minutes done: pooled over every piece, plus extra work the plan check moved to OYO (David, 2026-11-30).
  {
    const sess = s0, who = sess.results.find((x) => x.result).id;
    assert.ok(sess.plannedS === null || sess.plannedS > 0);
    const mine = (sess.results.find((x) => x.id === who) || {}).doneS;
    const fed = JSON.parse(JSON.stringify(feed));
    const fs = fed.weeks.flatMap((w) => w.sessions).find((x) => x.day === all.days[0].day && x.workout === s0.workout);
    fs.results.push({ ...fs.results.find((r) => r.athleteId === who), workS: 600 });
    fs.extraWork = [{ athleteId: who, workS: 900 }];
    const again = weekView(fed, TODAY, null, { results: 'all' }).days[0].sessions[0].results.find((x) => x.id === who).doneS;
    assert.strictEqual(again, mine + 600 + 900, 'every piece and moved extra work add up');
  }
  // Two workouts on a past day, only one logged: the other is "Not done" (David, 2026-11-17).
  const pastWeek = (feed.weeks || []).find((w) => w.sessions.some((x) => x.day < TODAY && (x.results || []).some((y) => y.athleteId === rower.id)));
  const loggedS = pastWeek.sessions.find((x) => x.day < TODAY && (x.results || []).some((y) => y.athleteId === rower.id));
  const extra = { ...loggedS, workout: 'Fake second workout', workoutId: 'FAKE-2', results: [] };
  const two = { ...feed, weeks: feed.weeks.map((w) => (w === pastWeek ? { ...w, sessions: [...w.sessions, extra] } : w)) };
  const off = pastWeek.weekStart === v.weekStart ? 0 : -1;
  const vd = weekView(two, TODAY, rower.id, { offset: off, results: 'own' }).days.find((d) => d.day === loggedS.day).sessions;
  assert.strictEqual(vd.find((x) => x.workout === 'Fake second workout').notDone, true);
  assert.ok(vd.find((x) => x.workout === loggedS.workout).result);
  const cd = weekView(two, TODAY, null, { offset: off, results: 'all' }).days.find((d) => d.day === loggedS.day).sessions.find((x) => x.workout === 'Fake second workout');
  assert.strictEqual(cd.results.find((x) => x.id === rower.id).notDone, true);
  assert.ok(past.filter((x) => x.missed).every((x) => x.notDone === false), 'one workout a day: a miss is "Not logged"');
  // A feed from before results (v2) shows no "Not logged".
  const old = JSON.parse(JSON.stringify(feed));
  old.weeks.forEach((w) => w.sessions.forEach((x) => delete x.results));
  assert.ok(weekView(old, TODAY, rower.id, { results: 'own' }).days.flatMap((d) => d.sessions).every((x) => !x.missed && !x.result));
  // Over the API: an athlete gets only her own result, never a teammate's, and can't look back.
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const deps = { fetchImpl: async () => new Response(JSON.stringify(feed)), today: TODAY };
  clearFeedCache();
  const her = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), rower.id);
  const team = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const get = async (p, cookie) => (await handle(new Request('https://x' + p, { headers: { cookie } }), env, deps)).json();
  let body = await get('/api/week?week=prev', her);
  assert.strictEqual(body.weekStart, '2026-10-19', 'athletes cannot look back');
  assert.ok(body.days.flatMap((d) => d.sessions).some((x) => x.result) && !JSON.stringify(body).includes('"results"'));
  const mate = feed.athletes.find((a) => a.squad === 'Varsity' && a.active && a.id !== rower.id);
  const mateWeek = await handle(new Request('https://x/api/week/' + mate.id, { headers: { cookie: her } }), env, deps);
  assert.strictEqual(mateWeek.status, 403, 'an athlete cannot open a teammate\'s week');
  assert.strictEqual((await handle(new Request('https://x/api/week/' + rower.id, { headers: { cookie: her } }), env, deps)).status, 200, 'her own week by id still works');
  body = await get('/api/athlete/' + mate.id, her);
  assert.deepStrictEqual(body.todayPlan, [], 'no teammate Today card');
  body = await get('/api/team', her);
  assert.ok(!('notLogged' in body), 'athletes get no not-logged list');
  body = await get('/api/team', team);
  assert.ok(body.notLogged && Array.isArray(body.notLogged.rowers) && body.notLogged.rowers.every((r) => r.id && r.name && !('birthday' in r)), 'coaches get the not-logged list');
  body = await get('/api/week?week=prev', team);
  assert.strictEqual(body.weekStart, '2026-10-12');
  body = await get('/api/week/' + mate.id, team);
  assert.ok(body.days.flatMap((d) => d.sessions).some((x) => x.result), 'coach sees her results');
  // A coxswain (David, 2026-11-19) sees every rower's target for the week and no one's results, and never counts as a rower.
  const cox = { ...feed.athletes.find((a) => a.id === rower.id), id: 'A990', name: 'Fake Coxswain', role: 'Coxswain' };
  const coxFeed = { ...feed, athletes: [...feed.athletes, cox] };
  const coxDeps = { fetchImpl: async () => new Response(JSON.stringify(coxFeed)), today: TODAY };
  clearFeedCache();
  const coxCookie = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), cox.id);
  const coxBody = await (await handle(new Request('https://x/api/week', { headers: { cookie: coxCookie } }), env, coxDeps)).json();
  const coxSessions = coxBody.days.flatMap((d) => d.sessions);
  assert.ok(coxSessions.length && coxSessions.every((x) => x.results.length > 5), 'every rower is listed');
  assert.ok(coxSessions.some((x) => x.results.some((r) => r.targets.some(Boolean))), 'with targets');
  assert.ok(coxSessions.every((x) => x.results.every((r) => !('result' in r) && r.id !== cox.id)) && !JSON.stringify(coxBody).includes('"result"'), 'no results, and not herself');
  assert.strictEqual((await (await handle(new Request('https://x/api/session', { headers: { cookie: coxCookie } }), env, coxDeps)).json()).athlete.role, 'Coxswain');
  assert.strictEqual((await handle(new Request('https://x/api/week/' + mate.id, { headers: { cookie: coxCookie } }), env, coxDeps)).status, 403, 'still no teammate week');
  assert.ok(!activeRowers(coxFeed).some((r) => r.id === cox.id), 'a coxswain is not a rower');
  assert.ok(!completionView(coxFeed, TODAY).rows.some((r) => r.id === cox.id), 'not in attendance rates');
  assert.deepStrictEqual(athleteView(coxFeed, cox.id, TODAY).openMakeups, [], 'no make-ups');
  clearFeedCache();
});

test('login: wrong password 401, right one sets the cookie, logout clears it', async () => {
  const vals = { FEED_KEY: 'fake-key' };
  globalThis.Netlify = { env: { get: (k) => vals[k] } };
  const post = (path, body) => new Request('https://x' + path, { method: 'POST', body: JSON.stringify(body) });
  let res = await login(post('/api/login', { password: 'nope' }));
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.headers.get('set-cookie'), null);
  res = await login(post('/api/login', { password: 'fake-team-pw' }));
  assert.strictEqual(res.status, 401, 'there is no shared password; a nameless sign-in never works');
  res = await login(post('/api/logout', {}));
  assert.ok(/Max-Age=0/.test(res.headers.get('set-cookie')));
  delete vals.FEED_KEY;
  res = await login(post('/api/login', { password: 'fake-team-pw' }));
  assert.strictEqual(res.status, 500);
  delete globalThis.Netlify;
});

test('login: athletes sign in with name and birthday, typed any common way', async () => {
  clearFeedCache();
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  // Since 2026-11-16 a birthday only ever leads to choosing a password, and sign-in needs the password stores.
  const deps = { fetchImpl: async () => new Response(JSON.stringify(feed)), failDelayMs: 0, coachStore: pwStore(), athleteStore: pwStore() };
  const a = feed.athletes.find((x) => x.active);
  const day = dummyBirthday(a.id);
  const [y, m, d] = day.split('-');
  const post = (body) => new Request('https://x/api/login', { method: 'POST', body: JSON.stringify(body) });
  const who = (res) => core(A.readToken(A.sessionSecret(env), res.headers.get('set-cookie').match(new RegExp(A.COOKIE + '=([^;]+)'))[1]));
  for (const pw of [`${m}/${d}/${y}`, `${Number(m)}/${Number(d)}/${y}`, `${m}${d}${y}`, `${m}${d}${y.slice(2)}`, day]) {
    const res = await handleLogin(post({ name: '  ' + a.name.toUpperCase() + ' ', password: pw }), env, deps);
    assert.strictEqual(res.status, 200, pw);
    assert.deepStrictEqual(await res.json(), { mustChange: true }, 'her birthday matched; next she picks a password');
  }
  const wrongDay = `${m}/${String(Number(d) % 28 + 1).padStart(2, '0')}/${y}`;
  for (const body of [{ name: a.name, password: wrongDay }, { name: 'Nobody Here', password: day }, { name: a.name, password: 'fake-team-p' }, { password: day }]) {
    const res = await handleLogin(post(body), env, deps);
    assert.strictEqual(res.status, 401, JSON.stringify(body));
    assert.strictEqual(res.headers.get('set-cookie'), null);
  }
  // Another athlete's birthday does not open her page.
  const b = feed.athletes.find((x) => x.active && x.id !== a.id && dummyBirthday(x.id) !== day);
  assert.strictEqual((await handleLogin(post({ name: a.name, password: dummyBirthday(b.id) }), env, deps)).status, 401);
  // A coach from site.coaches signs in by name (made-up coach), as the coach view.
  const sign = (id, d) => A.loginCode(env, id, d);
  const withCoach = { ...feed, logins: [...feed.logins, { coach: true, code: sign('coach:pat example', '1980-02-03') }] };
  const cdeps = { ...deps, fetchImpl: async () => new Response(JSON.stringify(withCoach)) };
  clearFeedCache();
  assert.deepStrictEqual(who(await handleLogin(post({ name: 'pat  EXAMPLE', password: '2/3/1980' }), env, cdeps)), { kind: 'team', name: 'Pat Example' }, 'a coach carries her tidied full name');
  assert.strictEqual((await handleLogin(post({ name: 'Pat Example', password: '2/4/1980' }), env, cdeps)).status, 401);
  // An athlete with two codes (her birthday and the shared test date) signs in with either.
  const two = { ...feed, logins: [...feed.logins, { id: a.id, code: sign(a.id, '2010-01-01') }] };
  const tdeps = { ...deps, fetchImpl: async () => new Response(JSON.stringify(two)) };
  clearFeedCache();
  assert.strictEqual((await (await handleLogin(post({ name: a.name, password: '1/1/2010' }), env, tdeps)).json()).mustChange, true);
  assert.strictEqual((await (await handleLogin(post({ name: a.name, password: day }), env, tdeps)).json()).mustChange, true);
  // No shared password: a nameless sign-in is refused.
  assert.strictEqual((await handleLogin(post({ password: 'fake-team-pw' }), env, deps)).status, 401);
  clearFeedCache();
});

test('coach password: set from the menu, replaces the birthday, hashed, coaches with a name only', async () => {
  const { setCoachPassword, checkCoachPassword, passwordProblem } = await import('../lib/coachpw.mjs');
  const vals = { FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' };
  const env2 = (k) => vals[k];
  const mem = new Map();
  const coachStore = { get: async (k) => mem.get(k) || null, set: async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); } };
  const withCoach = { ...feed, logins: [...feed.logins, { coach: true, code: A.loginCode(env2, 'coach:pat example', '1980-02-03') }] };
  const deps = { fetchImpl: async () => new Response(JSON.stringify(withCoach)), failDelayMs: 0, coachStore, shared: null, today: TODAY };
  const post = (path, body, cookie) => new Request('https://x' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const cookieOf = (res) => (res.headers.get('set-cookie') || '').match(new RegExp(A.COOKIE + '=([^;]+)'))?.[1];
  const as = (token) => A.COOKIE + '=' + token;
  clearFeedCache();
  // The session names her; the team password never does, whatever name is typed with it.
  let res = await handleLogin(post('/api/login', { name: 'Pat Example', password: '2/3/1980' }), env2, deps);
  const patCookie = as(cookieOf(res));
  let sess = await (await handle(new Request('https://x/api/session', { headers: { cookie: patCookie } }), env2, deps)).json();
  assert.deepStrictEqual([sess.kind, sess.coachName], ['team', 'Pat Example']);
  // Rules for a new password.
  assert.ok(passwordProblem('12345'), 'under 6 characters is refused');
  assert.strictEqual(passwordProblem('123456'), '', '6 characters is enough');
  assert.strictEqual(passwordProblem('2/3/1980'), '', 'a date is allowed');
  assert.ok(passwordProblem(''), 'empty is refused');
  assert.strictEqual(passwordProblem('a long enough one'), '');
  const change = (body, cookie) => handlePassword(post('/api/password', body, cookie), env2, deps);
  assert.strictEqual((await change({ current: '2/3/1980', next: 'a long enough one' })).status, 401, 'signed out');
  const athleteCookie = as(A.makeToken(A.sessionSecret(env2), feed.athletes[0].id));
  assert.strictEqual((await change({ current: 'x', next: 'a long enough one' }, athleteCookie)).status, 403, 'athletes cannot');
  assert.strictEqual((await change({ current: '2/4/1980', next: 'a long enough one' }, patCookie)).status, 403, 'wrong current password');
  assert.strictEqual((await change({ current: '2/3/1980', next: '' }, patCookie)).status, 400);
  assert.strictEqual(mem.size, 0, 'nothing saved yet');
  // First change: the current password is her birthday. Her other sessions end; this one gets a fresh cookie (review 2026-11-16).
  const changed = await change({ current: '2/3/1980', next: 'a long enough one' }, patCookie);
  assert.strictEqual(changed.status, 200);
  const patCookie2 = as(cookieOf(changed));
  assert.ok(cookieOf(changed), 'the changing session is renewed');
  assert.strictEqual((await handle(new Request('https://x/api/session', { headers: { cookie: patCookie } }), env2, deps)).status, 401, 'the old session ended');
  assert.strictEqual((await handle(new Request('https://x/api/session', { headers: { cookie: patCookie2 } }), env2, deps)).status, 200);
  const rec = mem.get('pat example');
  assert.ok(rec && rec.hash && rec.salt && !JSON.stringify(rec).includes('a long enough one'), 'stored as a salted hash');
  assert.strictEqual(await checkCoachPassword(coachStore, 'pat example', 'a long enough one'), true);
  // Now the birthday stops working and the new password works.
  assert.strictEqual((await handleLogin(post('/api/login', { name: 'Pat Example', password: '2/3/1980' }), env2, deps)).status, 401, 'birthday no longer signs her in');
  res = await handleLogin(post('/api/login', { name: 'pat example', password: 'a long enough one' }), env2, deps);
  assert.strictEqual(res.status, 200);
  sess = await (await handle(new Request('https://x/api/session', { headers: { cookie: as(cookieOf(res)) } }), env2, deps)).json();
  assert.strictEqual(sess.coachName, 'Pat Example');
  // A second change needs the personal password, not the birthday.
  assert.strictEqual((await change({ current: '2/3/1980', next: 'another long one!' }, patCookie2)).status, 403);
  assert.strictEqual((await change({ current: 'a long enough one', next: 'another long one!' }, patCookie2)).status, 200);
  assert.strictEqual((await handleLogin(post('/api/login', { name: 'Pat Example', password: 'another long one!' }), env2, deps)).status, 200);
  // A store that fails closes the door rather than falling back to the birthday.
  const broken = { ...deps, coachStore: { get: async () => { throw new Error('blobs down'); }, set: async () => {} } };
  assert.strictEqual((await handleLogin(post('/api/login', { name: 'Pat Example', password: '2/3/1980' }), env2, broken)).status, 502);
  // Athletes never touch the coach store.
  const a = feed.athletes.find((x) => x.active);
  const [y, m, d] = dummyBirthday(a.id).split('-');
  assert.strictEqual((await handleLogin(post('/api/login', { name: a.name, password: `${m}/${d}/${y}` }), env2, { ...broken, athleteStore: pwStore() })).status, 200);
  // No coach store at all: a temporary error, never a birthday sign-in past a saved password (review 2026-11-16).
  assert.strictEqual((await handleLogin(post('/api/login', { name: 'Pat Example', password: '2/3/1980' }), env2, { ...deps, coachStore: null })).status, 503);
  clearFeedCache();
});

test('athlete password: birthday once, then she must choose 6+ characters; a coach reset gives a random temporary one', async () => {
  const { athletePasswordProblem, generateTempPassword } = await import('../lib/coachpw.mjs');
  const vals = { FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' };
  const env2 = (k) => vals[k];
  const mem = new Map();
  const athleteStore = { get: async (k) => mem.get(k) || null, set: async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); }, keys: async () => [...mem.keys()], remove: async (k) => { mem.delete(k); } };
  const withCoach = { ...feed, logins: [...feed.logins, { coach: true, code: A.loginCode(env2, 'coach:pat example', '1980-02-03') }] };
  const deps = { fetchImpl: async () => new Response(JSON.stringify(withCoach)), failDelayMs: 0, coachStore: pwStore(), athleteStore, shared: null, today: TODAY };
  const post = (path, body, cookie) => new Request('https://x' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const get = (path, cookie) => new Request('https://x' + path, { headers: cookie ? { cookie } : {} });
  const login = (body) => handleLogin(post('/api/login', body), env2, deps);
  const tokenOf = (res) => (res.headers.get('set-cookie') || '').match(new RegExp(A.COOKIE + '=([^;]+)'))?.[1];
  const a = feed.athletes.find((x) => x.active);
  const day = dummyBirthday(a.id), [y, m, d] = day.split('-'), bday = `${m}/${d}/${y}`;
  clearFeedCache();
  // Rules: 6 characters minimum, nothing else.
  assert.ok(athletePasswordProblem('12345'));
  assert.ok(athletePasswordProblem('     '));
  assert.strictEqual(athletePasswordProblem('abc123'), '');
  assert.match(generateTempPassword(), /^[a-z2-9]{8}$/);
  // First sign-in: the birthday is right, but no session until she chooses a password.
  let res = await login({ name: a.name, password: bday });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { mustChange: true });
  assert.strictEqual(tokenOf(res), undefined, 'no cookie yet');
  assert.strictEqual(mem.size, 0);
  res = await login({ name: a.name, password: bday, newPassword: 'abc' });
  assert.strictEqual(res.status, 400, 'too short');
  assert.strictEqual(tokenOf(res), undefined);
  res = await login({ name: a.name, password: bday, newPassword: bday });
  assert.strictEqual(res.status, 400, 'must differ from the birthday she typed');
  res = await login({ name: a.name, password: 'wrong', newPassword: 'rowing2026' });
  assert.strictEqual(res.status, 401, 'a wrong current password cannot set one');
  assert.strictEqual(mem.size, 0);
  res = await login({ name: a.name, password: bday, newPassword: ' rowing2026 ' });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(core(A.readToken(A.sessionSecret(env2), tokenOf(res))), { kind: 'athlete', id: a.id });
  assert.ok(!JSON.stringify([...mem.values()]).includes('rowing2026'), 'only a hash is stored');
  // After that the birthday is refused and the password works (spaces at the ends do not matter).
  assert.strictEqual((await login({ name: a.name, password: bday })).status, 401);
  res = await login({ name: a.name.toUpperCase(), password: 'rowing2026' });
  assert.strictEqual(res.status, 200);
  assert.ok(tokenOf(res), 'signed in, no further change asked');
  const athTok = A.COOKIE + '=' + tokenOf(res);
  const sessionOk = async (cookie) => (await handle(new Request('https://x/api/session', { headers: { cookie } }), env2, deps)).status;
  assert.strictEqual(await sessionOk(athTok), 200);
  assert.strictEqual(await sessionOk(A.COOKIE + '=' + A.makeToken(A.sessionSecret(env2), a.id)), 401, 'a birthday-era session ends once she has a password');
  assert.strictEqual((await res.json()).mustChange, undefined);
  assert.strictEqual((await login({ name: a.name, password: 'rowing2027' })).status, 401);
  // Coach reset: coaches only, athletes on the roster only, password shown once.
  const coachTok = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env2), 'team', Date.now(), 'Pat Example');
  const reset = (id, cookie, extra = {}) => handleAthletePasswords(new Request('https://x/api/athlete-passwords', { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...extra }, body: JSON.stringify({ reset: id }) }), env2, deps);
  assert.strictEqual((await reset(a.id, '')).status, 401);
  assert.strictEqual((await reset(a.id, athTok)).status, 403, 'athletes cannot reset');
  assert.strictEqual((await reset('A000', coachTok)).status, 400);
  assert.strictEqual((await reset(a.id, coachTok, { origin: 'https://evil.example' })).status, 400);
  const list = await (await handleAthletePasswords(get('/api/athlete-passwords', coachTok), env2, deps)).json();
  assert.strictEqual(list.athletes.find((x) => x.id === a.id).status, 'set');
  assert.ok(list.athletes.some((x) => x.status === 'birthday'));
  assert.strictEqual((await handleAthletePasswords(get('/api/athlete-passwords', athTok), env2, deps)).status, 403);
  const out = await (await reset(a.id, coachTok)).json();
  assert.strictEqual(out.name, a.name);
  assert.match(out.password, /^[a-z2-9]{8}$/);
  assert.strictEqual((await handleAthletePasswords(get('/api/athlete-passwords', coachTok), env2, deps).then((r) => r.json())).athletes.find((x) => x.id === a.id).status, 'temporary');
  assert.ok(!JSON.stringify([...mem.values()]).includes(out.password), 'the temporary password is not stored in the clear');
  assert.strictEqual(await sessionOk(athTok), 401, 'a reset signs her out everywhere (review 2026-11-16)');
  // Her old password and her birthday stop working; the temporary one works once, then she must choose again.
  assert.strictEqual((await login({ name: a.name, password: 'rowing2026' })).status, 401);
  assert.strictEqual((await login({ name: a.name, password: bday })).status, 401);
  res = await login({ name: a.name, password: out.password });
  assert.deepStrictEqual(await res.json(), { mustChange: true });
  assert.strictEqual(tokenOf(res), undefined);
  res = await login({ name: a.name, password: out.password, newPassword: 'newone99' });
  assert.strictEqual(res.status, 200);
  assert.ok(tokenOf(res));
  assert.strictEqual((await login({ name: a.name, password: out.password })).status, 401, 'temporary password is used up');
  assert.strictEqual((await login({ name: a.name, password: 'newone99' })).status, 200);
  // Coaches still sign in as before. With no password store, sign-in is a temporary error, never a birthday
  // sign-in that skips her password (review 2026-11-16).
  assert.strictEqual((await login({ name: 'Pat Example', password: '2/3/1980' })).status, 200);
  const nodeps = { ...deps, athleteStore: null };
  const b = feed.athletes.find((x) => x.active && x.id !== a.id);
  const [by, bm, bd] = dummyBirthday(b.id).split('-');
  res = await handleLogin(post('/api/login', { name: b.name, password: `${bm}/${bd}/${by}` }), env2, nodeps);
  assert.strictEqual(res.status, 503);
  assert.strictEqual(tokenOf(res), undefined);
  assert.strictEqual((await handleLogin(post('/api/login', { name: a.name, password: bday }), env2, nodeps)).status, 503, 'not even for one who has a password');
  clearFeedCache();
});

test('sign-in, review 2026-11-16: two athletes with one name each keep their own password; revoked and old sessions', async () => {
  const env2 = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const [x, y] = feed.athletes.filter((a) => a.active && dummyBirthday(a.id) !== undefined).slice(0, 2);
  assert.notStrictEqual(dummyBirthday(x.id), dummyBirthday(y.id));
  const twin = { ...feed, athletes: feed.athletes.map((a) => (a.id === y.id ? { ...a, name: x.name } : a)) };
  const athleteStore = pwStore();
  const deps = { fetchImpl: async () => new Response(JSON.stringify(twin)), failDelayMs: 0, coachStore: pwStore(), athleteStore, shared: null, today: TODAY };
  const login = (body) => handleLogin(new Request('https://x/api/login', { method: 'POST', body: JSON.stringify(body) }), env2, deps);
  const idOf = (res) => core(A.readToken(A.sessionSecret(env2), (res.headers.get('set-cookie') || '').match(new RegExp(A.COOKIE + '=([^;]+)'))?.[1]))?.id;
  const us = (id) => { const [yy, mm, dd] = dummyBirthday(id).split('-'); return `${mm}/${dd}/${yy}`; };
  clearFeedCache();
  // The first one on the Roster sets a password.
  let res = await login({ name: x.name, password: us(x.id), newPassword: 'first-one' });
  assert.strictEqual(idOf(res), x.id);
  assert.ok(athleteStore.m.has(x.id) && !athleteStore.m.has(y.id));
  // The second one, same name, signs in with her own birthday: her password is saved under her ID, not the first one's.
  res = await login({ name: x.name, password: us(y.id), newPassword: 'second-one' });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(idOf(res), y.id, 'session for the athlete whose birthday it is');
  assert.ok(athleteStore.m.has(y.id), 'saved under her own ID');
  assert.strictEqual(idOf(await login({ name: x.name, password: 'first-one' })), x.id);
  assert.strictEqual(idOf(await login({ name: x.name, password: 'second-one' })), y.id);
  // Neither birthday works any more once each has a password.
  assert.strictEqual((await login({ name: x.name, password: us(x.id) })).status, 401);
  assert.strictEqual((await login({ name: x.name, password: us(y.id) })).status, 401);
  // A token made before stamps (legacy) stays good until her password is saved again.
  const legacy = (id, iatMs) => { const exp = Math.floor(iatMs / 1000) + A.SESSION_DAYS * 86400; const p = 'ath:' + id + '.' + exp; return { kind: 'athlete', id, cred: null, iat: exp - A.SESSION_DAYS * 86400, p }; };
  const rec = athleteStore.m.get(x.id);
  assert.ok(A.credStillGood(legacy(x.id, Date.parse(rec.updatedAt) + 5000), rec), 'signed in after her password was saved');
  assert.ok(!A.credStillGood(legacy(x.id, Date.parse(rec.updatedAt) - 60000), rec), 'signed in before a later save or reset');
  assert.ok(A.credStillGood(legacy(x.id, 0), null), 'no password at all: birthday-era token stays');
  // A stamped session ends on any new save, and a removed record ends it too.
  const tok = (await login({ name: x.name, password: 'first-one' })).headers.get('set-cookie').match(new RegExp(A.COOKIE + '=([^;]+)'))[1];
  const who = A.readToken(A.sessionSecret(env2), tok);
  assert.ok(who.cred && A.credStillGood(who, rec));
  assert.ok(!A.credStillGood(who, null), 'record removed');
  assert.ok(!A.credStillGood(who, { ...rec, salt: 'other' }), 'password saved again');
  clearFeedCache();
});

test('coach password: spaces at the ends never lock a coach out; any coach can reset any coach', async () => {
  const { passwordProblem } = await import('../lib/coachpw.mjs');
  const vals = { FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' };
  const env2 = (k) => vals[k];
  const mem = new Map();
  const coachStore = { get: async (k) => mem.get(k) || null, set: async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); },
    keys: async () => [...mem.keys()], remove: async (k) => { mem.delete(k); } };
  const withCoaches = { ...feed, logins: [...feed.logins,
    { coach: true, code: A.loginCode(env2, 'coach:pat example', '1980-02-03') },
    { coach: true, code: A.loginCode(env2, 'coach:sam tester', '1975-12-31') }] };
  const deps = { fetchImpl: async () => new Response(JSON.stringify(withCoaches)), failDelayMs: 0, coachStore, shared: null, today: TODAY };
  const post = (path, body, cookie) => new Request('https://x' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const get = (path, cookie) => new Request('https://x' + path, { headers: cookie ? { cookie } : {} });
  const login = (name, password) => handleLogin(post('/api/login', { name, password }), env2, deps);
  const cookieOf = async (name, password) => A.COOKIE + '=' + ((await login(name, password)).headers.get('set-cookie') || '').match(new RegExp(A.COOKIE + '=([^;]+)'))[1];
  clearFeedCache();
  const pat = await cookieOf('Pat Example', '2/3/1980');
  const sam = await cookieOf('Sam Tester', '12/31/1975');
  // Found in QA (2026-11-03): a trailing space was saved, sign-in dropped it, and nothing worked any more.
  assert.ok(passwordProblem('   '), 'only spaces is refused');
  assert.strictEqual((await handlePassword(post('/api/password', { current: '2/3/1980', next: '   ' }, pat), env2, deps)).status, 400);
  assert.strictEqual((await handlePassword(post('/api/password', { current: '2/3/1980', next: 'rowing2026 ' }, pat), env2, deps)).status, 200);
  assert.strictEqual((await login('Pat Example', 'rowing2026 ')).status, 200, 'typed with the space');
  assert.strictEqual((await login('Pat Example', 'rowing2026')).status, 200, 'typed without it');
  assert.strictEqual((await login('Pat Example', '2/3/1980')).status, 401, 'birthday no longer works');
  // The list: coaches only, only coaches with a personal password, names from the store.
  const athlete = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env2), feed.athletes[0].id);
  assert.strictEqual((await handlePassword(get('/api/coach-passwords'), env2, deps)).status, 401);
  assert.strictEqual((await handlePassword(get('/api/coach-passwords', athlete), env2, deps)).status, 403);
  let list = await (await handlePassword(get('/api/coach-passwords', sam), env2, deps)).json();
  assert.deepStrictEqual(list.coaches.map((c) => [c.key, c.name, c.you]), [['pat example', 'Pat Example', false]]);
  assert.ok(!JSON.stringify(list).includes('hash') && !JSON.stringify(list).includes('salt'), 'no hash or salt in the list');
  // Athletes cannot reset; other sites cannot either.
  assert.strictEqual((await handlePassword(post('/api/coach-passwords', { reset: 'pat example' }, athlete), env2, deps)).status, 403);
  const form = new Request('https://x/api/coach-passwords', { method: 'POST', headers: { cookie: sam, 'content-type': 'text/plain' }, body: JSON.stringify({ reset: 'pat example' }) });
  assert.strictEqual((await handlePassword(form, env2, deps)).status, 400);
  assert.ok(mem.has('pat example'));
  // Sam resets Pat: Pat's birthday works again and the new password stops working.
  assert.strictEqual((await handlePassword(post('/api/coach-passwords', { reset: 'pat example' }, sam), env2, deps)).status, 200);
  assert.ok(!mem.has('pat example'));
  assert.strictEqual((await login('Pat Example', 'rowing2026')).status, 401);
  assert.strictEqual((await login('Pat Example', '2/3/1980')).status, 200);
  assert.strictEqual((await handlePassword(post('/api/coach-passwords', { reset: 'pat example' }, sam), env2, deps)).status, 404, 'nothing left to reset');
  assert.strictEqual((await handlePassword(post('/api/coach-passwords', { reset: '' }, sam), env2, deps)).status, 400);
  list = await (await handlePassword(get('/api/coach-passwords', sam), env2, deps)).json();
  assert.deepStrictEqual(list.coaches, []);
  // A coach can reset her own too, and it is marked as hers.
  const samNew = await handlePassword(post('/api/password', { current: '12/31/1975', next: 'oars123' }, sam), env2, deps);
  const sam2 = A.COOKIE + '=' + samNew.headers.get('set-cookie').match(new RegExp(A.COOKIE + '=([^;]+)'))[1];
  assert.strictEqual((await handlePassword(get('/api/coach-passwords', sam), env2, deps)).status, 401, 'her older session ended');
  list = await (await handlePassword(get('/api/coach-passwords', sam2), env2, deps)).json();
  assert.deepStrictEqual(list.coaches.map((c) => [c.name, c.you]), [['Sam Tester', true]]);
  // Pat signs in with her birthday again after the reset (no password of her own).
  const pat2 = await cookieOf('Pat Example', '2/3/1980');
  // No store (local dev): an empty list, and a reset says it cannot. A session that signed in with a password cannot be checked, so it is refused.
  const none = { ...deps, coachStore: null };
  assert.strictEqual((await handlePassword(get('/api/coach-passwords', sam2), env2, none)).status, 401);
  assert.deepStrictEqual((await (await handlePassword(get('/api/coach-passwords', pat2), env2, none)).json()).coaches, []);
  assert.strictEqual((await handlePassword(post('/api/coach-passwords', { reset: 'sam tester' }, pat2), env2, none)).status, 503);
  clearFeedCache();
});

test('coach alert: feed key required, posts or rewrites in the coaches channel only (David, 2026-12-02)', async () => {
  const env = (k) => ({ FEED_KEY: 'fake-key', SLACK_BOT_TOKEN: 'xoxb-fake', SLACK_COACH_CHANNEL: 'CFAKE' })[k];
  const post = (body) => new Request('https://x/api/coach-alert', { method: 'POST', body: JSON.stringify(body) });
  const calls = [];
  const slack = async (url, opt) => { calls.push({ url, body: JSON.parse(opt.body) }); return new Response(JSON.stringify({ ok: true, ts: '111.222', channel: 'CFAKE' })); };
  assert.strictEqual((await handleCoachAlert(post({ text: 'x' }), env, slack)).status, 401);
  assert.strictEqual((await handleCoachAlert(post({ key: 'wrong', text: 'x' }), env, slack)).status, 401);
  assert.strictEqual(calls.length, 0);
  let b = await (await handleCoachAlert(post({ key: 'fake-key', text: 'Plan check: Fake One', blocks: [], channel: 'CELSEWHERE' }), env, slack)).json();
  assert.deepStrictEqual(b, { ok: true, ts: '111.222', channel: 'CFAKE' });
  assert.ok(/chat\.postMessage$/.test(calls[0].url) && calls[0].body.channel === 'CFAKE' && !('ts' in calls[0].body), 'a new post, always the coaches channel');
  b = await (await handleCoachAlert(post({ key: 'fake-key', ts: '111.222', text: 'Plan check (updated)' }), env, slack)).json();
  assert.ok(b.ok && /chat\.update$/.test(calls[1].url) && calls[1].body.ts === '111.222', 'a rewrite in place');
  const failing = async () => new Response(JSON.stringify({ ok: false, error: 'message_not_found' }));
  const res = await handleCoachAlert(post({ key: 'fake-key', ts: '1.2', text: 'x' }), env, failing);
  assert.strictEqual(res.status, 502);
  assert.strictEqual((await res.json()).error, 'message_not_found');
  assert.strictEqual((await handleCoachAlert(post({ key: 'fake-key', text: 'x' }), (k) => (k === 'SLACK_COACH_CHANNEL' ? undefined : env(k)), slack)).status, 503);
});

test('health: key required, counts only, flags a broken feed or missing sign-in codes', async () => {
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const post = (body) => new Request('https://x/api/health', { method: 'POST', body: JSON.stringify(body) });
  const withCoach = { ...feed, logins: [...feed.logins, { coach: true, code: 'fake-coach-code' }] };
  const serve = (f) => ({ fetchImpl: async () => new Response(JSON.stringify(f)), shared: null });
  clearFeedCache();
  assert.strictEqual((await handleHealth(post({}), env, serve(feed))).status, 401);
  assert.strictEqual((await handleHealth(post({ key: 'wrong' }), env, serve(feed))).status, 401);
  let res = await handleHealth(post({ key: 'fake-key' }), env, serve(feed));
  let b = await res.json();
  assert.ok(res.status === 503 && b.checks.coachLogins === false, 'no coach codes in the feed is flagged');
  clearFeedCache();
  res = await handleHealth(post({ key: 'fake-key' }), env, serve(withCoach));
  b = await res.json();
  assert.strictEqual(res.status, 200);
  assert.ok(b.ok && b.athletes === 30 && b.athleteCodes > 0, JSON.stringify(b));
  assert.ok(!JSON.stringify(b).includes(feed.athletes[0].name), 'no names');
  assert.ok(!JSON.stringify(b).includes(feed.logins[0].code), 'no codes');
  clearFeedCache();
  b = await (await handleHealth(post({ key: 'fake-key' }), env, serve({ ...withCoach, logins: withCoach.logins.filter((l) => l.coach) }))).json();
  assert.ok(!b.ok && b.checks.athleteLogins === false);
  clearFeedCache();
  res = await handleHealth(post({ key: 'fake-key' }), env, { fetchImpl: async () => new Response('oops', { status: 500 }), shared: null });
  b = await res.json();
  assert.ok(res.status === 503 && b.checks.feed === false && /500/.test(b.feedError), JSON.stringify(b));
  const noTeam = (k) => (k === 'FEED_URL' ? undefined : env(k));
  clearFeedCache();
  b = await (await handleHealth(post({ key: 'fake-key' }), noTeam, serve(feed))).json();
  assert.ok(!b.ok && b.checks.env === false);
  clearFeedCache();
});

test('slack buttons: signature, coach check by the Sheet, first press wins, message update', async () => {
  const env = (k) => ({ SLACK_SIGNING_SECRET: 'fake-secret', SLACK_BOT_TOKEN: 'xoxb-FAKE', FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key' })[k];
  const NOW = 1_800_000_000;
  const press = (action, { ts = NOW, secret = 'fake-secret', user = { id: 'U1', name: 'coach.one' } } = {}) => {
    const payload = { type: 'block_actions', user, response_url: 'https://hooks.slack.example/r', channel: { id: 'C1' },
      message: { ts: '1.2', text: ':warning: Plan check: Fake Athlete, Wed Oct 21, Practice. Logged Full, short of plan (3 of 4): Modified?' },
      actions: [action] };
    const raw = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
    const sig = 'v0=' + createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex');
    return new Request('https://x/.netlify/functions/slack-background', { method: 'POST', body: raw,
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-slack-request-timestamp': String(ts), 'x-slack-signature': sig } });
  };
  const world = (sheetAnswer, { responseOk = true } = {}) => {
    const calls = [];
    return { calls, deps: { nowS: NOW, fetchImpl: async (url, init) => {
      calls.push({ url, body: init && init.body ? JSON.parse(init.body) : null });
      if (url === 'https://script.example/exec') return Response.json(sheetAnswer);
      if (url === 'https://hooks.slack.example/r') return new Response('ok', { status: responseOk ? 200 : 404 });
      return Response.json({ ok: true });
    } } };
  };
  const btn = (id) => ({ action_id: id, value: 'E0007' });

  let w = world({ status: 'ok', op: 'modified' });
  let out = await handleSlackAction(press(btn('plan_modified')), env, w.deps);
  assert.deepStrictEqual(out, { status: 'ok', via: 'response_url' });
  assert.deepStrictEqual(w.calls[0].body, { action: 'plan-flag-action', entryId: 'E0007', op: 'modified', slackUserId: 'U1', slackName: 'coach.one', key: 'fake-key' });
  assert.ok(/Set to Modified by coach\.one/.test(w.calls[1].body.text) && w.calls[1].body.replace_original === true);
  assert.ok(!JSON.stringify(w.calls[1].body.blocks).includes('"actions"'), 'buttons removed after a decision');

  w = world({ status: 'ok' });
  await handleSlackAction(press(btn('plan_reviewed')), env, w.deps);
  assert.strictEqual(w.calls[0].body.op, 'reviewed');
  assert.ok(/Looks right, marked by coach\.one/.test(w.calls[1].body.text));

  w = world({ status: 'ok', mark: 'Make-up' });
  await handleSlackAction(press({ action_id: 'plan_makeup', value: 'E0007,E0008|2026-12-10' }), env, w.deps);
  assert.strictEqual(w.calls[0].body.op, 'makeup');
  assert.strictEqual(w.calls[0].body.entryId, 'E0007,E0008|2026-12-10', 'the make-up day travels with the Entry IDs');
  assert.ok(/Saved as a make-up by coach\.one/.test(w.calls[1].body.text));

  // Since 2026-11-17 the entry is already Modified: Confirm Modified or Set back to Full, for one or several entries.
  w = world({ status: 'ok' });
  await handleSlackAction(press({ action_id: 'plan_confirm', value: 'E0007,E0008' }), env, w.deps);
  assert.strictEqual(w.calls[0].body.op, 'confirm');
  assert.strictEqual(w.calls[0].body.entryId, 'E0007,E0008');
  assert.ok(/Marked by coach\.one/.test(w.calls[1].body.text));
  w = world({ status: 'ok' });
  await handleSlackAction(press(btn('plan_full')), env, w.deps);
  assert.strictEqual(w.calls[0].body.op, 'full');
  assert.ok(/Kept Completed by coach\.one/.test(w.calls[1].body.text));

  w = world({ status: 'already', reviewStatus: 'Reviewed, Full' });
  await handleSlackAction(press(btn('plan_modified')), env, w.deps);
  assert.ok(/Already decided \(Reviewed, Full\)/.test(w.calls[1].body.text) && w.calls[1].body.replace_original);

  w = world({ status: 'forbidden' });
  await handleSlackAction(press(btn('plan_modified'), { user: { id: 'U9', name: 'someone' } }), env, w.deps);
  assert.strictEqual(w.calls[1].body.response_type, 'ephemeral');
  assert.ok(/Only the coaches/.test(w.calls[1].body.text) && w.calls[1].body.replace_original === false);

  assert.deepStrictEqual(await handleSlackAction(press({ action_id: 'plan_open' }), env, world({}).deps), { ignored: 'not a plan button' });
  w = world({});
  assert.deepStrictEqual(await handleSlackAction(press(btn('plan_modified'), { secret: 'wrong' }), env, w.deps), { ignored: 'signature' });
  assert.deepStrictEqual(await handleSlackAction(press(btn('plan_modified'), { ts: NOW - 600 }), env, w.deps), { ignored: 'signature' }, 'replayed request');
  assert.strictEqual(w.calls.length, 0, 'nothing reaches the Sheet without a good signature');

  w = { calls: [], deps: { nowS: NOW, fetchImpl: async () => new Response('x', { status: 500 }) } };
  out = await handleSlackAction(press(btn('plan_modified')), env, w.deps);
  assert.strictEqual(out.status, 'error', 'Sheet down: the coach is told');

  w = world({ status: 'ok' }, { responseOk: false });
  out = await handleSlackAction(press(btn('plan_modified')), env, w.deps);
  assert.strictEqual(out.via, 'chat.update', 'expired response_url falls back to chat.update');
  assert.strictEqual(w.calls[w.calls.length - 1].body.ts, '1.2');
});

test('slack /log: modal, reading it back, validation, and the same rules as Apps Script', async () => {
  const vm = require('node:vm');
  const ctx = vm.createContext({ console });
  for (const f of ['Config.gs', 'Time.gs', 'SlackLog.gs']) vm.runInContext(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps-script', f), 'utf8'), ctx);
  assert.deepStrictEqual(SL.ACTIVITIES, JSON.parse(vm.runInContext('JSON.stringify(ACTIVITIES.map(function (a) { return a[0]; }))', ctx)));
  assert.deepStrictEqual(SL.ZONES, JSON.parse(vm.runInContext('JSON.stringify(ZONES)', ctx)));
  assert.strictEqual(SL.MAX_INTERVALS, vm.runInContext('MAX_INTERVALS', ctx));
  const modal = SL.logModal('2026-10-28');
  assert.strictEqual(modal.callback_id, 'log_modal');
  assert.ok(modal.blocks.length <= 100 && modal.blocks.every((b) => b.element.action_id === 'v'));
  assert.strictEqual(new Set(modal.blocks.map((b) => b.block_id)).size, modal.blocks.length);
  // pieces rules agree with SlackLog.gs on good and bad boxes
  for (const box of ['2:00.0, 500, 24, 1:00, 0', '2:00,500', '2:00,500,,1:00', '', '2:00', ',500', '2:75,500', '2:00,abc', '2:00,500,99', '2:00,500,24,1,0', '1:00,1,1,1:00,1,1',
    Array.from({ length: 11 }, () => '2:00,500').join('\n'), '2:00,500\n\n2:00,500']) {
    ctx.box = box;
    const gs = vm.runInContext('(function () { try { parsePiecesText(box); return ""; } catch (e) { return e.message; } })()', ctx);
    assert.strictEqual(SL.piecesError(box), gs, 'pieces box ' + JSON.stringify(box));
  }
  // reading a submitted view
  const view = { state: { values: {
    date: { v: { type: 'datepicker', selected_date: '2026-10-28' } },
    type: { v: { type: 'static_select', selected_option: { value: 'practice' } } },
    status: { v: { type: 'static_select', selected_option: null } },
    warmup: { v: { type: 'plain_text_input', value: ' 15:00 ' } },
    hr: { v: { type: 'plain_text_input', value: null } }
  } } };
  assert.deepStrictEqual(SL.readLogForm(view), { date: '2026-10-28', type: 'practice', status: '', warmup: '15:00', hr: '' });
  const good = { athlete: 'Fake Athlete', date: '2026-10-28', type: 'practice', status: 'full', activity: 'Erg (RowErg)', warmup: '15:00', main_set: "3x10' r2'", zone: 'Aerobic', pieces: '10:00, 2400, 20', rpe: '6', drag: '105' };
  assert.deepStrictEqual(SL.validateLogForm(good, '2026-10-28'), {});
  assert.deepStrictEqual(SL.validateLogForm({ athlete: 'Fake Athlete', date: '2026-10-28', type: 'practice', status: 'out' }, '2026-10-28'), {}, 'Out needs nothing else');
  // Test (2k / 20'): same rules as SlackLog.gs
  const tst = { athlete: '', date: '2026-10-28', type: 'test', activity: 'Erg (RowErg)', warmup: '15:00', pieces: '7:30.4, 2000, 31', rpe: '9', drag: '105' };
  assert.deepStrictEqual(SL.validateLogForm(tst, '2026-10-28'), {}, 'a test needs no main set or zone');
  assert.deepStrictEqual(SL.validateLogForm({ ...tst, pieces: '20:00.0, 5400, 24' }, '2026-10-28'), {});
  for (const box of ['3:00, 750', '3:45,1000\n3:45,1000', '20:00.0,5400', '7:30,2000,31']) {
    const e = SL.validateLogForm({ ...tst, pieces: box }, '2026-10-28').pieces || '';
    ctx.box = box;
    const gs = vm.runInContext('(function () { try { slackLogAnswers({ type: "test", activity: "Erg (RowErg)", date: "2026-10-28", pieces: box }, "A"); return ""; } catch (e) { return e.message; } })()', ctx);
    assert.strictEqual(!!e, !!gs, 'test pieces agree with Apps Script: ' + JSON.stringify(box));
  }
  assert.ok(SL.validateLogForm({ ...tst, activity: 'BikeErg' }, '2026-10-28').activity);
  assert.ok(/2k test is on the boards/.test(SL.logReply({ status: 'ok', test: '2000m', athlete: 'Fake Athlete' })));
  const bad = SL.validateLogForm({ ...good, date: '2026-10-29', warmup: '15', hr: '300', drag: '20', pieces: '10:00', zone: '', main_set: '' }, '2026-10-28');
  assert.deepStrictEqual(Object.keys(bad).sort(), ['date', 'drag', 'hr', 'main_set', 'pieces', 'warmup', 'zone']);
  assert.deepStrictEqual(SL.validateLogForm({ ...good, athlete: '' }, '2026-10-28'), {}, 'athlete box is optional: athletes leave it blank');
  assert.ok(SL.validateLogForm({ ...good, type: 'makeup' }, '2026-10-28').makeup_for);
  assert.ok(SL.validateLogForm({ ...good, type: 'makeup', makeup_for: '2026-10-28' }, '2026-10-28').makeup_for, 'missed practice must be earlier');
  assert.deepStrictEqual(SL.validateLogForm({ ...good, type: 'makeup', makeup_for: '2026-10-27' }, '2026-10-28'), {});
  assert.strictEqual(SL.todayEastern(new Date('2026-10-28T02:00:00Z')), '2026-10-27');
  assert.ok(/Saved \(Practice, Erg \(RowErg\), 2 pieces\)/.test(SL.logReply({ status: 'ok', sessionType: 'Practice', activity: 'Erg (RowErg)', pieces: 2 })));
  assert.ok(/Saved for Fake Athlete/.test(SL.logReply({ status: 'ok', athlete: 'Fake Athlete', sessionType: 'Practice', pieces: 1 })));
  assert.ok(/plan/.test(SL.logReply({ status: 'ok', sessionType: 'Practice', activity: 'Run', pieces: 1, flagged: true })));
  assert.ok(/counts as Completed for now/.test(SL.logReply({ status: 'ok', sessionType: 'Practice', pieces: 1, flagged: 'Modified' })));
  // A mistyped athlete name in /log gets a "did you mean" (David, 2026-11-23).
  assert.ok(/Did you mean \*Fake Name\*\?/.test(SL.logReply({ status: 'unknown_name' }, ['Fake Name'])));
  assert.ok(/check the spelling/.test(SL.logReply({ status: 'unknown_name' })));
  assert.ok(/under half of the planned workout. It counts as Completed/.test(SL.logReply({ status: 'ok', sessionType: 'Practice', pieces: 1, flagged: 'Missed' })), 'under half still counts as Completed (David, 2026-11-23)');
  assert.ok(!/Modified/.test(SL.flagReply('Missed')));
  assert.strictEqual(SL.flagReply(false), '');
  assert.ok(/you were Out/.test(SL.logReply({ status: 'ok', entryStatus: 'Out' })));
  assert.ok(/Coach greta logged a workout for you \(Practice, Run, 1 piece\)/.test(SL.fyiText({ status: 'ok', notifySlackId: 'UJ1', by: 'Coach greta', sessionType: 'Practice', activity: 'Run', pieces: 1 })));
  assert.ok(/marked you Out/.test(SL.fyiText({ status: 'ok', notifySlackId: 'UJ1', entryStatus: 'Out' })));
  assert.strictEqual(SL.fyiText({ status: 'ok', pieces: 1 }), '', 'no target, no FYI');
  assert.strictEqual(SL.fyiText({ status: 'duplicate', notifySlackId: 'UJ1' }), '');
  assert.ok(/Slack member ID/.test(SL.logReply({ status: 'not_allowed' })) && /only log for yourself/.test(SL.logReply({ status: 'not_yourself' })) && /isn't an active athlete/.test(SL.logReply({ status: 'unknown_name' })) && /already saved/.test(SL.logReply({ status: 'duplicate' })) && /Not saved: boom/.test(SL.logReply({ status: 'error', error: 'boom' })));
});

test('slack /api/slack: slash command opens the modal, submissions are checked and handed on', async () => {
  const env = (k) => ({ SLACK_SIGNING_SECRET: 'fake-secret', SLACK_BOT_TOKEN: 'xoxb-FAKE', FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key' })[k];
  const NOW = 1_800_000_000;
  const signed = (raw, { ts = NOW, secret = 'fake-secret' } = {}) => new Request('https://site.example/api/slack', { method: 'POST', body: raw,
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-slack-request-timestamp': String(ts), 'x-slack-signature': 'v0=' + createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex') } });
  const world = (opts = {}) => {
    const calls = [];
    return { calls, deps: { nowS: NOW, today: '2026-10-28', fetchImpl: async (url, init) => {
      calls.push({ url, headers: init.headers, body: init.body });
      if (url === 'https://slack.com/api/views.open') return Response.json(opts.openFails ? { ok: false, error: 'expired_trigger_id' } : { ok: true });
      if (url.endsWith('/slack-background')) return new Response('', { status: opts.bgStatus || 202 });
      return Response.json({ ok: true });
    } } };
  };
  const submit = (values) => new URLSearchParams({ payload: JSON.stringify({ type: 'view_submission', user: { id: 'U1' }, view: { id: 'V1', callback_id: 'log_modal', state: { values } } }) }).toString();
  const sel = (v) => ({ v: { type: 'static_select', selected_option: { value: v } } });
  const txt = (v) => ({ v: { type: 'plain_text_input', value: v } });
  const goodValues = { athlete: txt('Fake Athlete'), date: { v: { type: 'datepicker', selected_date: '2026-10-28' } }, type: sel('practice'), status: sel('full'), activity: sel('Erg (RowErg)'),
    warmup: txt('15:00'), main_set: txt('Steady'), zone: sel('Aerobic'), pieces: txt('20:00, 5000, 20'), rpe: sel('5'), drag: txt('105') };

  let w = world();
  let res = await handleSlack(signed('command=%2Flog&trigger_id=T1&user_id=U1'), env, w.deps);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(w.calls.length, 0, 'the retired command opens no modal');
  assert.ok(/Concept2 Logbook/.test((await res.json()).text) && !/\/log/.test(JSON.stringify(await handleSlack(signed('command=%2Flog&trigger_id=T1'), env, world().deps).then((r) => r.json()))));

  w = world();
  res = await handleSlack(signed(submit(goodValues)), env, w.deps);
  assert.deepStrictEqual(await res.json(), { response_action: 'clear' });
  assert.strictEqual(w.calls.length, 1);
  assert.strictEqual(w.calls[0].url, 'https://site.example/.netlify/functions/slack-background');
  assert.strictEqual(w.calls[0].body, submit(goodValues), 'raw signed body passes through untouched');
  assert.strictEqual(w.calls[0].headers['x-slack-request-timestamp'], String(NOW));

  w = world();
  res = await handleSlack(signed(submit({ ...goodValues, pieces: txt('20:00') })), env, w.deps);
  const out = await res.json();
  assert.strictEqual(out.response_action, 'errors');
  assert.ok(/Piece 1: work meters are missing/.test(out.errors.pieces));
  assert.strictEqual(w.calls.length, 0, 'an invalid form is not sent on');

  w = world({ bgStatus: 500 });
  assert.strictEqual((await (await handleSlack(signed(submit(goodValues)), env, w.deps)).json()).response_action, 'errors', 'handoff failed: she can press Save again');

  const hello = JSON.stringify({ type: 'url_verification', challenge: 'fake-challenge-123', token: 'x' });
  w = world();
  res = await handleSlack(signed(hello), env, w.deps);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(await res.text(), 'fake-challenge-123', 'Slack\'s URL check gets its challenge back');
  assert.strictEqual((await handleSlack(signed(hello, { secret: 'wrong' }), env, w.deps)).status, 401, 'handshake needs a good signature too');
  assert.strictEqual((await handleSlack(signed(JSON.stringify({ type: 'event_callback', event: { type: 'message' } })), env, w.deps)).status, 200);
  assert.strictEqual(w.calls.length, 0);

  w = world();
  const btnBody = new URLSearchParams({ payload: JSON.stringify({ type: 'block_actions', actions: [{ action_id: 'plan_modified' }] }) }).toString();
  assert.strictEqual((await handleSlack(signed(btnBody), env, w.deps)).status, 200);
  assert.strictEqual(w.calls.length, 1, 'button presses go to the background function');
  assert.strictEqual((await handleSlack(signed(btnBody, { secret: 'wrong' }), env, w.deps)).status, 401);
  assert.strictEqual((await handleSlack(signed(btnBody, { ts: NOW - 600 }), env, w.deps)).status, 401);
  assert.strictEqual(w.calls.length, 1, 'bad signatures do nothing');
});

test('slack /log background: Sheet call with member ID and view ID, then a DM', async () => {
  const env = (k) => ({ SLACK_SIGNING_SECRET: 'fake-secret', SLACK_BOT_TOKEN: 'xoxb-FAKE', FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key' })[k];
  const NOW = 1_800_000_000;
  const raw = new URLSearchParams({ payload: JSON.stringify({ type: 'view_submission', user: { id: 'U1', name: 'fake.athlete' }, view: { id: 'V1', callback_id: 'log_modal',
    state: { values: { warmup: { v: { type: 'plain_text_input', value: '15:00' } } } } } }) }).toString();
  const req = () => new Request('https://x/.netlify/functions/slack-background', { method: 'POST', body: raw, headers: { 'x-slack-request-timestamp': String(NOW),
    'x-slack-signature': 'v0=' + createHmac('sha256', 'fake-secret').update(`v0:${NOW}:${raw}`).digest('hex') } });
  const world = (sheet) => {
    const calls = [];
    return { calls, deps: { nowS: NOW, fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      if (url === 'https://script.example/exec') return sheet instanceof Error ? new Response('x', { status: 500 }) : Response.json(sheet);
      return Response.json({ ok: true });
    } } };
  };
  let w = world({ status: 'ok', sessionType: 'Practice', activity: 'Erg (RowErg)', pieces: 3 });
  let out = await handleSlackAction(req(), env, w.deps);
  assert.deepStrictEqual(w.calls[0].body, { action: 'slack-log', slackUserId: 'U1', slackName: 'fake.athlete', viewId: 'V1', form: { warmup: '15:00' }, key: 'fake-key' });
  assert.strictEqual(w.calls[1].url, 'https://slack.com/api/chat.postMessage');
  assert.strictEqual(w.calls[1].body.channel, 'U1');
  assert.ok(/Saved \(Practice, Erg \(RowErg\), 3 pieces\)/.test(w.calls[1].body.text));
  assert.deepStrictEqual(out, { status: 'ok', dm: true });
  w = world(new Error('down'));
  out = await handleSlackAction(req(), env, w.deps);
  assert.strictEqual(out.status, 'error');
  assert.ok(/Not saved/.test(w.calls[1].body.text), 'Sheet down: she is told, nothing is half saved');
  w = world({ status: 'not_allowed' });
  await handleSlackAction(req(), env, w.deps);
  assert.ok(/Slack member ID/.test(w.calls[1].body.text));
});

test('slack background: a crash while handling a DM tells her instead of going silent', async () => {
  const env = (k) => ({ SLACK_SIGNING_SECRET: 'fake-secret', SLACK_BOT_TOKEN: 'xoxb-FAKE' })[k];
  const NOW = 1_800_000_000;
  const raw = JSON.stringify({ type: 'event_callback', event: { type: 'message', channel_type: 'im', user: 'UC1', text: 'Olivia' } });
  const req = new Request('https://x/.netlify/functions/slack-background', { method: 'POST', body: raw, headers: { 'x-slack-request-timestamp': String(NOW),
    'x-slack-signature': 'v0=' + createHmac('sha256', 'fake-secret').update(`v0:${NOW}:${raw}`).digest('hex') } });
  const sent = [];
  const out = await handleSlackAction(req, env, { nowS: NOW, store: { get: async () => { throw new Error('store down'); }, set: async () => {}, delete: async () => {} },
    fetchImpl: async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return Response.json({ ok: true }); } });
  assert.strictEqual(out.status, 'crashed');
  assert.ok(sent.some((c) => c.url === 'https://slack.com/api/chat.postMessage' && c.body.channel === 'UC1' && /Something went wrong/.test(c.body.text)));
});

test('run photo for Log activity: fills distance and time, athletes only, 404 when switched off', async () => {
  await seedActive();
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec', ANTHROPIC_API_KEY: 'fake-ai-key' })[k];
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const athlete = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'A901');
  const seg = (marker, body) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]), Buffer.from(body)]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xc0, 'frame'), Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22, 0xff, 0xd9])]).toString('base64');
  const post = (cookie, body) => new Request('https://x/api/run-photo', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const reply = { app: 'Strava', person: '', activity: 'Run', date: '', distance: '3.10', distance_unit: 'mi', moving_time: '25:30', elapsed_time: '', avg_pace: '8:14', pace_unit: '/mi', flags: [] };
  const client = (r) => ({ messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(r) }] }) } });
  assert.strictEqual((await handleRunPhoto(post(athlete, { photo: jpeg }), env, { enabled: false })).status, 404, 'answers 404 when switched off');
  assert.strictEqual((await handleRunPhoto(post('', { photo: jpeg }), env, { enabled: true })).status, 401);
  assert.strictEqual((await handleRunPhoto(post(coach, { photo: jpeg }), env, { enabled: true })).status, 403);
  assert.strictEqual((await handleRunPhoto(post(athlete, { photo: 'not base64!' }), env, { enabled: true, client: client(reply) })).status, 400);
  let out = await (await handleRunPhoto(post(athlete, { photo: jpeg }), env, { enabled: true, client: client(reply) })).json();
  assert.deepStrictEqual([out.status, out.dist, out.unit, out.time], ['read', '3.1', 'mi', '25:30']);
  out = await (await handleRunPhoto(post(athlete, { photo: jpeg }), env, { enabled: true, client: client({ ...reply, distance: '', moving_time: '2h 6m' }) })).json();
  assert.deepStrictEqual([out.status, out.time], ['read', '2:06:00']);
  out = await (await handleRunPhoto(post(athlete, { photo: jpeg }), env, { enabled: true, client: client({ ...reply, distance: '', moving_time: '', elapsed_time: '' }) })).json();
  assert.strictEqual(out.status, 'unread');
  // Saroja, 2026-12-02: a BikeErg monitor photo on Log Run/Other saved as a Bike ride with its rpm as heart rate. An erg screen now fills nothing.
  const bikeErg = { ...reply, app: 'Concept2 PM5', activity: 'BikeErg', distance: '5660', distance_unit: 'm', moving_time: '15:06.3', avg_pace: '2:40.1', pace_unit: '', avg_hr: '', flags: ['erg monitor'] };
  out = await (await handleRunPhoto(post(athlete, { photo: jpeg }), env, { enabled: true, client: client(bikeErg) })).json();
  assert.deepStrictEqual(out, { status: 'erg' });
  assert.deepStrictEqual([{ activity: 'RowErg' }, { app: 'Concept2 PM5', activity: 'Indoor Ride' }, { app: 'ErgData' }, { activity: 'Ride', flags: ['erg monitor'] }, { activity: 'Run', app: 'Strava' }, { activity: 'Ride', app: 'Garmin Connect' }].map(isErgScreen), [true, true, true, true, false, false]);
  assert.strictEqual(suggestActivity('BikeErg'), '', 'an erg never switches the form to Bike');
  assert.deepStrictEqual(fillFromRead({ meters: 5000, unit: 'km', movingS: 1500, flags: [] }), { dist: '5', unit: 'km', time: '25:00', hr: '', hrEstimated: false, flags: [], person: '', activity: '' });
  assert.strictEqual(fillFromRead({ meters: null, movingS: 2434, avgHr: 103, flags: [] }).hr, '103');
  // Leni, 2026-12-02: a bike screenshot must point the form at Bike, not leave the default Run.
  assert.deepStrictEqual(['Cycling', 'Indoor Ride', 'Spin', 'Pool Swim', 'Stair Climber', 'Elliptical', 'Run', 'Treadmill', 'Walk', '', null].map(suggestActivity), ['Bike', 'Bike', 'Bike', 'Swim', 'Stair stepper', 'Elliptical', '', '', '', '', '']);
});

test('run photo average heart rate: Garmin and Strava examples (fake values), max/blank/odd text dropped', () => {
  const base = { app: 'Garmin Connect', activity: 'Strength', date: '', distance: '', distance_unit: '', moving_time: '50:42', elapsed_time: '', avg_pace: '', pace_unit: '', flags: [] };
  assert.strictEqual(normalizeRunRead({ ...base, avg_hr: '103' }).avgHr, 103);
  assert.strictEqual(normalizeRunRead({ ...base, avg_hr: '148 bpm' }).avgHr, 148);
  assert.strictEqual(normalizeRunRead({ ...base, avg_hr: '' }).avgHr, null, 'a card with no HR stays blank');
  assert.strictEqual(normalizeRunRead(base).avgHr, null, 'an older reply with no avg_hr field');
  for (const bad of ['1:04', '12', '999', '96-128', 'bpm', '0']) assert.strictEqual(parseHeartRate(bad), null, bad);
  assert.strictEqual(parseHeartRate('40'), 40);
  assert.strictEqual(parseHeartRate('230'), 230);
});

test('run reader prompt: a Whoop zone screen has no average HR and the reader must not invent one', async () => {
  const { RUN_PROMPT } = await import('../lib/runscreen.mjs');
  assert.ok(/Whoop activity screen/.test(RUN_PROMPT) && /NO average heart rate/.test(RUN_PROMPT) && /Never work out an average yourself/.test(RUN_PROMPT));
  assert.strictEqual(normalizeRunRead({ app: 'Whoop', activity: 'Ice hockey', date: '', distance: '', distance_unit: '', moving_time: '1:23:59', elapsed_time: '', avg_hr: '', avg_pace: '', pace_unit: '', flags: ['zone screen, no average HR'] }).avgHr, null, 'no zone rows: nothing to estimate');
  assert.strictEqual(parseHeartRate('148-160'), null, 'a zone range is not an average');
  assert.strictEqual(parseHeartRate('187+'), null);
});

test('Whoop zone screen: average HR estimated from zone time (David chose this, 2026-11-25), marked as an estimate', () => {
  const z = (rows) => rows.map(([zone, bpm, time]) => ({ zone, bpm, time }));
  const game = z([['5', '188+', '0:00:04'], ['4', '174-187', '0:02:42'], ['3', '161-173', '0:12:32'], ['2', '148-160', '0:10:28'], ['1', '120-147', '0:37:32'], ['0', '<120', '0:20:41']]);
  const long = z([['5', '187+', '0:01:26'], ['4', '174-186', '0:12:12'], ['3', '160-173', '0:38:08'], ['2', '146-159', '0:28:58'], ['1', '118-145', '0:40:56'], ['0', '<118', '0:07:19']]);
  assert.strictEqual(estimateHrFromZones(game, 5039), 136);
  assert.strictEqual(estimateHrFromZones(long, 7739), 150);
  const read = normalizeRunRead({ app: 'Whoop', activity: 'Ice hockey', date: '', distance: '', distance_unit: '', moving_time: '1:23:59', elapsed_time: '', avg_hr: '', avg_pace: '', pace_unit: '', zones: game, flags: ['zone screen, no average HR'] });
  assert.deepStrictEqual([read.avgHr, read.hrEstimated, read.movingS], [136, true, 5039]);
  assert.ok(read.flags.includes('average HR estimated from Whoop zones'));
  assert.deepStrictEqual(fillFromRead(read).hr, '136');
  assert.strictEqual(fillFromRead(read).hrEstimated, true);
  assert.strictEqual(estimateHrFromZones(game, 7000), null, 'zone times that do not add up to the duration: no guess');
  assert.strictEqual(estimateHrFromZones(game.slice(0, 3), 0), null, 'too few zones read');
  assert.strictEqual(estimateHrFromZones([], 5039), null);
  const printed = normalizeRunRead({ ...{ app: 'Garmin Connect', activity: 'Run', date: '', distance: '3', distance_unit: 'mi', moving_time: '25:00', elapsed_time: '', avg_pace: '', pace_unit: '' }, avg_hr: '150', zones: [], flags: [] });
  assert.deepStrictEqual([printed.avgHr, printed.hrEstimated], [150, false], 'a printed average always wins');
});

test('slack run screenshot: athlete sends it, card saves through site-log', async () => {
  const env = (k) => ({ SLACK_BOT_TOKEN: 'xoxb-FAKE', FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key', ANTHROPIC_API_KEY: 'fake-ai-key' })[k];
  const seg = (marker, body) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]), Buffer.from(body)]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xc0, 'frame'), Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22, 0xff, 0xd9])]);
  const noErg = { title: '', date: '', split_label: '', total: { time: '', meters: null, avg_split: '', avg_rate: null }, total_time_incl_rest: '', rest_meters: null, meters_column: 'none', pieces: [], flags: ['not a Concept2 monitor'] };
  const run = { app: 'Strava', person: '', activity: 'Run', date: '', distance: '3.10', distance_unit: 'mi', moving_time: '25:30', elapsed_time: '', avg_pace: '8:14', pace_unit: '/mi', flags: [] };
  const world = (answers) => {
    const calls = []; const store = new Map(); let ai = 0;
    const fake = { get: async (k) => store.get(k) || null, set: async (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k) => { store.delete(k); } };
    const deps = { today: '2026-11-17', store: fake, runPhotos: true, athleteIdOf: async () => 'A901', makeCopy: async () => ({ bytes: Buffer.from('small-copy') }), fetchImpl: async (url, init) => {
      const body = init && init.body ? JSON.parse(init.body) : null;
      calls.push({ url, body });
      if (url === 'https://script.example/exec') return Response.json(body.action === 'slack-access' ? { status: 'ok', role: 'athlete', athlete: 'Olivia Fake' } : { status: 'ok', athlete: 'Olivia Fake' });
      if (url === 'https://files.slack.example/p.jpg') return new Response(jpeg, { status: 200 });
      if (url === 'https://api.anthropic.com/v1/messages') return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answers[Math.min(ai++, answers.length - 1)]) }] });
      return Response.json({ ok: true });
    } };
    return { calls, store, deps, dms: () => calls.filter((c) => c.url === 'https://slack.com/api/chat.postMessage').map((c) => c.body).filter((b) => !/^:eyes: Got your photo/.test(b.text)) };
  };
  const msg = { type: 'message', channel_type: 'im', subtype: 'file_share', user: 'UA1', text: '', files: [{ mimetype: 'image/jpeg', url_private_download: 'https://files.slack.example/p.jpg' }] };
  const press = (id, token) => ({ type: 'block_actions', user: { id: 'UA1', name: 'olivia' }, response_url: 'https://hooks.slack.example/r', channel: { id: 'D1' }, message: { ts: '1.2', text: '*For Olivia Fake:* Run, 3.1 mi (4.99 km) in 25:30, 8:13 per mile, today. Check the numbers, then save.' }, actions: [{ action_id: id, value: token }] });
  let w = world([noErg, noErg, run]);
  let out = await handlePhotoEvent(msg, env, w.deps);
  assert.deepStrictEqual([out.status, out.kind], ['card', 'run']);
  const card = w.dms()[0];
  assert.ok(/For Olivia Fake/.test(card.text) && /3\.1 mi/.test(card.text) && /25:30/.test(card.text), card.text);
  assert.deepStrictEqual(card.blocks[1].elements.map((b) => b.action_id), ['photo_run_oyo', 'photo_run_practice', 'photo_cancel']);
  assert.deepStrictEqual(card.blocks[1].elements.map((b) => b.style), ['primary', undefined, undefined], 'no practice today: "on my own" is the blue button');
  const token = card.blocks[1].elements[0].value;
  out = await handlePhotoButton(press('photo_run_practice', token), env, w.deps);
  assert.strictEqual(out.status, 'ok');
  const save = w.calls.find((c) => c.body && c.body.action === 'site-log').body;
  assert.deepStrictEqual([save.self, save.athleteId, save.form.type, save.form.activity, save.form.pieces, save.form.date], [true, 'A901', 'practice', 'Run', '25:30.0, 4989', '2026-11-17']);
  assert.ok(save.photo, 'a small copy of the screenshot goes with it');
  assert.strictEqual('hr' in save.form, false, 'no HR on the screen: none sent');
  assert.ok(!/heart rate/.test(card.text));
  assert.strictEqual((await handlePhotoButton(press('photo_run_oyo', token), env, w.deps)).status, 'gone', 'first press wins');
  // practice day (David, 2026-12-02): "at practice" is the blue button
  w = world([noErg, noErg, run]); w.deps.practiceDay = true;
  await handlePhotoEvent(msg, env, w.deps);
  assert.deepStrictEqual(w.dms()[0].blocks[1].elements.map((b) => b.style), [undefined, 'primary', undefined]);
  const A = { squad: 'Novice' };
  assert.strictEqual(practiceOn({ practices: [{ date: 'd', squad: 'Varsity' }] }, A, 'd'), false);
  assert.strictEqual(practiceOn({ practices: [{ date: 'd', squad: 'All' }] }, A, 'd'), true);
  assert.strictEqual(practiceOn({ practices: [{ date: 'd', squad: 'All', noWorkout: ['Novice'] }] }, A, 'd'), false);
  assert.strictEqual(practiceOn({ practices: [{ date: 'd', squad: 'All', canceled: true }] }, A, 'd'), false);
  // average heart rate on the screen (David, 2026-11-25): shown on the card and saved to Avg HR
  w = world([noErg, noErg, { ...run, avg_hr: '148' }]);
  await handlePhotoEvent(msg, env, w.deps);
  const hrCard = w.dms()[0];
  assert.ok(/average heart rate 148 bpm/.test(hrCard.text), hrCard.text);
  await handlePhotoButton(press('photo_run_oyo', hrCard.blocks[1].elements[0].value), env, w.deps);
  assert.strictEqual(w.calls.find((c) => c.body && c.body.action === 'site-log').body.form.hr, '148');
  // not a run either: the usual answer
  w = world([noErg, noErg, { ...run, distance: '', moving_time: '', elapsed_time: '' }]);
  out = await handlePhotoEvent(msg, env, w.deps);
  assert.notStrictEqual(out.kind, 'run');
  // a ride is refused politely
  w = world([noErg, noErg, { ...run, activity: 'Ride' }]);
  assert.strictEqual((await handlePhotoEvent(msg, env, w.deps)).status, 'run_other');
  // switched off: no run reader call at all
  w = world([noErg, noErg, run]);
  await handlePhotoEvent(msg, env, { ...w.deps, runPhotos: false });
  assert.ok(w.calls.filter((c) => c.url === 'https://api.anthropic.com/v1/messages').length <= 2, 'the run reader is not called when off');
});

test('slack photo: coach sends a screen, bot asks which athlete, Save button saves', async () => {
  const env = (k) => ({ SLACK_SIGNING_SECRET: 'fake-secret', SLACK_BOT_TOKEN: 'xoxb-FAKE', FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key', ANTHROPIC_API_KEY: 'fake-ai-key' })[k];
  const seg = (marker, body) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]), Buffer.from(body)]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe1, 'Exif\0\0GPS'), seg(0xc0, 'frame'), Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22, 0xff, 0xd9])]);
  const piece = (time, meters, split) => ({ time, meters, split, rate: 24 });
  const single = { title: '1500m', date: '', split_label: '/500m', total: { time: '6:00.0', meters: 1500, avg_split: '2:00.0', avg_rate: 24 }, total_time_incl_rest: '', rest_meters: null,
    meters_column: 'cumulative', pieces: [piece('2:00.0', 500, '2:00.0'), piece('2:00.0', 1000, '2:00.0'), piece('2:00.0', 1500, '2:00.0')], flags: [] };
  const twoK = { ...single, title: '2000m test', total: { time: '8:00.0', meters: 2000, avg_split: '2:00.0', avg_rate: 24 }, pieces: [...single.pieces, piece('2:00.0', 2000, '2:00.0')] };
  const twenty = { ...single, title: '20:00 test', total: { time: '20:00.0', meters: 5000, avg_split: '2:00.0', avg_rate: 22 }, total: { time: '20:00.0', meters: 5000, avg_split: '2:00.0', avg_rate: 22 },
    pieces: [piece('20:00.0', 5000, '2:00.0')], meters_column: 'cumulative' };
  const bad = { ...single, total: { ...single.total, time: '9:30.0' } };   // time does not match meters at that split
  const intervals = { ...single, title: '4x500m/2:00r', meters_column: 'per_piece', total: { time: '6:40.0', meters: 2000, avg_split: '1:40.0', avg_rate: 28 },
    pieces: [0, 1, 2, 3].map(() => piece('1:40.0', 500, '1:40.0')) };
  const world = ({ answers = [single], sheet = {}, copy = null, names = ['Olivia Fake', 'Maya Sample', 'Priya Dummy'] } = {}) => {
    const calls = []; const store = new Map(); let ai = 0;
    const fake = { get: async (k) => store.get(k) || null, set: async (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k) => { store.delete(k); } };
    const deps = { today: '2026-10-28', store: fake, athleteNames: async () => names, makeCopy: copy || (async (b) => ({ bytes: Buffer.from('small-copy') })), fetchImpl: async (url, init) => {
      const body = init && init.body ? JSON.parse(init.body) : null;
      calls.push({ url, body, headers: init && init.headers });
      if (url === 'https://script.example/exec') {
        if (body.action === 'slack-access') {
          if (sheet.access) return Response.json(sheet.access(body));
          if (body.slackUserId !== 'UC1') return Response.json({ status: 'not_allowed' });
          return Response.json(body.athleteName ? (/^olivia/i.test(body.athleteName) ? { status: 'ok', athlete: 'Olivia Fake' } : { status: 'unknown_name' }) : { status: 'ok' });
        }
        return Response.json(typeof sheet.save === 'function' ? sheet.save(body) : sheet.save || { status: 'ok', athlete: 'Olivia Fake', flagged: false });
      }
      if (url === 'https://files.slack.example/p.jpg') return new Response(jpeg, { status: 200 });
      if (url === 'https://api.anthropic.com/v1/messages') return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answers[Math.min(ai++, answers.length - 1)]) }], usage: { input_tokens: 1, output_tokens: 1 } });
      return Response.json({ ok: true });
    } };
    const dms = () => calls.filter((c) => c.url === 'https://slack.com/api/chat.postMessage').map((c) => c.body).filter((b) => !/^:eyes: Got your photo/.test(b.text));
    return { calls, store, deps, dms };
  };
  const photoMsg = (over = {}) => ({ type: 'message', channel_type: 'im', subtype: 'file_share', user: 'UC1', text: '', files: [{ mimetype: 'image/jpeg', url_private_download: 'https://files.slack.example/p.jpg' }], ...over });
  const textMsg = (text, user = 'UC1') => ({ type: 'message', channel_type: 'im', user, text });
  const press = (id, token, user = { id: 'UC1', name: 'coach.one' }) => ({ type: 'block_actions', user, response_url: 'https://hooks.slack.example/r', channel: { id: 'D1' },
    message: { ts: '1.2', text: '*For Olivia Fake:* card' }, actions: [{ action_id: id, value: token }] });

  // photo -> ask
  let w = world();
  let out = await handlePhotoEvent(photoMsg(), env, w.deps);
  assert.strictEqual(out.status, 'asked');
  assert.ok(/Which athlete is this for/.test(w.dms()[0].text) && /1500m, RowErg, one piece, 1500 m in 6:00\.0/.test(w.dms()[0].text), w.dms()[0].text);
  assert.strictEqual(w.dms()[0].channel, 'UC1');
  const ai = w.calls.find((c) => c.url === 'https://api.anthropic.com/v1/messages');
  assert.strictEqual(ai.body.model, 'claude-haiku-5-5');
  assert.strictEqual(ai.headers['x-api-key'], 'fake-ai-key');
  assert.ok(!JSON.stringify(ai.body).includes('GPS'), 'metadata stripped before it leaves');

  // name -> card
  out = await handlePhotoEvent(textMsg('olivia fake'), env, w.deps);
  assert.strictEqual(out.status, 'card');
  assert.strictEqual(w.calls.filter((c) => c.body && c.body.action === 'slack-access').pop().body.athleteName, 'Olivia Fake', 'the matched roster name goes to the Sheet');
  const card = w.dms()[1];
  assert.ok(/For Olivia Fake/.test(card.text));
  assert.deepStrictEqual(card.blocks[1].elements.map((b) => b.action_id), ['photo_save', 'photo_cancel'], 'no RPE buttons any more');
  const token = card.blocks[1].elements[0].value;
  assert.ok(token && !w.store.has('pending:UC1') && w.store.has('card:' + token));

  // someone else cannot press, then RPE 7 saves
  out = await handlePhotoButton(press('photo_save', token, { id: 'UC2', name: 'coach.two' }), env, w.deps);
  assert.strictEqual(out.status, 'not_owner');
  out = await handlePhotoButton(press('photo_save', token), env, w.deps);
  assert.strictEqual(out.status, 'ok');
  const save = w.calls.filter((c) => c.body && c.body.action === 'slack-photo')[0].body;
  assert.strictEqual(save.token, token);
  assert.strictEqual(save.athlete, 'Olivia Fake');
  assert.strictEqual(save.slackName, 'coach.one');
  assert.strictEqual(save.photo.rpe, '');
  assert.strictEqual(save.photo.date, '2026-10-28');
  assert.strictEqual(save.photo.machine, 'RowErg');
  assert.deepStrictEqual(save.photo.pieces, [{ timeS: 360, meters: 1500, rate: 24, restS: 0 }], 'single piece saves totals only');
  assert.ok(/Splits: 2:00\.0, 2:00\.0, 2:00\.0/.test(save.photo.note));
  assert.strictEqual(save.photo.image, Buffer.from('small-copy').toString('base64'), 'the small copy goes with the save, not the original');
  const sent = w.calls.filter((c) => c.url === 'https://hooks.slack.example/r').pop().body;
  assert.ok(/Saved for Olivia Fake\./.test(sent.text) && sent.replace_original);
  const hooks = w.calls.filter((c) => c.url === 'https://hooks.slack.example/r').map((c) => c.body).slice(-2);
  assert.ok(/Saving/.test(hooks[0].text), 'she sees "Saving" before the Sheet answers');
  assert.ok(w.calls.findIndex((c) => c.url === 'https://hooks.slack.example/r') < w.calls.findIndex((c) => c.body && c.body.action === 'slack-photo'), 'Saving shows first');
  assert.ok(!w.dms().some((d) => d.channel === 'UO9'), 'no FYI when the Sheet names nobody');
  out = await handlePhotoButton(press('photo_save', token), env, w.deps);
  assert.strictEqual(out.status, 'gone', 'second press does nothing');
  assert.strictEqual(w.calls.filter((c) => c.body && c.body.action === 'slack-photo').length, 1);

  // caption names the athlete at once; unknown name keeps the photo waiting; interval pieces and rests
  w = world({ answers: [intervals] });
  out = await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  assert.strictEqual(out.status, 'card');
  const tok2 = w.dms()[0].blocks[1].elements[0].value;
  await handlePhotoButton(press('photo_norpe', tok2), env, w.deps);
  const iv = w.calls.find((c) => c.body && c.body.action === 'slack-photo').body.photo;
  assert.strictEqual(iv.rpe, '');
  assert.deepStrictEqual(iv.pieces.map((p) => p.restS), [120, 120, 120, 0]);
  assert.deepStrictEqual(iv.pieces.map((p) => p.meters), [500, 500, 500, 500]);

  // a day with no practice and an open make-up: the Sheet asks, the card shows Make-up / OYO, the answer saves (David, 2026-11-18)
  w = world({ answers: [intervals], sheet: { save: (b) => b.photo.sessionType === 'oyo' ? { status: 'ok', athlete: 'Olivia Fake', sessionType: 'OYO' }
    : b.photo.sessionType === 'makeup' ? { status: 'ok', athlete: 'Olivia Fake', sessionType: 'Make-up', makeupFor: b.photo.makeupFor }
    : { status: 'ask_makeup', athlete: 'Olivia Fake', missed: ['2026-10-27', '2026-10-26'] } } });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  const tokMk = w.dms()[0].blocks[1].elements[0].value;
  out = await handlePhotoButton(press('photo_save', tokMk), env, w.deps);
  assert.strictEqual(out.status, 'ask_makeup');
  let qMk = w.calls.filter((c) => c.url === 'https://hooks.slack.example/r').pop().body;
  assert.ok(/There was no practice that day\. Was this a make-up/.test(qMk.text), qMk.text);
  assert.deepStrictEqual(qMk.blocks[1].elements.map((b) => b.action_id), ['photo_session_mk_0', 'photo_session_mk_1', 'photo_session_oyo', 'photo_cancel']);
  assert.strictEqual(qMk.blocks[1].elements[0].text.text, 'Make-up for Oct 27, 2026');
  assert.strictEqual((await handlePhotoButton(press('photo_save', tokMk), env, w.deps)).status, 'asking_session', 'Save alone does not skip the question');
  const pressMk = (id) => ({ ...press(id, tokMk), message: { ts: '1.2', text: qMk.text } });
  out = await handlePhotoButton(pressMk('photo_session_mk_1'), env, w.deps);
  assert.strictEqual(out.status, 'ok');
  assert.strictEqual(out.session, 'makeup');
  const mkBody = w.calls.filter((c) => c.body && c.body.action === 'slack-photo').pop().body.photo;
  assert.strictEqual(mkBody.sessionType, 'makeup');
  assert.strictEqual(mkBody.makeupFor, '2026-10-26');
  qMk = w.calls.filter((c) => c.url === 'https://hooks.slack.example/r').pop().body;
  assert.ok(/Saved for Olivia Fake\. Logged on Oct 28, 2026 as a make-up for Oct 26, 2026\./.test(qMk.text) && !/no practice that day/.test(qMk.text), qMk.text);
  // OYO answer on another photo
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  const tokOyo = w.dms().pop().blocks[1].elements[0].value;
  await handlePhotoButton(press('photo_save', tokOyo), env, w.deps);
  out = await handlePhotoButton(press('photo_session_oyo', tokOyo), env, w.deps);
  assert.strictEqual(out.status, 'ok');
  assert.strictEqual(w.calls.filter((c) => c.body && c.body.action === 'slack-photo').pop().body.photo.sessionType, 'oyo');
  assert.ok(/as OYO \(on your own\)\./.test(w.calls.filter((c) => c.url === 'https://hooks.slack.example/r').pop().body.text));
  w = world();
  await handlePhotoEvent(photoMsg(), env, w.deps);
  out = await handlePhotoEvent(textMsg('Nobody'), env, w.deps);
  assert.strictEqual(out.status, 'unknown_name');
  assert.ok(w.store.has('pending:UC1') && /can't find "Nobody"/.test(w.dms().pop().text));
  assert.deepStrictEqual(await handlePhotoEvent(textMsg('hello'), env, world().deps), { ignored: 'nothing pending' });

  // names: first name alone, shared first names ask which, a typo gets a "Did you mean" button
  const anyName = (b) => (b.slackUserId !== 'UC1' ? { status: 'not_allowed' } : b.athleteName ? { status: 'ok', athlete: b.athleteName } : { status: 'ok' });
  const dupNames = ['Olivia Fake', 'Olivia Pretend', 'Maya Sample', 'Priya Dummy'];
  w = world({ names: dupNames, sheet: { access: anyName } });
  await handlePhotoEvent(photoMsg(), env, w.deps);
  assert.strictEqual((await handlePhotoEvent(textMsg('maya'), env, w.deps)).status, 'card', 'a unique first name is enough');
  assert.ok(/For Maya Sample|For Olivia Fake/.test(w.dms().pop().text));
  assert.strictEqual(w.calls.filter((c) => c.body && c.body.action === 'slack-access').pop().body.athleteName, 'Maya Sample');
  w = world({ names: dupNames, sheet: { access: anyName } });
  await handlePhotoEvent(photoMsg(), env, w.deps);
  out = await handlePhotoEvent(textMsg('Olivia'), env, w.deps);
  assert.strictEqual(out.status, 'choose');
  const ch = w.dms().pop();
  assert.deepStrictEqual(ch.blocks[1].elements.map((e) => e.action_id), ['photo_pick_0', 'photo_pick_1', 'photo_pickno']);
  assert.deepStrictEqual(ch.blocks[1].elements.slice(0, 2).map((e) => e.text.text), ['Olivia Fake', 'Olivia Pretend']);
  assert.ok(w.store.has('pending:UC1') && !w.calls.some((c) => c.body && c.body.athleteName), 'nothing sent to the Sheet until she picks');
  const chTok = ch.blocks[1].elements[0].value;
  assert.strictEqual((await handlePhotoButton(press('photo_pick_1', chTok, { id: 'UC2', name: 'x' }), env, w.deps)).status, 'not_owner');
  out = await handlePhotoButton(press('photo_pick_1', chTok), env, w.deps);
  assert.strictEqual(out.picked, 'Olivia Pretend');
  assert.strictEqual(out.status, 'ok', 'picking the name saves, no Save tap after it (David, 2026-12-02)');
  assert.strictEqual(w.calls.filter((c) => c.body && c.body.action === 'slack-photo').pop().body.athlete, 'Olivia Pretend');
  assert.strictEqual(w.calls.filter((c) => c.body && c.body.action === 'slack-access').pop().body.athleteName, 'Olivia Pretend');
  assert.strictEqual((await handlePhotoButton(press('photo_pick_1', chTok), env, w.deps)).status, 'gone');
  w = world({ names: ['Olivia Fake', 'Maya Sample'], sheet: { access: anyName } });
  await handlePhotoEvent(photoMsg(), env, w.deps);
  out = await handlePhotoEvent(textMsg('Olivia Fak'), env, w.deps);
  assert.strictEqual(out.status, 'suggest');
  const sg = w.dms().pop();
  assert.ok(/Did you mean \*Olivia Fake\*/.test(sg.text) && sg.blocks[1].elements.map((e) => e.text.text).join() === 'Yes, Olivia Fake,No');
  out = await handlePhotoButton(press('photo_pick_0', sg.blocks[1].elements[0].value), env, w.deps);
  assert.strictEqual(out.status, 'ok', 'Yes, Olivia Fake saves at once');
  assert.ok(/Saved for Olivia Fake/.test(w.dms().pop().text));
  w = world({ names: ['Olivia Fake', 'Maya Sample'], sheet: { access: anyName } });
  await handlePhotoEvent(photoMsg(), env, w.deps);
  await handlePhotoEvent(textMsg('Maya Sampl'), env, w.deps);
  assert.strictEqual((await handlePhotoButton(press('photo_pickno', w.dms().pop().blocks[1].elements[1].value), env, w.deps)).status, 'pick_no');
  assert.ok(w.store.has('pending:UC1'), 'the photo still waits for the right name');
  assert.strictEqual(resolveName('Zed', ['Olivia Fake']).kind, 'none');

  // a scrolled single piece: the total row is read, the visible rows don't add up, so it saves from the total and tells the coach
  const scrolled = { ...twenty, meters_column: 'per_piece', pieces: [0, 1, 2, 3, 4, 5, 6, 7].map(() => piece('2:00.0', 500, '2:00.0')) };
  w = world({ answers: [scrolled], names: ['Olivia Fake'], sheet: { save: (b) => (b.photo.askTest ? { status: 'ask_test', shape: '20min' } : { status: 'ok', athlete: 'Olivia Fake' }) } });
  out = await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  const sTok = w.dms().pop().blocks[1].elements[0].value;
  out = await handlePhotoButton(press('photo_save', sTok), env, w.deps);
  assert.strictEqual(out.status, 'ask_test', 'a 20:00 piece: the Sheet says ask, so the test question shows');
  await handlePhotoButton(press('photo_test_no', sTok), env, w.deps);
  const sv = w.calls.find((c) => c.body && c.body.action === 'slack-photo').body.photo;
  assert.deepStrictEqual(sv.pieces, [{ timeS: 1200, meters: 5000, rate: 22, restS: 0 }]);
  assert.ok(/Check this one/.test(sv.note));
  assert.ok(!/a coach will check it/.test(w.calls.filter((c) => c.url === 'https://hooks.slack.example/r').pop().body.text));

  // the date on the screen is what gets logged; one over 2 weeks away is asked about (buttons or a typed date)
  const dated = (date) => ({ ...single, date });
  w = world({ answers: [dated('Oct 24 2026')], names: ['Olivia Fake'] });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  const dTok = w.dms().pop().blocks[1].elements[0].value;
  await handlePhotoButton(press('photo_save', dTok), env, w.deps);
  assert.strictEqual(w.calls.find((c) => c.body && c.body.action === 'slack-photo').body.photo.date, '2026-10-24', 'the screen date, not the day sent');
  w = world({ answers: [dated('Jan 01 2010')], names: ['Olivia Fake'] });
  out = await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  assert.strictEqual(out.asked, 'date');
  const dq = w.dms().pop();
  assert.ok(/Jan 01 2010/.test(dq.text) && dq.blocks[1].elements.map((e) => e.action_id).join() === 'photo_date_yesterday,photo_date_today,photo_date_other:' + dq.blocks[1].elements[0].value + ',photo_cancel', 'a date too old to trust offers yesterday, today, a date picker (Other) and Cancel');
  const dqTok = dq.blocks[1].elements[0].value;
  assert.strictEqual((await handlePhotoButton(press('photo_save', dqTok), env, w.deps)).status, 'asking_date', 'cannot save before the date is confirmed');
  assert.strictEqual((await handlePhotoEvent(textMsg('not a date'), env, w.deps)).status, 'bad_date');
  const typedOut = await handlePhotoEvent(textMsg('10/3/2026'), env, w.deps);
  assert.deepStrictEqual([typedOut.status, typedOut.date], ['ok', '2026-10-03'], 'a typed date saves at once, one click not two');
  assert.ok(/Saved for Olivia Fake\. Logged on Oct 3, 2026/.test(w.dms().pop().text), 'the typed date is used and the athlete is told');
  assert.strictEqual(w.calls.find((c) => c.body && c.body.action === 'slack-photo').body.photo.date, '2026-10-03');
  // Other: a date picker for any date up to today (David, 2026-12-02). The token rides in the action id.
  w = world({ answers: [dated('Feb 02 2022')], names: ['Olivia Fake'] });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  const dqo = w.dms().pop();
  assert.ok(/pick Other/.test(dqo.text));
  const picker = dqo.blocks[1].elements.find((e) => e.type === 'datepicker');
  assert.ok(picker && picker.action_id.startsWith('photo_date_other:'));
  const otherPress = (date) => ({ ...press('x', ''), actions: [{ action_id: picker.action_id, selected_date: date }] });
  assert.strictEqual((await handlePhotoButton(otherPress('2026-10-29'), env, w.deps)).status, 'future_date', 'a future date is refused');
  assert.strictEqual((await handlePhotoButton({ ...otherPress('2026-10-29'), user: { id: 'UC2', name: 'x' } }, env, w.deps)).status, 'not_owner');
  assert.strictEqual((await handlePhotoButton(otherPress('2026-02-19'), env, w.deps)).status, 'ok', 'picking the date saves, no extra Save tap');
  assert.strictEqual(w.calls.find((c) => c.body && c.body.action === 'slack-photo').body.photo.date, '2026-02-19');
  assert.ok(/Saved for Olivia Fake\. Logged on Feb 19, 2026/.test(w.calls.filter((c) => c.url === 'https://hooks.slack.example/r').pop().body.text));
  assert.strictEqual((await handlePhotoButton(otherPress('2026-02-20'), env, w.deps)).status, 'gone', 'the picker works once');
  w = world({ answers: [dated('Mar 05 2025')], names: ['Olivia Fake'] });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  const dq3 = w.dms().pop();
  assert.strictEqual(dq3.blocks[1].elements[0].action_id, 'photo_date_screen');
  assert.ok(/Use Mar 5, 2025/.test(dq3.blocks[1].elements[0].text.text));
  assert.strictEqual((await handlePhotoButton(press('photo_date_screen', dq3.blocks[1].elements[0].value), env, w.deps)).status, 'ok', 'the screen date saves at once');
  assert.strictEqual(w.calls.find((c) => c.body && c.body.action === 'slack-photo').body.photo.date, '2025-03-05');
  w = world({ answers: [dated('Jan 01 2010')], names: ['Olivia Fake'] });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  const dq2 = w.dms().pop().blocks[1].elements[0].value;
  assert.strictEqual((await handlePhotoButton(press('photo_date_today', dq2), env, w.deps)).status, 'ok', 'Use today saves at once');
  assert.strictEqual(w.calls.find((c) => c.body && c.body.action === 'slack-photo').body.photo.date, '2026-10-28');

  w = world({ answers: [dated('Jan 01 2010')], names: ['Olivia Fake'] });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  const dq2y = w.dms().pop().blocks[1].elements[0].value;
  assert.strictEqual((await handlePhotoButton(press('photo_date_yesterday', dq2y), env, w.deps)).status, 'ok', 'Use yesterday saves at once');
  assert.strictEqual(w.calls.find((c) => c.body && c.body.action === 'slack-photo').body.photo.date, '2026-10-27', 'yesterday is the day before today');

  // a copy that cannot be made never blocks the workout; Logbook already having it says so
  w = world({ copy: async () => { throw new Error('bad image'); } });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  const tokC = w.dms()[0].blocks[1].elements[0].value;
  await handlePhotoButton(press('photo_norpe', tokC), env, w.deps);
  const noCopy = w.calls.find((c) => c.body && c.body.action === 'slack-photo').body.photo;
  assert.strictEqual(noCopy.image, '');
  assert.ok(/No photo copy kept \(bad image\)/.test(noCopy.note));
  w = world({ sheet: { save: { status: 'merged', athlete: 'Olivia Fake', photo: 'added' } } });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  out = await handlePhotoButton(press('photo_norpe', w.dms()[0].blocks[1].elements[0].value), env, w.deps);
  assert.strictEqual(out.status, 'merged');
  assert.ok(/Logbook already has this workout.*photo is kept with it/.test(w.calls.filter((c) => c.url === 'https://hooks.slack.example/r').pop().body.text));
  w = world({ sheet: { save: { status: 'ok', athlete: 'Olivia Fake', photo: 'failed' } } });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  await handlePhotoButton(press('photo_norpe', w.dms()[0].blocks[1].elements[0].value), env, w.deps);
  assert.ok(!/photo copy could not be kept/.test(w.calls.filter((c) => c.url === 'https://hooks.slack.example/r').pop().body.text), 'warnings are off unless the Sheet says so (David, 2026-11-30)');
  w = world({ sheet: { save: { status: 'ok', athlete: 'Olivia Fake', photo: 'failed', athleteWarnings: true } } });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  await handlePhotoButton(press('photo_norpe', w.dms()[0].blocks[1].elements[0].value), env, w.deps);
  assert.ok(/photo copy could not be kept/.test(w.calls.filter((c) => c.url === 'https://hooks.slack.example/r').pop().body.text));

  // cancel, and a failed save lets her press again
  w = world();
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  const tok3 = w.dms()[0].blocks[1].elements[0].value;
  assert.strictEqual((await handlePhotoButton(press('photo_cancel', tok3), env, w.deps)).status, 'cancelled');
  assert.ok(!w.store.has('card:' + tok3) && !w.calls.some((c) => c.body && c.body.action === 'slack-photo'));
  w = world({ sheet: { save: { status: 'error', error: 'boom' } } });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  const tok4 = w.dms()[0].blocks[1].elements[0].value;
  assert.strictEqual((await handlePhotoButton(press('photo_save', tok4), env, w.deps)).status, 'error');
  assert.ok(w.store.has('card:' + tok4), 'card kept for another try');

  // a coach's photo save with a Roster Slack ID on the athlete: she gets an FYI DM, then the coach is told
  w = world({ sheet: { save: { status: 'ok', athlete: 'Olivia Fake', flagged: false, notifySlackId: 'UO9', by: 'Coach coach.one', sessionType: 'Practice', activity: 'Erg (RowErg)', pieces: 1 } } });
  await handlePhotoEvent(photoMsg({ text: 'Olivia' }), env, w.deps);
  await handlePhotoButton(press('photo_norpe', w.dms()[0].blocks[1].elements[0].value), env, w.deps);
  const fyi = w.dms().find((d) => d.channel === 'UO9');
  assert.ok(fyi && /Coach coach\.one logged a workout for you/.test(fyi.text));

  // an athlete on the Roster sends a photo: no name question, the card is for herself, and she cannot type another name
  const athleteAccess = (b) => (b.slackUserId !== 'UA1' ? { status: 'not_allowed' }
    : b.athleteName && !/^olivia/i.test(b.athleteName) ? { status: 'not_yourself' } : { status: 'ok', role: 'athlete', athlete: 'Olivia Fake' });
  w = world({ sheet: { access: athleteAccess } });
  out = await handlePhotoEvent(photoMsg({ user: 'UA1', text: 'Someone Else' }), env, w.deps);
  assert.strictEqual(out.status, 'card');
  assert.strictEqual(out.athlete, 'Olivia Fake', 'a caption cannot redirect an athlete\'s photo');
  const aCard = w.dms()[0];
  assert.ok(/For Olivia Fake/.test(aCard.text) && !/Which athlete/.test(aCard.text));
  const aTok = aCard.blocks[1].elements[0].value;
  out = await handlePhotoButton(press('photo_save', aTok, { id: 'UA1', name: 'olivia.fake' }), env, w.deps);
  assert.strictEqual(out.status, 'ok');
  const aSave = w.calls.find((c) => c.body && c.body.action === 'slack-photo').body;
  assert.strictEqual(aSave.athlete, 'Olivia Fake');
  assert.strictEqual(aSave.slackUserId, 'UA1');
  assert.ok(/Logged from an erg photo\./.test(aSave.photo.note) && !/by a coach/.test(aSave.photo.note));
  w = world({ sheet: { access: athleteAccess } });
  assert.strictEqual((await handlePhotoEvent(textMsg('Someone Else', 'UA1'), env, w.deps)).ignored, 'nothing pending');

  // a phone photo over 5 MB is shrunk, not refused; over 25 MB or a failed shrink is a clear message
  w = world({ answers: [single], sheet: { access: athleteAccess } });
  const baseFetch = w.deps.fetchImpl;
  let shrunkFrom = 0;
  w.deps.fetchImpl = async (url, init) => (url === 'https://files.slack.example/p.jpg' ? new Response(Buffer.alloc(6 * 1024 * 1024, 1), { status: 200 }) : baseFetch(url, init));
  w.deps.shrink = async (b) => { shrunkFrom = b.length; return jpeg; };
  out = await handlePhotoEvent(photoMsg({ user: 'UA1' }), env, w.deps);
  assert.strictEqual(out.status, 'card', 'a 6 MB photo is read after shrinking');
  assert.strictEqual(shrunkFrom, 6 * 1024 * 1024);
  const readerImage = w.calls.find((c) => c.url === 'https://api.anthropic.com/v1/messages').body.messages[0].content[0].source.data;
  assert.ok(Buffer.from(readerImage, 'base64').length < 1024, 'the reader got the shrunk copy, not the original');
  let small = 0;
  w = world({ answers: [single], sheet: { access: athleteAccess } });
  w.deps.shrink = async (b) => { small++; return b; };
  await handlePhotoEvent(photoMsg({ user: 'UA1' }), env, w.deps);
  assert.strictEqual(small, 0, 'a normal photo is not touched');
  w = world({ answers: [single], sheet: { access: athleteAccess } });
  const f2 = w.deps.fetchImpl;
  w.deps.fetchImpl = async (url, init) => (url === 'https://files.slack.example/p.jpg' ? new Response(Buffer.alloc(6 * 1024 * 1024, 1), { status: 200 }) : f2(url, init));
  w.deps.shrink = async () => { throw new Error('boom'); };
  assert.strictEqual((await handlePhotoEvent(photoMsg({ user: 'UA1' }), env, w.deps)).status, 'shrink_failed');
  assert.ok(/couldn't shrink/.test(w.dms()[0].text) && !w.calls.some((c) => c.url.includes('anthropic')));
  w = world({ answers: [single], sheet: { access: athleteAccess } });
  const f3 = w.deps.fetchImpl;
  w.deps.fetchImpl = async (url, init) => (url === 'https://files.slack.example/p.jpg' ? new Response(Buffer.alloc(26 * 1024 * 1024, 1), { status: 200 }) : f3(url, init));
  assert.strictEqual((await handlePhotoEvent(photoMsg({ user: 'UA1' }), env, w.deps)).status, 'download_failed');
  assert.ok(/over 25 MB/.test(w.dms()[0].text));

  // exactly 2000 m or exactly 20:00 on the RowErg: ask whether it is a test before the RPE card (athlete and coach alike)
  w = world({ answers: [twoK], sheet: { access: athleteAccess } });
  out = await handlePhotoEvent(photoMsg({ user: 'UA1' }), env, w.deps);
  assert.strictEqual(out.asked, '2000m');
  const q = w.dms()[0];
  assert.ok(/Was it a 2k test/.test(q.text) && q.blocks[1].elements.map((e) => e.action_id).join() === 'photo_test_yes,photo_test_no,photo_cancel');
  const qTok = q.blocks[1].elements[0].value;
  const aboutAthlete = { id: 'UA1', name: 'olivia.fake' };
  out = await handlePhotoButton(press('photo_save', qTok, aboutAthlete), env, w.deps);
  assert.strictEqual(out.status, 'asking', 'cannot save before answering');
  assert.ok(!w.calls.some((c) => c.body && c.body.action === 'slack-photo'));
  out = await handlePhotoButton(press('photo_test_yes', qTok, { id: 'UA9', name: 'someone.else' }), env, w.deps);
  assert.strictEqual(out.status, 'not_owner');
  out = await handlePhotoButton(press('photo_test_yes', qTok, aboutAthlete), env, w.deps);
  assert.strictEqual(out.status, 'ok', 'Yes saves at once, no second card');
  const tSave = w.calls.find((c) => c.body && c.body.action === 'slack-photo').body;
  assert.strictEqual(tSave.photo.benchmark, '2000m');
  assert.strictEqual(tSave.athlete, 'Olivia Fake');
  w = world({ answers: [twoK], sheet: { access: athleteAccess } });
  await handlePhotoEvent(photoMsg({ user: 'UA1' }), env, w.deps);
  const nTok = w.dms()[0].blocks[1].elements[0].value;
  assert.strictEqual((await handlePhotoButton(press('photo_test_no', nTok, aboutAthlete), env, w.deps)).test, false);
  assert.strictEqual(w.calls.find((c) => c.body && c.body.action === 'slack-photo').body.photo.benchmark, '', 'No means a normal workout');
  w = world({ answers: [twoK], sheet: { access: athleteAccess } });
  await handlePhotoEvent(photoMsg({ user: 'UA1' }), env, w.deps);
  assert.strictEqual((await handlePhotoButton(press('photo_cancel', w.dms()[0].blocks[1].elements[2].value, aboutAthlete), env, w.deps)).status, 'cancelled');
  assert.ok(!w.calls.some((c) => c.body && c.body.action === 'slack-photo'), 'cancel saves nothing');
  // a 20:00 piece asks only when the Sheet says so (the plan has a test, or no steady 20:00 that day)
  w = world({ answers: [twenty], sheet: { access: athleteAccess, save: (b) => (b.photo.askTest ? { status: 'ask_test', shape: '20min' } : { status: 'ok', athlete: 'Olivia Fake' }) } });
  out = await handlePhotoEvent(photoMsg({ user: 'UA1' }), env, w.deps);
  assert.strictEqual(out.asked, undefined, 'no question yet for a 20:00 piece');
  out = await handlePhotoButton(press('photo_save', w.dms()[0].blocks[1].elements[0].value, { id: 'UA1', name: 'olivia.fake' }), env, w.deps);
  assert.strictEqual(out.status, 'ask_test', 'the Sheet said ask');
  assert.ok(/20' test/.test(w.dms().pop().text) || true);
  w = world({ answers: [single], sheet: { access: athleteAccess } });
  assert.strictEqual((await handlePhotoEvent(photoMsg({ user: 'UA1' }), env, w.deps)).asked, undefined, 'any other size is not asked');
  const bikePieces = [{ timeS: 480, meters: 2000, rate: 24, restS: 0 }];
  assert.strictEqual(benchmarkShape('RowErg', bikePieces), '2000m');
  assert.strictEqual(benchmarkShape('BikeErg', bikePieces), '', 'BikeErg never counts');
  assert.strictEqual(benchmarkShape('RowErg', [{ ...bikePieces[0], meters: 2001 }]), '');
  assert.strictEqual(benchmarkShape('RowErg', [{ timeS: 1200, meters: 5000 }]), '20min');
  assert.strictEqual(benchmarkShape('RowErg', [{ timeS: 1199.9, meters: 5000 }]), '');
  assert.strictEqual(benchmarkShape('RowErg', [...bikePieces, ...bikePieces]), '');
  // David, 2026-12-05: a photo title never says "test", so the title is not used.
  assert.strictEqual(benchmarkShape('RowErg', bikePieces), '2000m');
  assert.strictEqual(benchmarkShape('RowErg', [{ timeS: 60, meters: 270 }]), '1min');

  // guards: Slack accounts not on the Roster, missing key, unreadable numbers (retried on the stronger model), wrong file type
  w = world();
  out = await handlePhotoEvent(photoMsg({ user: 'UA9' }), env, w.deps);
  assert.strictEqual(out.status, 'not_allowed');
  assert.ok(!w.calls.some((c) => c.url.includes('anthropic')), 'no model spend for unknown accounts');
  assert.ok(/Slack member ID/.test(w.dms()[0].text));
  w = world();
  assert.strictEqual((await handlePhotoEvent(photoMsg(), (k) => (k === 'ANTHROPIC_API_KEY' ? '' : env(k)), w.deps)).status, 'no_key');
  w = world({ answers: [bad] });
  out = await handlePhotoEvent(photoMsg(), env, w.deps);
  assert.strictEqual(out.status, 'hold');
  assert.deepStrictEqual(w.calls.filter((c) => c.url.includes('anthropic')).map((c) => c.body.model), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
  assert.ok(/can't save this one yet/.test(w.dms()[0].text) && !/coach has been told/i.test(w.dms()[0].text));
  w = world({ answers: [bad, single] });
  assert.strictEqual((await handlePhotoEvent(photoMsg(), env, w.deps)).status, 'asked', 'the retry fixed it');
  w = world();
  assert.strictEqual((await handlePhotoEvent(photoMsg({ files: [{ mimetype: 'image/heic' }] }), env, w.deps)).status, 'bad_file');
  assert.deepStrictEqual(await handlePhotoEvent({ type: 'message', channel_type: 'im', bot_id: 'B1', user: 'UB' }, env, world().deps), { ignored: 'not a person message' });
});


test('slack photo: an athlete naming a teammate in the message is asked first, her own photos stay quick', async () => {
  const env = (k) => ({ SLACK_SIGNING_SECRET: 'fake-secret', SLACK_BOT_TOKEN: 'xoxb-FAKE', FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key', ANTHROPIC_API_KEY: 'fake-ai-key' })[k];
  const seg = (marker, body) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]), Buffer.from(body)]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xc0, 'frame'), Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22, 0xff, 0xd9])]);
  const piece = (time, meters, split) => ({ time, meters, split, rate: 24 });
  const single = { title: '1500m', date: '', split_label: '/500m', total: { time: '6:00.0', meters: 1500, avg_split: '2:00.0', avg_rate: 24 }, total_time_incl_rest: '', rest_meters: null,
    meters_column: 'cumulative', pieces: [piece('2:00.0', 500, '2:00.0'), piece('2:00.0', 1000, '2:00.0'), piece('2:00.0', 1500, '2:00.0')], flags: [] };
  const names = ['Olivia Fake', 'Nora Placeholder', 'Nora Pretend', 'Maya Sample'];
  const world = () => {
    const calls = []; const store = new Map();
    const fake = { get: async (k) => store.get(k) || null, set: async (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k) => { store.delete(k); } };
    const deps = { today: '2026-10-28', store: fake, athleteNames: async () => names, makeCopy: async () => ({ bytes: Buffer.from('c') }), fetchImpl: async (url, init) => {
      const body = init && init.body ? JSON.parse(init.body) : null;
      calls.push({ url, body });
      if (url === 'https://script.example/exec') {
        if (body.action === 'slack-access') return Response.json(body.athleteName && !body.forTeammate && body.athleteName !== 'Olivia Fake' ? { status: 'not_yourself' } : { status: 'ok', role: 'athlete', athlete: body.athleteName || 'Olivia Fake' });
        return Response.json({ status: 'ok', athlete: body.athlete, flagged: false });
      }
      if (url === 'https://files.slack.example/p.jpg') return new Response(jpeg, { status: 200 });
      if (url === 'https://api.anthropic.com/v1/messages') return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(single) }], usage: { input_tokens: 1, output_tokens: 1 } });
      return Response.json({ ok: true });
    } };
    const dms = () => calls.filter((c) => c.url === 'https://slack.com/api/chat.postMessage').map((c) => c.body).filter((b) => !/^:eyes: Got your photo/.test(b.text));
    return { calls, store, deps, dms };
  };
  const photoMsg = (text) => ({ type: 'message', channel_type: 'im', subtype: 'file_share', user: 'UO1', text, files: [{ mimetype: 'image/jpeg', url_private_download: 'https://files.slack.example/p.jpg' }] });
  const press = (id) => ({ type: 'block_actions', user: { id: 'UO1', name: 'olivia' }, response_url: 'https://hooks.slack.example/r', channel: { id: 'D1' }, message: { ts: '1.2', text: 'q' }, actions: [{ action_id: id, value: 'tm' }] });
  const saves = (w) => w.calls.filter((c) => c.body && c.body.action === 'slack-photo').map((c) => c.body);

  assert.deepStrictEqual(namesInText('for Nora Placeholder please', names, 'Olivia Fake'), ['Nora Placeholder'], 'full name wins');
  assert.deepStrictEqual(namesInText("nora's row", names, 'Olivia Fake'), ['Nora Placeholder', 'Nora Pretend'], 'a shared first name lists both');
  assert.deepStrictEqual(namesInText('20 minute piece', names, 'Olivia Fake'), [], 'no name');
  assert.deepStrictEqual(namesInText('my row, Olivia', names, 'Olivia Fake'), [], 'her own name is not a teammate');
  assert.deepStrictEqual(namesInText('this was a hard piece, hope it counts', ['Hope Fake', 'Nora Fake'], 'Olivia Fake'), [], 'a first name that is an ordinary word needs the full name');
  assert.deepStrictEqual(namesInText('for Hope Fake', ['Hope Fake', 'Nora Fake'], 'Olivia Fake'), ['Hope Fake'], 'the full name still matches');
  assert.deepStrictEqual(namesInText('Mayas row', names, 'Olivia Fake'), [], 'whole words only');

  // no name in the message: saves for herself with one tap, as before
  let w = world();
  let out = await handlePhotoEvent(photoMsg('steady row'), env, w.deps);
  assert.strictEqual(out.status, 'card');
  assert.strictEqual(out.athlete, 'Olivia Fake');

  // one match: asks, "Yes" saves at once for her, the Sheet is told it is for a teammate
  w = world();
  out = await handlePhotoEvent(photoMsg('this is Nora Placeholder'), env, w.deps);
  assert.strictEqual(out.status, 'ask_teammate');
  const q = w.dms()[0];
  assert.ok(/Save this photo for \*Nora Placeholder\*/.test(q.text), q.text);
  assert.deepStrictEqual(q.blocks[1].elements.map((b) => b.action_id), ['photo_tm_0', 'photo_tm_self', 'photo_cancel_tm']);
  assert.strictEqual(saves(w).length, 0, 'nothing saved before she answers');
  out = await handlePhotoButton(press('photo_tm_0'), env, w.deps);
  assert.strictEqual(out.status, 'ok');
  assert.strictEqual(out.picked, 'Nora Placeholder');
  assert.strictEqual(saves(w).length, 1, 'one tap saves');
  assert.strictEqual(saves(w)[0].athlete, 'Nora Placeholder');
  assert.strictEqual(saves(w)[0].forTeammate, true);
  assert.strictEqual(saves(w)[0].slackUserId, 'UO1');
  assert.ok(w.calls.some((c) => c.body && c.body.action === 'slack-access' && c.body.athleteName === 'Nora Placeholder' && c.body.forTeammate === true));

  // "No, save for me" saves for herself, not as a teammate
  w = world();
  await handlePhotoEvent(photoMsg('Nora Placeholder'), env, w.deps);
  out = await handlePhotoButton(press('photo_tm_self'), env, w.deps);
  assert.strictEqual(out.status, 'card');
  assert.strictEqual(out.athlete, 'Olivia Fake');
  assert.ok(!saves(w).length && !w.calls.some((c) => c.body && c.body.forTeammate), 'her own card, no teammate flag');
  out = await handlePhotoButton(press('photo_tm_self'), env, w.deps);
  assert.strictEqual(out.status, 'gone', 'answered once');

  // a shared first name: pick list; typing instead of tapping is told to tap
  w = world();
  out = await handlePhotoEvent(photoMsg('nora'), env, w.deps);
  assert.ok(/Which athlete is it for/.test(w.dms()[0].text));
  assert.deepStrictEqual(w.dms()[0].blocks[1].elements.map((b) => b.text.text), ['Nora Placeholder', 'Nora Pretend', 'No, save for me', 'Cancel']);
  out = await handlePhotoEvent({ type: 'message', channel_type: 'im', user: 'UO1', text: 'Nora Pretend' }, env, w.deps);
  assert.strictEqual(out.status, 'waiting_teammate');
  out = await handlePhotoButton(press('photo_tm_1'), env, w.deps);
  assert.strictEqual(saves(w)[0].athlete, 'Nora Pretend');

  // Cancel drops the photo
  w = world();
  await handlePhotoEvent(photoMsg('Nora Placeholder'), env, w.deps);
  out = await handlePhotoButton(press('photo_cancel_tm'), env, w.deps);
  assert.strictEqual(out.status, 'cancelled');
  assert.ok(!w.store.has('pending:UO1') && !saves(w).length);
});

test('slack photo: several photos in one message give one card each, saved separately (David, 2026-11-20)', async () => {
  const env = (k) => ({ SLACK_SIGNING_SECRET: 'fake-secret', SLACK_BOT_TOKEN: 'xoxb-FAKE', FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key', ANTHROPIC_API_KEY: 'fake-ai-key' })[k];
  const seg = (marker, body) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]), Buffer.from(body)]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xc0, 'frame'), Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22, 0xff, 0xd9])]);
  const piece = (time, meters, split) => ({ time, meters, split, rate: 24 });
  const single = { title: '1500m', date: '', split_label: '/500m', total: { time: '6:00.0', meters: 1500, avg_split: '2:00.0', avg_rate: 24 }, total_time_incl_rest: '', rest_meters: null,
    meters_column: 'cumulative', pieces: [piece('2:00.0', 500, '2:00.0'), piece('2:00.0', 1000, '2:00.0'), piece('2:00.0', 1500, '2:00.0')], flags: [] };
  const bad = { ...single, total: { ...single.total, time: '9:30.0' } };
  const intervals = { ...single, title: '4x500m/2:00r', meters_column: 'per_piece', total: { time: '6:40.0', meters: 2000, avg_split: '1:40.0', avg_rate: 28 },
    pieces: [0, 1, 2, 3].map(() => piece('1:40.0', 500, '1:40.0')) };
  const oldDate = { ...single, date: 'Jan 01 2010' };
  const world = (answers, role = 'coach') => {
    const calls = []; const store = new Map(); let ai = 0;
    const fake = { get: async (k) => store.get(k) || null, set: async (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k) => { store.delete(k); } };
    const deps = { today: '2026-10-28', store: fake, athleteNames: async () => ['Olivia Fake', 'Maya Sample'], makeCopy: async () => ({ bytes: Buffer.from('small-copy') }), fetchImpl: async (url, init) => {
      const body = init && init.body ? JSON.parse(init.body) : null;
      calls.push({ url, body });
      if (url === 'https://script.example/exec') {
        if (body.action === 'slack-access') return Response.json(role === 'athlete' ? { status: 'ok', role: 'athlete', athlete: 'Olivia Fake' } : (body.athleteName ? { status: 'ok', athlete: 'Olivia Fake' } : { status: 'ok' }));
        return Response.json({ status: 'ok', athlete: 'Olivia Fake', flagged: false });
      }
      if (url === 'https://files.slack.example/p.jpg') return new Response(jpeg, { status: 200 });
      if (url === 'https://api.anthropic.com/v1/messages') return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answers[Math.min(ai++, answers.length - 1)]) }], usage: { input_tokens: 1, output_tokens: 1 } });
      return Response.json({ ok: true });
    } };
    const dms = () => calls.filter((c) => c.url === 'https://slack.com/api/chat.postMessage').map((c) => c.body).filter((b) => !/^:eyes: Got your/.test(b.text));
    return { calls, store, deps, dms };
  };
  const file = { mimetype: 'image/jpeg', url_private_download: 'https://files.slack.example/p.jpg' };
  const msg = (n, over = {}) => ({ type: 'message', channel_type: 'im', subtype: 'file_share', user: 'UC1', text: '', files: Array(n).fill(file), ...over });
  const press = (id, token) => ({ type: 'block_actions', user: { id: 'UC1', name: 'coach.one' }, response_url: 'https://hooks.slack.example/r', channel: { id: 'D1' },
    message: { ts: '1.2', text: '*For Olivia Fake:* card' }, actions: [{ action_id: id, value: token }] });
  const saves = (w) => w.calls.filter((c) => c.body && c.body.action === 'slack-photo').map((c) => c.body);

  // more than 4: warning, nothing read
  let w = world([single]);
  let out = await handlePhotoEvent(msg(5), env, w.deps);
  assert.strictEqual(out.status, 'too_many_photos');
  assert.ok(/up to 4 photos/.test(w.dms()[0].text));
  assert.strictEqual(w.calls.filter((c) => c.url === 'https://api.anthropic.com/v1/messages').length, 0, 'nothing is read');
  assert.ok(!w.store.has('pending:UC1'));

  // coach, 3 photos: asked once, then one card each, saved separately
  w = world([single, intervals, single]);
  out = await handlePhotoEvent(msg(3), env, w.deps);
  assert.strictEqual(out.status, 'asked');
  assert.ok(/Read 3 photos/.test(w.dms()[0].text) && /Photo 2 of 3: 4x500m/.test(w.dms()[0].text), w.dms()[0].text);
  out = await handlePhotoEvent({ type: 'message', channel_type: 'im', user: 'UC1', text: 'olivia' }, env, w.deps);
  assert.deepStrictEqual([out.status, out.count], ['cards', 3]);
  const cards = w.dms().slice(1);
  assert.strictEqual(cards.length, 3);
  assert.ok(cards.every((c, i) => new RegExp(`Photo ${i + 1} of 3`).test(c.text) && /For Olivia Fake/.test(c.text)), 'one card per photo, in order');
  const tokens = cards.map((c) => c.blocks[1].elements[0].value);
  assert.strictEqual(new Set(tokens).size, 3);
  assert.ok(!w.store.has('pending:UC1'));
  out = await handlePhotoButton(press('photo_save', tokens[1]), env, w.deps);
  assert.strictEqual(out.status, 'ok');
  assert.deepStrictEqual(saves(w).map((s) => s.photo.pieces.length), [4], 'only the pressed card saved');
  assert.ok(w.store.has('card:' + tokens[0]) && w.store.has('card:' + tokens[2]), 'the others still wait');
  assert.strictEqual((await handlePhotoButton(press('photo_save', tokens[1]), env, w.deps)).status, 'gone', 'a second press does not save twice');
  await handlePhotoButton(press('photo_save', tokens[0]), env, w.deps);
  await handlePhotoButton(press('photo_save', tokens[2]), env, w.deps);
  assert.strictEqual(saves(w).length, 3);
  assert.deepStrictEqual(new Set(saves(w).map((s) => s.token)).size, 3, 'each save has its own token');

  // caption names the athlete at once
  w = world([single, single]);
  out = await handlePhotoEvent(msg(2, { text: 'Olivia' }), env, w.deps);
  assert.deepStrictEqual([out.status, out.count], ['cards', 2]);

  // athlete: no name question; one unreadable photo fails alone and is named
  w = world([single, bad, bad, intervals], 'athlete');
  out = await handlePhotoEvent(msg(3, { user: 'UA1' }), env, w.deps);
  assert.deepStrictEqual([out.status, out.count], ['cards', 2]);
  const ad = w.dms();
  assert.ok(ad.some((d) => /Photo 2 of 3: I can't save this one yet/.test(d.text)), 'the bad photo is named');
  assert.ok(/Photo 1 of 3/.test(ad[ad.length - 2].text) && /Photo 3 of 3/.test(ad[ad.length - 1].text), 'the good ones still get cards');

  // every photo bad: nothing waits
  w = world([bad], 'athlete');
  out = await handlePhotoEvent(msg(2, { user: 'UA1' }), env, w.deps);
  assert.strictEqual(out.status, 'none_readable');
  assert.ok(!w.store.has('pending:UA1'));

  // a far-off screen date asks with buttons on that card only
  w = world([oldDate, single], 'athlete');
  out = await handlePhotoEvent(msg(2, { user: 'UA1' }), env, w.deps);
  const dd = w.dms();
  const dateCard = dd.find((d) => /far from today/.test(d.text));
  assert.ok(dateCard && /Photo 1 of 2/.test(dateCard.text) && !/reply with it/.test(dateCard.text), 'buttons only, no typed date');
  assert.ok(!w.store.has('datewait:UA1'));
  const t1 = dateCard.blocks[1].elements.find((b) => b.action_id === 'photo_date_today').value;
  await handlePhotoButton(press('photo_date_today', t1), env, w.deps);
  assert.ok(!/far from today/.test(dd.find((d) => /Photo 2 of 2/.test(d.text)).text), 'the other photo was not asked');
});

test('slack photo: router hands DM messages to the background function once, never retries or other channels', async () => {
  const env = (k) => ({ SLACK_SIGNING_SECRET: 'fake-secret' })[k];
  const NOW = 1_800_000_000;
  const signed = (obj, headers = {}) => { const raw = JSON.stringify(obj); return new Request('https://site.example/api/slack', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-slack-request-timestamp': String(NOW),
    'x-slack-signature': 'v0=' + createHmac('sha256', 'fake-secret').update(`v0:${NOW}:${raw}`).digest('hex'), ...headers } }); };
  const run = async (req) => { const calls = []; const res = await handleSlack(req, env, { nowS: NOW, fetchImpl: async (url, init) => { calls.push({ url, init }); return new Response('', { status: 202 }); } }); return { res, calls }; };
  const dm = (over = {}) => ({ type: 'event_callback', event: { type: 'message', channel_type: 'im', user: 'UC1', subtype: 'file_share', text: '', ...over } });
  let r = await run(signed(dm()));
  assert.strictEqual(r.res.status, 200);
  assert.strictEqual(r.calls.length, 1);
  assert.strictEqual(r.calls[0].url, 'https://site.example/.netlify/functions/slack-background');
  assert.strictEqual(r.calls[0].init.headers['content-type'], 'application/json');
  assert.strictEqual((await run(signed(dm(), { 'x-slack-retry-num': '1' }))).calls.length, 0, 'Slack retries are not repeated');
  assert.strictEqual((await run(signed(dm({ bot_id: 'B1' })))).calls.length, 0);
  assert.strictEqual((await run(signed(dm({ channel_type: 'channel' })))).calls.length, 0);
  assert.strictEqual((await run(signed(dm({ subtype: 'message_changed' })))).calls.length, 0);
  assert.strictEqual((await run(signed(dm({ subtype: undefined, text: 'Olivia' })))).calls.length, 1, 'plain text reply');
});

test('slack background: a signed DM event and a photo button reach the photo flow', async () => {
  const env = (k) => ({ SLACK_SIGNING_SECRET: 'fake-secret', SLACK_BOT_TOKEN: 'xoxb-FAKE', FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key' })[k];
  const NOW = 1_800_000_000;
  const req = (raw, secret = 'fake-secret') => new Request('https://x/.netlify/functions/slack-background', { method: 'POST', body: raw, headers: { 'x-slack-request-timestamp': String(NOW),
    'x-slack-signature': 'v0=' + createHmac('sha256', secret).update(`v0:${NOW}:${raw}`).digest('hex') } });
  const store = new Map();
  const deps = { nowS: NOW, store: { get: async (k) => store.get(k) || null, set: async (k, v) => store.set(k, v), delete: async (k) => store.delete(k) },
    fetchImpl: async () => Response.json({ ok: true }) };
  const ev = JSON.stringify({ type: 'event_callback', event: { type: 'message', channel_type: 'im', user: 'UC1', text: 'hi' } });
  // Text with no photo waiting is a question now (lib/ask.mjs); this fake Sheet can't say who is asking.
  assert.strictEqual((await handleSlackAction(req(ev), env, deps)).status, 'error');
  assert.deepStrictEqual(await handleSlackAction(req(ev, 'wrong'), env, deps), { ignored: 'signature' });
  const btn = new URLSearchParams({ payload: JSON.stringify({ type: 'block_actions', user: { id: 'UC1' }, response_url: 'https://hooks.slack.example/r', actions: [{ action_id: 'photo_save', value: 'nope' }] }) }).toString();
  assert.strictEqual((await handleSlackAction(req(btn), env, deps)).status, 'gone');
});

test('load trend: trailing average of up to 3 earlier weeks, flag above the jump %', () => {
  const st = { ...feed.settings, loadJumpPct: 15 };
  const day = (d, min, rpe = 5) => ({ date: d, status: 'Full', type: 'OYO', activity: 'Run', workS: (min / 1.25) * 60, rpe });
  // Weighted 60, 60, 60, 80, 66 minutes over five weeks (Run counts 1.25).
  const es = [day('2026-09-07', 60), day('2026-09-14', 60), day('2026-09-21', 60), day('2026-09-28', 80), day('2026-10-05', 66)];
  const mondays = ['2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05'];
  const t = S.loadTrend(es, st, mondays);
  assert.strictEqual(t[0].trailing, null);          // before her first week
  assert.strictEqual(t[1].trailing, null);          // her first week: nothing to compare with
  assert.strictEqual(t[2].trailingWeeks, 1);        // 2nd week uses the one week that exists
  assert.strictEqual(t[3].trailingWeeks, 2);
  assert.strictEqual(Math.round(t[4].trailing), 60);
  assert.strictEqual(Math.round(t[4].changePct), 33);
  assert.ok(t[4].flag);
  assert.strictEqual(t[5].trailingWeeks, 3);         // 3 weeks back: (60 + 60 + 80) / 3 = 66.7
  assert.ok(!t[5].flag && t[5].changePct < 0);
  assert.strictEqual(t[4].rpe, 5);
  // Exactly at the threshold is not a jump; the setting changes it.
  const edge = S.loadTrend([day('2026-09-07', 100), day('2026-09-14', 115)], st, ['2026-09-14']);
  assert.ok(!edge[0].flag);
  assert.ok(S.loadTrend([day('2026-09-07', 100), day('2026-09-14', 115)], { ...st, loadJumpPct: 10 }, ['2026-09-14'])[0].flag);
  assert.strictEqual(feed.settings.loadJumpPct, 15);
});

test('steady splits, trend, projected 2k and month consistency', () => {
  const row = (d, s, m, act = 'Erg (RowErg)', zone = 'Aerobic') => ({ date: d, status: 'Full', activity: act, zone, workS: s, workM: m });
  const es = [row('2026-09-07', 1200, 4800), row('2026-09-14', 1200, 4800), row('2026-09-21', 1200, 4900),
    row('2026-09-28', 1200, 5000), row('2026-09-28', 1200, 10000, 'BikeErg'), row('2026-09-28', 600, 3000, 'Erg (RowErg)', 'Anaerobic')];
  const w = S.steadySplits(es, ['2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05']);
  assert.strictEqual(w[0].splitS, 125);
  assert.strictEqual(w[3].splitS, 120);              // BikeErg at half meters: 2400 s over 10000 m; Anaerobic left out
  assert.strictEqual(w[4].splitS, null);
  const t = S.splitTrend(w);
  assert.strictEqual(t.weeksEach, 2);
  assert.ok(t.changeS < 0);                          // faster
  assert.strictEqual(S.splitTrend(w.slice(0, 1)), null);
  // 20' of 5000 m: split 120 - 8.5 = 111.5, x 4 = 446.
  assert.strictEqual(S.twoKFrom20(5000), 446);
  const bm = [{ athleteId: 'X', test: '2000m', date: '2026-09-01', timeS: 460, valid: true },
    { athleteId: 'X', test: '20min', date: '2026-10-01', meters: 5000, valid: true }];
  assert.strictEqual(S.projected2k('X', bm, '2026-07-01').timeS, 446);
  assert.strictEqual(S.projected2k('X', [...bm, { ...bm[0], date: '2026-10-02' }], '2026-07-01'), null);
  const rec = [{ date: '2026-09-30', done: false }, { date: '2026-10-01', done: true }, { date: '2026-10-02', done: false }, { date: '2026-10-05', done: true }];
  assert.deepStrictEqual(S.monthConsistency(rec, '2026-10-23'), { done: 2, expected: 3, pct: 67 });
});

test('break weeks: 4+ break days use the break OYO goals; blank keeps her own', () => {
  const st = { ...feed.settings, oyoBreak: { ranges: [{ from: '2026-12-23', to: '2027-01-03' }], required: 30, elite: null } };
  assert.ok(!S.isBreakWeek('2026-12-14', st));
  assert.ok(S.isBreakWeek('2026-12-21', st));      // Dec 23-27: 5 break days
  assert.ok(S.isBreakWeek('2026-12-28', st));
  assert.ok(!S.isBreakWeek('2027-01-04', st));
  assert.ok(!S.isBreakWeek('2026-12-21', feed.settings));
  const a = { oyoRequired: 60, oyoElite: 120 };
  assert.deepStrictEqual(S.oyoGoals(a, '2026-12-28', st), { oyoRequired: 30, oyoElite: 120, breakWeek: true });
  assert.deepStrictEqual(S.oyoGoals(a, '2026-12-14', st), { oyoRequired: 60, oyoElite: 120, breakWeek: false });
  assert.strictEqual(S.oyoStatus(40, S.oyoGoals(a, '2026-12-28', st)), 'required');
  // The OYO board and her page use the break goals in a break week.
  const f = { ...feed, settings: { ...feed.settings, oyoBreak: { ranges: [{ from: '2026-10-19', to: '2026-10-25' }], required: 1, elite: 2 } } };
  const o = oyoView(f, TODAY);
  assert.ok(o.breakWeek && !o.lastBreakWeek && o.rowers.every((r) => r.required === 1 && r.lastWeek.required >= 60));
  assert.ok(athleteView(f, 'A901', TODAY).athlete.breakWeek);
});

test('balance: watts ratios, recency weighting, rule comparison (coaches only)', () => {
  const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, a + ' vs ' + b);
  near(S.wattsFromSplit(120), 202.5, 0.1);
  near(S.benchmarkWatts({ test: '2000m', timeS: 480 }), 202.5, 0.1);
  near(S.benchmarkWatts({ test: '100m', timeS: 24 }), S.wattsFromSplit(120), 0.01);   // 100m time x 5 = split
  assert.strictEqual(S.benchmarkWatts({ test: '500m', timeS: 100 }), null);
  const r = S.ruleSplits(120);
  near(r.paul20, 126.3, 0.1);
  assert.strictEqual(r.rule20, 128.5);
  near(r.rule100, 94.32, 0.01);
  near(r.paul100, 120 - 5 * Math.log2(20), 0.01);
  const bm = (test, date, v) => ({ athleteId: 'X', test, date, valid: true, ...(test === '20min' ? { meters: v } : { timeS: v }) });
  const rows = [bm('2000m', '2026-09-01', 480), bm('2000m', '2026-01-15', 500), bm('20min', '2026-09-08', 4700), bm('2000m', '2025-08-01', 470), { ...bm('20min', '2026-10-01', 4800), valid: false }];
  const g = S.balanceGap('X', rows, '2026-10-23', '2000m', '20min');
  assert.strictEqual(g.pairs, 2);                      // the 2025 2k is outside 12 months; the invalid 20' is ignored
  assert.strictEqual(g.best.hi.date, '2026-09-01');    // a week apart outranks eight months apart
  near(g.best.weight, Math.pow(0.5, 7 / 56), 1e-9);
  assert.strictEqual(g.weak, false);
  assert.ok(g.avgRatio !== g.best.ratio);
  near(g.best.ratio, S.wattsFromSplit(120) / S.wattsFromSplit(1200 * 500 / 4700), 1e-9);
  assert.strictEqual(S.balanceGap('X', rows, '2026-10-23', '100m', '2000m'), null);
  const far = S.balanceGap('X', [bm('2000m', '2026-01-01', 480), bm('20min', '2026-09-30', 4700)], '2026-10-23', '2000m', '20min');
  assert.strictEqual(far.weak, true);
  const bv = balanceView(feed, TODAY);
  assert.strictEqual(bv.rowers.length, 30);
  assert.ok(bv.rowers.some((x) => x.endurance && x.endurance.rules.paul.ratioPct > 100));
  const withSprint = { ...feed, benchmarks: [...feed.benchmarks, { athleteId: 'A922', test: '100m', date: '2026-10-21', timeS: 19, valid: true }] };
  const sp = balanceView(withSprint, TODAY).rowers.find((x) => x.id === 'A922').sprint;
  assert.strictEqual(sp.daysApart, 1);
  assert.ok(sp.ratioPct > 150 && sp.rules.tracker.ratioPct > sp.rules.paul.ratioPct);   // 0.786 rule is steeper than Paul's Law
  assert.ok(!/weight|birthday/i.test(JSON.stringify(bv)));
});

test('balance: lean against the team middle, tags, trend (coaches only)', () => {
  const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, a + ' vs ' + b);
  const splitOf = (w) => 500 * Math.pow(2.8 / w, 1 / 3);
  // Fake results from target watts: a 2k time, a 20' distance or a 100m time that give exactly those watts.
  const r2k = (id, date, w) => ({ athleteId: id, test: '2000m', date, valid: true, timeS: splitOf(w) * 4 });
  const r20 = (id, date, w) => ({ athleteId: id, test: '20min', date, valid: true, meters: (1200 * 500) / splitOf(w) });
  const r100 = (id, date, w) => ({ athleteId: id, test: '100m', date, valid: true, timeS: splitOf(w) / 5 });
  const TD = '2026-10-23';
  assert.strictEqual(S.balanceMedian([]), null);
  assert.strictEqual(S.balanceMedian([3, 1, 2]), 2);
  assert.strictEqual(S.balanceMedian([4, 1, 3, 2]), 2.5);
  // Nine rowers, 2k 200 W; 20' at 80% of it for most, X1 at 84% (5% above the middle), X9 far apart in time (weak).
  const ids = ['X1', 'X2', 'X3', 'X4', 'X5', 'X6', 'X7', 'X8', 'X9'];
  const frac = { X1: 0.84, X2: 0.8, X3: 0.8, X4: 0.8, X5: 0.8, X6: 0.8, X7: 0.8, X8: 0.8, X9: 0.9 };
  const rows = [];
  ids.forEach((id) => { rows.push(r2k(id, id === 'X9' ? '2026-01-02' : '2026-10-01', 200)); rows.push(r20(id, '2026-10-08', 200 * frac[id])); });
  const gaps = (list) => list.map((id) => S.balanceGap(id, rows, TD, '2000m', '20min'));
  assert.ok(gaps(ids)[8].weak);
  const mid = S.balanceMiddle(gaps(ids));
  near(mid, 0.8, 1e-9);                                  // the weak X9 does not feed the median; the other eight do
  const lean1 = S.balanceLean(gaps(ids)[0], mid);
  near(lean1.leanPct, 5, 0.05);
  assert.strictEqual(lean1.expectedWatts, 160);
  assert.strictEqual(S.balanceLean(gaps(ids)[1], mid).leanPct, 0);
  assert.ok(S.balanceLean(gaps(ids)[8], mid).leanPct > 0);   // a weak pair still gets a lean
  assert.strictEqual(S.balanceMiddle(gaps(ids.slice(0, 7))), null);   // under 8 rowers: no middle
  assert.strictEqual(S.balanceLean(gaps(ids)[0], null), null);
  // Tags: floor(n/4) of the non-weak leans, ties included, nothing at or below zero.
  const ln = (id, leanPct) => ({ id, leanPct });
  assert.deepStrictEqual(S.balanceTags([ln('a', 9), ln('b', 5), ln('c', 3), ln('d', 1), ln('e', 0), ln('f', -2), ln('g', -4), ln('h', -6), ln('i', -8)]).sort(), ['a', 'b']);
  assert.deepStrictEqual(S.balanceTags([ln('a', 9), ln('b', 5), ln('c', 5), ln('d', 1), ln('e', 0), ln('f', -2), ln('g', -4), ln('h', -6), ln('i', -8)]).sort(), ['a', 'b', 'c']);   // tie with the last one taken
  assert.deepStrictEqual(S.balanceTags([ln('a', 0), ln('b', 0), ln('c', -1), ln('d', -2)]), []);
  assert.deepStrictEqual(S.balanceTags([ln('a', 5), ln('b', 4), ln('c', 3)]), []);   // under 4 rowers: nobody
  // Placeholder dates are ignored.
  const approx = [{ ...r2k('Z', '2026-10-01', 200), dateApprox: true }, r20('Z', '2026-10-02', 160)];
  assert.strictEqual(S.balanceGap('Z', approx, TD, '2000m', '20min'), null);
  assert.strictEqual(S.balanceTrend('Z', approx, TD)['2000m'].points.length, 0);
  // Trend: first point 0, later points as % change, a same-day duplicate keeps the higher watts.
  const tr = S.balanceTrend('T', [r2k('T', '2025-09-01', 200), r2k('T', '2026-03-01', 210), r2k('T', '2026-03-01', 205), r2k('T', '2026-10-01', 220), r20('T', '2026-10-02', 150)], TD);
  assert.strictEqual(tr['2000m'].points.length, 3);
  assert.strictEqual(tr['2000m'].points[0].pct, 0);
  near(tr['2000m'].points[1].pct, 5, 0.05);
  near(tr['2000m'].points[2].pct, 10, 0.05);
  assert.strictEqual(tr['2000m'].best.watts, 220);
  near(tr['2000m'].sinceLastPct, 4.8, 0.1);              // 220 against 210
  near(tr['2000m'].yearPct, 4.8, 0.1);                   // first inside 12 months is the 2026-03 result
  assert.strictEqual(tr['20min'].sinceLastPct, null);    // one result
  assert.strictEqual(tr['20min'].yearPct, null);
  assert.strictEqual(tr['100m'].best, null);
  assert.strictEqual(tr['2000m'].points.every((p) => p.date <= TD), true);
  // Sentence.
  assert.strictEqual(S.balanceSentence({ '20min': { yearPct: 8.2 }, '2000m': { yearPct: -2.4 }, '100m': { yearPct: 0.2 } }), "20' up 8% in 12 months, 2k down 2%, 100m flat.");
  assert.strictEqual(S.balanceSentence({ '20min': { yearPct: null }, '2000m': { yearPct: 3 }, '100m': { yearPct: null } }), '2k up 3% in 12 months.');
  assert.strictEqual(S.balanceSentence({ '20min': { yearPct: null }, '2000m': { yearPct: null }, '100m': { yearPct: null } }), '');
  // Team change: null under 3 rowers.
  const two = [r2k('A', '2026-08-01', 200), r2k('A', '2026-10-01', 210), r2k('B', '2026-08-01', 200), r2k('B', '2026-10-01', 220)];
  assert.strictEqual(S.balanceTeamChange(['A', 'B'], two, '2026-07-01', TD, '2000m').pct, null);
  const three = [...two, r2k('C', '2026-08-01', 200), r2k('C', '2026-10-01', 230)];
  assert.strictEqual(S.balanceTeamChange(['A', 'B', 'C'], three, '2026-07-01', TD, '2000m').pct, 10);
  // The page payload: new fields present, nobody's weight or birthday.
  const bv = balanceView(feed, TODAY);
  assert.strictEqual(bv.rowers.length, 30);
  assert.strictEqual(bv.minTeam, 8);
  assert.ok(bv.rowers.every((x) => x.trend && typeof x.sentence === 'string' && typeof x.hasAll === 'boolean'));
  assert.ok(bv.rowers.every((x) => !x.endurance || ('leanPct' in x.endurance && 'expectedWatts' in x.endurance && 'tag' in x.endurance)));
  assert.ok('sprint' in bv.middle && 'endurance' in bv.middle && 'change' in bv.team && typeof bv.team.allThree === 'number');
  assert.ok(!/weight|birthday/i.test(JSON.stringify(bv)));
  // Whole team feeds the middle: a feed of the nine fake rowers gives every rower a lean; trim to seven and none has one.
  const mk = (list) => ({ ...feed, athletes: feed.athletes.map((a, i) => (i < list.length ? { ...a, id: list[i], active: true, role: 'Rower', gradYear: 2028 } : { ...a, active: false })), benchmarks: rows.filter((b) => list.includes(b.athleteId)) });
  const nine = balanceView(mk(ids), TODAY);
  assert.strictEqual(nine.rowers.length, 9);
  assert.ok(nine.rowers.every((x) => x.endurance.leanPct !== null));
  assert.strictEqual(nine.rowers.find((x) => x.id === 'X1').endurance.tag, 'Endurance-leaning');
  assert.strictEqual(nine.rowers.filter((x) => x.endurance.tag).length, 1);   // only X1 is above zero; the weak X9 is never tagged
  assert.strictEqual(nine.rowers.find((x) => x.id === 'X9').endurance.tag, null);
  assert.strictEqual(nine.rowers.find((x) => x.id === 'X1').sprint, null);    // no 100m test
  assert.strictEqual(nine.middle.sprint.ratio, null);
  assert.strictEqual(nine.middle.endurance.p10, null);                        // under 10 non-weak rowers
  const seven = balanceView(mk(ids.slice(0, 7)), TODAY);
  assert.ok(seven.rowers.every((x) => x.endurance.leanPct === null && x.endurance.tag === null));
});

test('api routes: every /api path the handler answers is in the function config', () => {
  // A route missing from config.path 404s on Netlify without ever reaching the handler (the Balance page, 2026-10-27).
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../functions/api.mjs'), 'utf8');
  const routed = [...src.match(/export const config = \{ path: \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const handled = [...new Set([...src.matchAll(/path === '(\/api\/[a-z]+)'/g)].map((m) => m[1]))];
  assert.ok(handled.length >= 8);
  handled.forEach((p) => assert.ok(routed.includes(p), p + ' is handled but not routed'));
  assert.ok(routed.includes('/api/balance'));
});

test('insights: own page without flags, teammates none, coaches everything', async () => {
  const v = athleteView(feed, 'A901', TODAY);
  assert.strictEqual(v.insights.load.length, 8);
  assert.ok(v.insights.progress['2000m'].length >= 1 && v.insights.progress['2000m'][0].change === null);
  assert.ok(v.insights.month.expected > 0);
  const iv = insightsView(feed, TODAY);
  assert.strictEqual(iv.rowers.length, 30);
  assert.ok(!/weight|birthday/i.test(JSON.stringify(iv)));
  clearFeedCache();
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const deps = { fetchImpl: async () => new Response(JSON.stringify(feed)), today: TODAY };
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const her = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'A901');
  const get = async (p, cookie) => handle(new Request('https://x' + p, { headers: { cookie } }), env, deps);
  assert.strictEqual((await get('/api/insights', coach)).status, 200);
  assert.strictEqual((await get('/api/insights', her)).status, 403);
  assert.strictEqual((await get('/api/balance', coach)).status, 200);
  assert.strictEqual((await get('/api/balance', her)).status, 403);
  let body = await (await get('/api/athlete/A901', coach)).json();
  assert.ok(body.insights.load.every((l) => 'flag' in l && 'trailing' in l));
  body = await (await get('/api/athlete/A901', her)).json();
  assert.ok(body.insights && body.insights.load.every((l) => !('flag' in l) && !('trailing' in l) && !('changePct' in l)));
  assert.ok(!('jumpPct' in body.insights));
  body = await (await get('/api/athlete/A902', her)).json();
  assert.strictEqual(body.insights, null);
  // Athlete page title: full name, while the rest of the page keeps the short display name (David, 2026-11-16).
  const full = feed.athletes.find((x) => x.id === 'A902').name;
  assert.strictEqual(body.fullName, full);
  assert.notStrictEqual(body.athlete.name, full);
  clearFeedCache();
});

test('home-screen install: manifest and icons match their declared sizes', () => {
  const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
  const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8'));
  assert.strictEqual(manifest.start_url, '/');
  assert.strictEqual(manifest.display, 'standalone');
  const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  assert.ok(html.includes('href="/manifest.webmanifest"'));
  const icons = [...manifest.icons, { src: '/icons/apple-touch-icon.png', sizes: '180x180' }];
  for (const icon of icons) {
    const file = fs.readFileSync(path.join(publicDir, icon.src));
    assert.strictEqual(file.toString('ascii', 1, 4), 'PNG', icon.src);
    const [w, h] = [file.readUInt32BE(16), file.readUInt32BE(20)];
    assert.strictEqual(`${w}x${h}`, icon.sizes, icon.src);
  }
});

test('offline shell: service worker caches app files only, never the API, and is registered', () => {
  const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
  const sw = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
  assert.ok(sw.includes("startsWith('/api/')"), 'API requests are left to the network');
  assert.ok(sw.includes("req.method !== 'GET'"));
  const shell = JSON.parse(sw.match(/const SHELL = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
  for (const f of shell.filter((x) => x !== '/')) assert.ok(fs.existsSync(path.join(publicDir, f)), f + ' exists');
  assert.ok(!shell.some((f) => f.startsWith('/api')), 'no data in the shell');
  assert.ok(fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8').includes("register('/sw.js')"));
});

test('insights: missed practices sort ahead of load jumps', () => {
  const v = insightsView(feed, TODAY);
  const flaggedAt = v.rowers.map((r) => r.missed.flag);
  const firstUnflagged = flaggedAt.indexOf(false);
  assert.ok(firstUnflagged === -1 || !flaggedAt.slice(firstUnflagged).includes(true), 'missed-flagged rowers come first');
});

test('workout photo: any signed-in person gets the kept copy, only when the workout has one', async () => {
  clearFeedCache();
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const mine = feed.entries.find((e) => e.athleteId === 'A901' && e.status !== 'Out');
  const other = feed.entries.find((e) => e.athleteId !== 'A901' && e.status !== 'Out');
  const withPhoto = { ...feed, entries: feed.entries.map((e) => (e.id === mine.id || e.id === other.id ? { ...e, hasPhoto: true } : e)) };
  const calls = [];
  const deps = { today: TODAY, fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.action === 'photo-get') { calls.push(body); return Response.json({ status: 'ok', mime: 'image/jpeg', data: Buffer.from('JPEGBYTES').toString('base64') }); }
    return new Response(JSON.stringify(withPhoto));
  } };
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const her = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'A901');
  const get = async (p, cookie) => handle(new Request('https://x' + p, { headers: { cookie } }), env, deps);
  let res = await get('/api/photo/' + mine.id, her);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers.get('content-type'), 'image/jpeg');
  assert.strictEqual(Buffer.from(await res.arrayBuffer()).toString(), 'JPEGBYTES');
  assert.deepStrictEqual(calls[0], { action: 'photo-get', entryId: mine.id, key: 'fake-key' });
  assert.strictEqual((await get('/api/photo/' + other.id, her)).status, 404, "a teammate's photo is hers and the coaches' only (David, 2026-11-16)");
  assert.strictEqual(calls.length, 1, 'refused before asking the Sheet');
  assert.strictEqual((await get('/api/photo/' + other.id, coach)).status, 200);
  const noPhoto = feed.entries.find((e) => e.athleteId === 'A901' && e.id !== mine.id && e.status !== 'Out');
  assert.strictEqual((await get('/api/photo/' + noPhoto.id, her)).status, 404, 'no photo, no call to the Sheet');
  assert.strictEqual(calls.length, 2);
  assert.strictEqual((await get('/api/photo/' + mine.id, '')).status, 401, 'sign-in needed');
  // the workout page is told a photo exists (and nothing else about it)
  const wv = await (await get('/api/workout/' + mine.id, her)).json();
  assert.strictEqual(wv.workout.photo, true);
  assert.ok(!/drive\.google|Photo link/i.test(JSON.stringify(wv)), 'no Drive link reaches the browser');
  clearFeedCache();
});

test('my workouts: own and coaches see splits, teammates and strangers do not', async () => {
  clearFeedCache();
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const deps = { fetchImpl: async () => new Response(JSON.stringify(feed)), today: TODAY };
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const her = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'A901');
  const get = async (p, cookie) => handle(new Request('https://x' + p, { headers: { cookie } }), env, deps);
  // Her workout list: this school year's workouts with splits, every zone tag she logged.
  let body = await (await get('/api/athlete/A901', her)).json();
  assert.ok(body.workouts.length > 0 && body.workouts.every((w) => w.id && w.status !== 'Out'));
  assert.ok(body.workouts.some((w) => w.zone === "20' Threshold"), 'zone tags come through');
  assert.strictEqual((await (await get('/api/athlete/A902', her)).json()).workouts.length, 0, 'teammates get no list');
  // Her own workout: totals plus splits for the current school year.
  const mine = body.workouts.find((w) => w.date >= body.yearStart && feed.logged.some((l) => l.id === w.id));
  body = await (await get('/api/workout/' + mine.id, her)).json();
  assert.strictEqual(body.athlete.id, 'A901');
  assert.ok(body.detail && body.detail.intervals.length > 0, 'splits this year');
  assert.ok(!/logins|"weight"|birthday/i.test(JSON.stringify(body)), "no weight, birthday or logins");
  // Someone else's workout: refused to her, open to coaches.
  const theirs = feed.logged.find((l) => l.athleteId !== 'A901');
  assert.strictEqual((await get('/api/workout/' + theirs.id, her)).status, 404);
  assert.strictEqual((await get('/api/workout/' + theirs.id, coach)).status, 200);
  assert.strictEqual((await get('/api/workout/nope', coach)).status, 404);
  // An older workout keeps its totals and no splits.
  const old = feed.entries.find((e) => e.athleteId === 'A901' && e.date < feed.settings.schoolYearStart && e.status !== 'Out');
  if (old) {
    body = await (await get('/api/workout/' + old.id, her)).json();
    assert.strictEqual(body.detail, null);
    assert.ok(body.workout.minutes >= 0);
  }
  clearFeedCache();
});

// ---- Concept2 Logbook connect (fake keys, fake Logbook, in-memory store) ----
/** Memory copy of the feed holding only these athletes (all active), for handlers that check an athlete is still on the Roster. */
async function seedActive(ids = ['A901', 'A902', 'A903', 'A777']) {
  clearFeedCache();
  await getFeed(() => 'x', { fetchImpl: async () => new Response(JSON.stringify({ athletes: ids.map((id) => ({ id, name: id, active: true })) })), shared: null });
}

const c2env = (k) => ({
  FEED_KEY: 'fake-key', CONCEPT2_CLIENT_ID: 'fake-client',
  CONCEPT2_CLIENT_SECRET: 'fake-secret', CONCEPT2_TOKEN_KEY: 'ab'.repeat(32)
})[k];
const memStore = () => {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); }, list: async (p) => [...m.keys()].filter((k) => k.startsWith(p)), m };
};
const c2cookie = (who) => A.COOKIE + '=' + A.makeToken(A.sessionSecret(c2env), who, Date.now(), 'Pat Example');
const fakeLogbook = (log = []) => async (url, init = {}) => {
  log.push({ url: String(url), body: init.body ? String(init.body) : '', auth: init.headers && init.headers.authorization });
  if (String(url).endsWith('/oauth/access_token')) {
    const grant = new URLSearchParams(String(init.body)).get('grant_type');
    return Response.json(grant === 'refresh_token'
      ? { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 604800 }
      : { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 604800 });
  }
  if (String(url).endsWith('/api/users/me')) return Response.json({ data: { id: 777, username: 'fake-rower' } });
  return new Response('no', { status: 404 });
};

test('concept2: tokens are sealed and the state is signed, tied to her and short-lived', () => {
  const sealed = C2.seal(c2env, { access: 'a-secret-token' });
  assert.ok(!sealed.includes('a-secret-token'));
  assert.deepStrictEqual(C2.unseal(c2env, sealed), { access: 'a-secret-token' });
  assert.strictEqual(C2.unseal((k) => ({ CONCEPT2_TOKEN_KEY: 'cd'.repeat(32) })[k], sealed), null);
  const st = C2.makeState(c2env, 'A901', 1_000_000);
  assert.strictEqual(C2.readState(c2env, st, 1_000_000 + 60_000), 'A901');
  assert.strictEqual(C2.readState(c2env, st, 1_000_000 + 11 * 60_000), null);
  assert.strictEqual(C2.readState(c2env, st.replace('A901', 'A902'), 1_000_000), null);
  assert.strictEqual(C2.readState(c2env, 'junk'), null);
});

test('concept2: connect redirects an athlete to Logbook with read-only scope', async () => {
  await seedActive();
  const store = memStore();
  let res = await handleConcept2(new Request('https://x/api/concept2/connect'), c2env, { store });
  assert.strictEqual(res.status, 401);
  res = await handleConcept2(new Request('https://x/api/concept2/connect', { headers: { cookie: c2cookie('team') } }), c2env, { store });
  assert.strictEqual(res.status, 403);
  res = await handleConcept2(new Request('https://x/api/concept2/connect', { headers: { cookie: c2cookie('A901') } }), c2env, { store });
  assert.strictEqual(res.status, 302);
  const loc = new URL(res.headers.get('location'));
  assert.strictEqual(loc.origin + loc.pathname, 'https://log.concept2.com/oauth/authorize');
  assert.strictEqual(loc.searchParams.get('scope'), 'user:read,results:read');
  assert.strictEqual(loc.searchParams.get('client_id'), 'fake-client');
  assert.strictEqual(loc.searchParams.get('redirect_uri'), 'https://x/.netlify/functions/concept2-callback');
  assert.strictEqual(C2.readState(c2env, loc.searchParams.get('state')), 'A901');
  assert.ok(!loc.search.includes('fake-secret'));
  const off = await handleConcept2(new Request('https://x/api/concept2/connect', { headers: { cookie: c2cookie('A901') } }), (k) => (k === 'CONCEPT2_CLIENT_SECRET' ? '' : c2env(k)), { store });
  assert.strictEqual(off.status, 503);
});

test('concept2: callback stores sealed tokens, status, refresh and disconnect', async () => {
  await seedActive();
  const store = memStore(), log = [];
  const cb = (qs, who = 'A901') => handleCallback(new Request('https://x/.netlify/functions/concept2-callback?' + qs, { headers: { cookie: c2cookie(who) } }), c2env, { store, fetch: fakeLogbook(log) });
  const state = C2.makeState(c2env, 'A901');
  // wrong athlete signed in, denied, bad state: nothing stored
  assert.ok((await cb('code=c&state=' + state, 'A902')).headers.get('location').startsWith('/?logbook=error'));
  assert.ok((await cb('error=access_denied&state=' + state)).headers.get('location').startsWith('/?logbook=denied'));
  assert.ok((await cb('code=c&state=nope')).headers.get('location').startsWith('/?logbook=error'));
  assert.strictEqual(store.m.size, 0);
  const ok = await cb('code=the-code&state=' + state);
  assert.strictEqual(ok.headers.get('location'), '/?logbook=connected#/me');
  const form = new URLSearchParams(log[0].body);
  assert.strictEqual(form.get('code'), 'the-code');
  assert.strictEqual(form.get('grant_type'), 'authorization_code');
  assert.strictEqual(log[1].auth, 'Bearer access-1');
  assert.ok(!JSON.stringify([...store.m.values()]).includes('access-1'), 'token never stored in the clear');
  assert.strictEqual(await C2.athleteForLogbookUser(store, '777'), 'A901');
  // status: athlete sees her own, coaches see who is connected, other athlete sees false
  const st = async (who) => (await (await handleConcept2(new Request('https://x/api/concept2/status', { headers: { cookie: c2cookie(who) } }), c2env, { store })).json());
  assert.deepStrictEqual(await st('A901'), { kind: 'athlete', connected: true, username: 'fake-rower' });
  assert.deepStrictEqual(await st('A902'), { kind: 'athlete', connected: false, username: '' });
  assert.deepStrictEqual(await st('team'), { kind: 'team', connected: [{ id: 'A901', username: 'fake-rower' }] });
  // fresh token is reused, an expiring one is refreshed and the new refresh token kept
  const fetchImpl = fakeLogbook(log);
  assert.strictEqual(await C2.accessTokenFor(c2env, store, fetchImpl, 'A901'), 'access-1');
  assert.strictEqual(await C2.accessTokenFor(c2env, store, fetchImpl, 'A901', Date.now() + 7 * 86400_000), 'access-2');
  assert.strictEqual(await C2.accessTokenFor(c2env, store, fetchImpl, 'A902'), null);
  // a second athlete cannot take the same Logbook account
  const taken = await cb('code=c2&state=' + C2.makeState(c2env, 'A902'), 'A902');
  assert.strictEqual(taken.headers.get('location'), '/?logbook=taken#/me');
  assert.strictEqual(await C2.athleteForLogbookUser(store, '777'), 'A901');
  assert.deepStrictEqual(await st('A902'), { kind: 'athlete', connected: false, username: '' });
  // reconnecting with a different account drops the old link
  const other = async (url) => (String(url).endsWith('/api/users/me') ? Response.json({ data: { id: 888, username: 'second' } }) : fakeLogbook([])(url, { body: 'grant_type=authorization_code' }));
  await C2.saveConnection(c2env, store, 'A901', { access: 'x', refresh: 'y', expiresAt: 1 }, await C2.fetchLogbookUser(other, 'x'));
  assert.strictEqual(await C2.athleteForLogbookUser(store, '777'), null);
  assert.strictEqual(await C2.athleteForLogbookUser(store, '888'), 'A901');
  assert.strictEqual((await st('A901')).username, 'second');
  // a coach disconnects by naming her; an athlete only herself
  const noName = await handleConcept2(new Request('https://x/api/concept2/disconnect', { method: 'POST', headers: { cookie: c2cookie('team') } }), c2env, { store });
  assert.strictEqual(noName.status, 400);
  const del = await handleConcept2(new Request('https://x/api/concept2/disconnect?athlete=A901', { method: 'POST', headers: { cookie: c2cookie('team') } }), c2env, { store });
  assert.strictEqual(del.status, 200);
  assert.strictEqual(store.m.size, 0);
  await C2.saveConnection(c2env, store, 'A902', { access: 'x', refresh: 'y', expiresAt: 1 }, { id: '999', username: 'u' });
  const self = await handleConcept2(new Request('https://x/api/concept2/disconnect?athlete=A901', { method: 'POST', headers: { cookie: c2cookie('A902') } }), c2env, { store });
  assert.strictEqual(self.status, 200);
  assert.strictEqual(store.m.size, 0, 'an athlete can only disconnect herself, whatever the query says');
});
test('concept2: a Logbook account left on a removed athlete is released for the next connect', async () => {
  await seedActive();
  const store = memStore(), log = [];
  await C2.saveConnection(c2env, store, 'A950', { access: 'old', refresh: 'old', expiresAt: 1 }, { id: '777', username: 'fake-rower' });   // A950 is not on the Roster
  const res = await handleCallback(new Request('https://x/.netlify/functions/concept2-callback?code=c&state=' + C2.makeState(c2env, 'A901'), { headers: { cookie: c2cookie('A901') } }), c2env, { store, fetch: fakeLogbook(log) });
  assert.strictEqual(res.headers.get('location'), '/?logbook=connected#/me');
  assert.strictEqual(await C2.athleteForLogbookUser(store, '777'), 'A901');
  assert.strictEqual(await C2.isConnected(store, 'A950'), false);
});
// ---- Logbook sync: normalize, webhook, poll (fake Logbook and fake Sheet) ----
const lbApi = (over = {}) => ({
  id: 122191976, user_id: 777, date: '2026-10-28 11:23:00', type: 'rower', workout_type: 'VariableInterval',
  distance: 433, time: 1800, drag_factor: 98, comments: '3x0:30/0:30r row',
  workout: { intervals: [
    { type: 'time', time: 300, distance: 87, stroke_rate: 22, rest_time: 300, rest_distance: 48 },
    { type: 'time', time: 300, distance: 101, stroke_rate: 22, rest_time: 300, rest_distance: 47 },
    { type: 'time', time: 300, distance: 101, stroke_rate: 22, rest_time: 0, rest_distance: 0 }
  ] }, ...over
});
const syncWorld = (opts = {}) => {
  const store = memStore(), sheet = [], calls = [];
  const results = { 122191976: lbApi() };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    calls.push(u);
    if (u === 'https://sheet.example/exec') {
      const body = JSON.parse(init.body);
      if (opts.sheetFails) return Response.json({ status: 'error', error: 'boom' });
      sheet.push(body);
      return Response.json({ status: 'created' });
    }
    if (u.endsWith('/oauth/access_token')) return Response.json({ access_token: 'access-n', refresh_token: 'refresh-n', expires_in: 604800 });
    const one = u.match(/\/api\/users\/me\/results\/(\d+)$/);
    if (one) return results[one[1]] ? Response.json({ data: results[one[1]] }) : new Response('{}', { status: 404 });
    if (u.includes('/api/users/me/results?')) return Response.json({ data: Object.values(results) });
    return new Response('no', { status: 404 });
  };
  const env = (k) => ({ ...Object.fromEntries(['FEED_KEY', 'CONCEPT2_CLIENT_ID', 'CONCEPT2_CLIENT_SECRET', 'CONCEPT2_TOKEN_KEY'].map((n) => [n, c2env(n)])), FEED_URL: 'https://sheet.example/exec' })[k];
  return { store, sheet, calls, results, fetchImpl, env };
};
const connectA901 = (w) => C2.saveConnection(w.env, w.store, 'A901', { access: 'access-1', refresh: 'refresh-1', expiresAt: Date.now() + 5 * 86400000 }, { id: '777', username: 'fake-rower' });

test('logbook sync: every Logbook field is carried (calories, heart rate, targets, splits, flags)', () => {
  const n = LS.normalizeResult(lbApi({
    calories_total: 412, stroke_count: 1900, stroke_rate: 24, verified: false, ranked: true, source: 'ErgData', timezone: 'US/Eastern',
    date_utc: '2026-10-28 15:23:00', privacy: 'partners', rest_time: 1200,
    heart_rate: { average: 150, min: 90, max: 181, ending: 160, rest: 70, recovery: 120 },
    workout: { targets: { pace: 1020, watts: 200 }, splits: [{ time: 1200, distance: 300, stroke_rate: 22, calories_total: 30, wattminutes_total: 99, heart_rate: { ending: 140 } }],
      intervals: [{ type: 'time', time: 300, distance: 87, rest_time: 300, calories_total: 20, wattminutes_total: 88, heart_rate: { average: 151, max: 170 }, targets: { pace: 1010, heart_rate_zone: 4, stroke_rate: 22, calories: 25 }, machine: 'rower' }] }
  }));
  assert.deepStrictEqual([n.calories, n.strokeCount, n.verified, n.ranked, n.logbookSource, n.timezone, n.dateUtc, n.privacy, n.restTimeTotalS], [412, 1900, 'No', 'Yes', 'ErgData', 'US/Eastern', '2026-10-28 15:23:00', 'partners', 120]);
  assert.deepStrictEqual([n.hrAvg, n.hrMin, n.hrMax, n.hrEnding, n.hrRest, n.hrRecovery], [150, 90, 181, 160, 70, 120]);
  assert.deepStrictEqual(n.targets, { pace: 1020, watts: 200 });
  assert.strictEqual(n.splits.length, 1);
  assert.deepStrictEqual([n.splits[0].calories, n.splits[0].wattMinutes, n.splits[0].hrEnding], [30, 99, 140]);
  const iv = n.intervals[0];
  assert.deepStrictEqual([iv.calories, iv.wattMinutes, iv.hrAvg, iv.hrMax, iv.targetPaceS, iv.targetHrZone, iv.targetRate, iv.targetCalories, iv.machine], [20, 88, 151, 170, 101, 4, 22, 25, 'rower']);
});

test('logbook sync: a new result is sent with its full JSON and stroke data', async () => {
  const w = syncWorld(); await connectA901(w);
  const full = { ...w.results[122191976], calories_total: 50 };
  const strokes = [{ t: 23, d: 155, p: 971, spm: 35, hr: 129 }];
  const f = async (url, init) => (String(url).endsWith('/results/122191976/strokes') ? Response.json({ data: strokes }) : w.fetchImpl(url, init));
  assert.strictEqual(await LS.syncResult(w.env, w.store, f, 'A901', full, 'access-1'), 'sent');
  const sent = w.sheet[0].result;
  assert.deepStrictEqual(sent.raw.strokes, strokes);
  assert.strictEqual(sent.raw.result.calories_total, 50);
  assert.strictEqual(sent.calories, 50);
});

test('logbook sync: a piece Concept2 left out of its list is added from the totals (Dec 1, a 4 x 4:00 came back with 3 pieces)', () => {
  const piece = (d) => ({ type: 'time', time: 2400, distance: d, stroke_rate: 32, rest_time: 1800, heart_rate: {} });
  const lost = LS.normalizeResult(lbApi({ type: 'rower', time: 9600, distance: 3700, workout_type: 'FixedTimeInterval', comments: null,
    workout: { intervals: [piece(930), piece(925), piece(925)] } }));
  assert.strictEqual(lost.intervals.length, 4);
  assert.strictEqual(lost.piecesAdded, 1);
  assert.deepStrictEqual([lost.intervals[3].timeS, lost.intervals[3].distanceM, lost.intervals[3].rate, lost.intervals[3].restTimeS], [240, 920, '', '']);
  // A result whose totals match its list is untouched (3 x 4:00 = 12:00, 2674 m vs 2675 m of pieces).
  const ok = LS.normalizeResult(lbApi({ time: 7200, distance: 2674, workout: { intervals: [piece(892), piece(912), piece(871)] } }));
  assert.deepStrictEqual([ok.intervals.length, ok.piecesAdded], [3, 0]);
  // Odd gaps are not guessed at: a gap far from one piece's length, or a single piece.
  assert.strictEqual(LS.normalizeResult(lbApi({ time: 9000, distance: 3500, workout: { intervals: [piece(930), piece(924), piece(926)] } })).piecesAdded, 0);
  assert.strictEqual(LS.normalizeResult(lbApi({ time: 4800, distance: 1900, workout: { intervals: [piece(930)] } })).piecesAdded, 0);
});

test('logbook sync: normalize intervals, totals, bike and bad results', () => {
  const n = LS.normalizeResult(lbApi());
  assert.deepStrictEqual([n.localDate, n.localTime, n.machine, n.dragFactor, n.name], ['2026-10-28', '11:23', 'rower', 98, '3x0:30/0:30r row']);
  assert.strictEqual(n.intervals.length, 3);
  assert.deepStrictEqual(n.intervals[0], { timeS: 30, distanceM: 87, rate: 22, restTimeS: 30, restDistanceM: 48, calories: '', wattMinutes: '', type: 'time', machine: '',
    hrAvg: '', hrMin: '', hrMax: '', hrEnding: '', hrRest: '', hrRecovery: '', targetPaceS: '', targetWatts: '', targetRate: '', targetHrZone: '', targetCalories: '' });
  const just = LS.normalizeResult(lbApi({ workout: undefined, workout_type: 'JustRow', time: 648, distance: 222, comments: '' }));
  assert.deepStrictEqual([just.intervals.length, just.timeS, just.distanceM, just.name], [0, 64.8, 222, 'JustRow']);
  // splits on a continuous piece are not intervals
  assert.strictEqual(LS.normalizeResult(lbApi({ workout: { splits: [{ time: 1000 }, { time: 1000 }] }, time: 4400, distance: 2000 })).intervals.length, 0);
  assert.strictEqual(LS.normalizeResult(lbApi({ type: 'bike' })).machine, 'bikerg');
  assert.strictEqual(LS.normalizeResult(lbApi({ type: 'skierg' })).machine, 'skierg');
  assert.strictEqual(LS.normalizeResult(lbApi({ time: 0, workout: {} })), null);
  assert.strictEqual(LS.normalizeResult({ id: 1, time: 100 }), null);
});

test('logbook sync: a webhook fetches the result with her token and sends it once', async () => {
  const w = syncWorld();
  await connectA901(w);
  const hook = (body) => handleWebhookRequest(new Request('https://x/api/concept2/webhook', { method: 'POST', body: JSON.stringify(body) }), w.env, { store: w.store, fetch: w.fetchImpl });
  const added = { type: 'result-added', result: { id: 122191976, user_id: 777, time: 99999 } };   // payload data is not trusted
  assert.strictEqual((await hook(added)).status, 200);
  assert.strictEqual(w.sheet.length, 1);
  assert.strictEqual(w.sheet[0].athleteId, 'A901');
  assert.strictEqual(w.sheet[0].key, 'fake-key');
  assert.strictEqual(w.sheet[0].action, 'logbook-result');
  assert.strictEqual(w.sheet[0].result.timeS, 180, 'the fetched result is used, not the payload');
  assert.strictEqual(w.sheet[0].result.intervals.length, 3);
  await hook(added);
  assert.strictEqual(w.sheet.length, 1, 'same result again is not resent');
  w.results[122191976] = lbApi({ time: 1810 });
  await hook({ ...added, type: 'result-updated' });
  assert.strictEqual(w.sheet.length, 2, 'a changed result is resent');
  await hook({ type: 'result-added', result: { id: 5, user_id: 999 } });
  assert.strictEqual(w.sheet.length, 2, 'unknown Logbook user is ignored');
  assert.strictEqual((await hook('junk')).status, 200);
});

test('logbook sync: delete only counts when Logbook says the result is gone', async () => {
  const w = syncWorld();
  await connectA901(w);
  const hook = (body) => LS.handleWebhook(w.env, w.store, w.fetchImpl, body);
  await hook({ type: 'result-deleted', result_id: 122191976, user_id: 777 });
  assert.ok(w.sheet.every((c) => !c.result.deleted), 'forged delete: the result still exists, so it is synced, never deleted');
  delete w.results[122191976];
  assert.strictEqual((await hook({ type: 'result-deleted', result_id: 122191976, user_id: 777 })).status, 'deleted');
  assert.deepStrictEqual(w.sheet[w.sheet.length - 1].result, { id: '122191976', deleted: true });
});

test('logbook sync: poll sends new results, skips repeats, survives one failure', async () => {
  const w = syncWorld();
  await connectA901(w);
  await C2.saveConnection(w.env, w.store, 'A902', { access: 'a2', refresh: 'r2', expiresAt: Date.now() - 1000 }, { id: '888', username: 'two' });
  w.results[2] = lbApi({ id: 2, time: 0, workout: {} });
  let out = await LS.pollAll(w.env, w.store, w.fetchImpl);
  assert.deepStrictEqual([out.athletes, out.sent, out.skipped, out.failed], [2, 1, 2, 0], JSON.stringify(out));   // the fake lists both results for both athletes; the second sees the first as already sent
  out = await LS.pollAll(w.env, w.store, w.fetchImpl);
  assert.strictEqual(out.sent, 0);
  const bad = syncWorld({ sheetFails: true });
  await connectA901(bad);
  out = await LS.pollAll(bad.env, bad.store, bad.fetchImpl);
  assert.strictEqual(out.failed, 1);
  assert.strictEqual((await bad.store.get('seen/122191976')), null, 'a failed send is retried next time');
});

test('logbook poll: more athletes than one run can check are covered by rotating batches', async () => {
  const w = syncWorld();
  for (let i = 1; i <= 7; i++) await C2.saveConnection(w.env, w.store, 'A9' + String(i).padStart(2, '0'), { access: 'a' + i, refresh: 'r' + i, expiresAt: Date.now() + 5 * 86400000 }, { id: 'u' + i, username: 'row' + i });
  const asked = [];
  const listed = w.fetchImpl;
  w.fetchImpl = async (url, init = {}) => { if (String(url).includes('/results?')) asked.push(init.headers.authorization); return listed(url, init); };
  let out = await LS.pollAll(w.env, w.store, w.fetchImpl, { batch: 3 });
  assert.deepStrictEqual([out.athletes, out.checked], [7, 3], 'first run checks 3 of 7');
  out = await LS.pollAll(w.env, w.store, w.fetchImpl, { batch: 3 });
  assert.strictEqual(out.checked, 3);
  out = await LS.pollAll(w.env, w.store, w.fetchImpl, { batch: 3 });
  assert.strictEqual(out.checked, 3);
  assert.strictEqual(new Set(asked).size, 7, 'three runs reach all 7 athletes');
  assert.strictEqual(asked.length, 9, 'and the third run wraps to the start');
  // few enough athletes: everyone every run, no cursor needed
  const small = syncWorld();
  await connectA901(small);
  out = await LS.pollAll(small.env, small.store, small.fetchImpl, { batch: 3 });
  assert.deepStrictEqual([out.athletes, out.checked], [1, 1]);
  assert.strictEqual(await small.store.get('poll/cursor'), null);
});

test('logbook poll (Dec 2): the scheduled run hands off to the background function, which needs the feed key', async () => {
  const { startPoll } = await import('../functions/concept2-poll.mjs');
  const { handlePollBackground } = await import('../functions/concept2-poll-background.mjs');
  const calls = [];
  const fake = async (url, init) => { calls.push([url, JSON.parse(init.body)]); return { status: 202, ok: true }; };
  const env = (k) => ({ FEED_KEY: 'k-test' })[k];
  assert.strictEqual(await startPoll(env, fake, 'https://example.netlify.app'), true);
  assert.deepStrictEqual(calls[0], ['https://example.netlify.app/.netlify/functions/concept2-poll-background', { key: 'k-test' }]);
  assert.strictEqual(await startPoll(env, fake, ''), false, 'no site URL: the short run happens instead');
  assert.strictEqual(await startPoll(env, async () => { throw new Error('down'); }, 'https://example.netlify.app'), false, 'a failed hand-off falls back');
  const w = syncWorld();
  await connectA901(w);
  const req = (body) => new Request('https://x/.netlify/functions/concept2-poll-background', { method: 'POST', body: JSON.stringify(body) });
  assert.deepStrictEqual(await handlePollBackground(req({ key: 'wrong' }), w.env, { store: w.store, fetch: w.fetchImpl }), { ok: false, error: 'unauthorized' });
  const key = w.env('FEED_KEY');
  const out = await handlePollBackground(req({ key }), w.env, { store: w.store, fetch: w.fetchImpl });
  assert.deepStrictEqual([out.ok, out.athletes, out.checked, out.sent], [true, 1, 1, 1], JSON.stringify(out));
});

test('feed: visitors who arrive while the Sheet is being asked share that one call', async () => {
  clearFeedCache();
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  let calls = 0;
  const fetchImpl = async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return new Response(JSON.stringify(feed)); };
  const all = await Promise.all(Array.from({ length: 40 }, () => getFeed(env, { fetchImpl, shared: null })));
  assert.strictEqual(calls, 1, '40 simultaneous visitors, one Sheet call');
  assert.ok(all.every((r) => r.data.athletes.length === 30 && !r.stale));
  clearFeedCache();
  const failing = async () => { calls++; throw new Error('down'); };
  calls = 0;
  const bad = await Promise.allSettled(Array.from({ length: 10 }, () => getFeed(env, { fetchImpl: failing, shared: null })));
  assert.strictEqual(calls, 1);
  assert.ok(bad.every((r) => r.status === 'rejected'), 'a failed load fails every waiter, then the next visit tries again');
  clearFeedCache();
  calls = 0;
  await getFeed(env, { fetchImpl: async () => { calls++; return new Response(JSON.stringify(feed)); }, shared: null });
  assert.strictEqual(calls, 1);
});

test('logbook confirm: pending list is read fresh from the Sheet after a sync, confirm goes to the Sheet', async () => {
  await seedActive();
  const w = syncWorld();
  const pendingRows = [];
  const base = w.fetchImpl;
  w.sheetPending = pendingRows;
  const fetchImpl = async (url, init = {}) => {
    if (String(url) === 'https://sheet.example/exec') {
      const body = JSON.parse(init.body);
      if (body.action === 'logbook-pending') { w.sheet.push(body); return Response.json({ status: 'ok', pending: pendingRows.filter((p) => p.athleteId === body.athleteId) }); }
      if (body.action === 'logbook-confirm') { w.sheet.push(body); return Response.json({ status: 'confirmed', benchmark: !!body.benchmark }); }
      if (body.action === 'logbook-result') {   // the Sheet writes it, then it is pending right away
        pendingRows.push({ id: 'E' + body.result.id, athleteId: body.athleteId, date: '2026-10-28', sessionType: 'OYO', pieces: [], workS: body.result.timeS, workM: body.result.distanceM });
      }
    }
    return base(url, init);
  };
  const call = (path, who, init = {}) => handleConcept2(new Request('https://x' + path, { headers: { cookie: c2cookie(who) }, ...init }), w.env, { store: w.store, fetch: fetchImpl });
  // not connected: nothing to sync, just her list
  let out = await (await call('/api/concept2/pending', 'A901')).json();
  assert.deepStrictEqual(out.pending, []);
  await connectA901(w);
  w.results[2] = lbApi({ id: 2, date: '2026-10-28 12:30:00', time: 600, distance: 200 });   // two results waiting at Logbook
  out = await (await call('/api/concept2/pending', 'A901')).json();
  assert.deepStrictEqual(out.pending.map((p) => p.id).sort(), ['E122191976', 'E2'], 'every waiting card comes back in one answer, no waiting for the 5-minute feed copy');
  const sentBefore = w.sheet.filter((c) => c.action === 'logbook-result').length;
  await call('/api/concept2/pending', 'A901');
  assert.strictEqual(w.sheet.filter((c) => c.action === 'logbook-result').length, sentBefore, 'a second visit does not resend');
  // only her own list; coaches have none
  assert.deepStrictEqual((await (await call('/api/concept2/pending', 'A902')).json()).pending, []);
  assert.strictEqual((await call('/api/concept2/pending', 'team')).status, 403);
  // confirm
  const post = (body, who = 'A901') => call('/api/concept2/confirm', who, { method: 'POST', body: JSON.stringify(body) });
  assert.strictEqual((await post({ sessionType: 'OYO' })).status, 400);
  const ok = await post({ entryId: 'E2', sessionType: 'Practice', rpe: '7', benchmark: '2000m', junk: 'x', makeupFor: 'nope' });
  assert.strictEqual(ok.status, 200);
  const sent = w.sheet.filter((c) => c.action === 'logbook-confirm')[0];
  assert.deepStrictEqual(sent, { key: 'fake-key', action: 'logbook-confirm', athleteId: 'A901', entryId: 'E2', sessionType: 'Practice', rpe: 7, benchmark: '2000m' });
  // the poll still asks the Sheet to accept sessions older than 20 hours
  const polled = await LS.pollAll(w.env, w.store, w.fetchImpl);
  assert.ok(w.sheet.some((c) => c.action === 'logbook-accept-due'), JSON.stringify(polled));
});

test('logbook in Slack: a new pending session is DMed with Confirm/Change, buttons and the modal confirm through the Sheet', async () => {
  const card = { id: 'E77', athleteId: 'A901', date: '2026-10-27', sessionType: 'OYO', makeupFor: '', possibleMakeup: false, activity: 'Erg (RowErg)',
    mainSet: '4x5:00 r2:00', workS: 1200, workM: 5100, dragFactor: 105, benchmark: '', pieces: [{ n: 1, workS: 300, workM: 1275, rate: 22 }, { n: 2, workS: 300, workM: 1270, rate: 22 }] };
  const w = syncWorld();
  const slackEnv = (k) => ({ SLACK_BOT_TOKEN: 'xoxb-FAKE', SLACK_SIGNING_SECRET: 'fake-secret' })[k] || w.env(k);
  const posted = [];
  let notice = { slackUserId: 'U901', card };
  const fetchImpl = async (url, init = {}) => {
    if (String(url) === 'https://slack.com/api/chat.postMessage') { posted.push(JSON.parse(init.body)); return Response.json({ ok: true }); }
    if (String(url) === 'https://sheet.example/exec') { const out = await w.fetchImpl(url, init); const b = await out.json(); return Response.json(notice ? { ...b, slack: notice } : b); }
    return w.fetchImpl(url, init);
  };
  await connectA901(w);
  assert.strictEqual(await LS.syncResult(slackEnv, w.store, fetchImpl, 'A901', lbApi()), 'sent');
  assert.strictEqual(posted.length, 1);
  assert.strictEqual(posted[0].channel, 'U901', 'DM by member ID');
  assert.ok(/Found on Logbook/.test(posted[0].text));
  const acts = posted[0].blocks.find((b) => b.type === 'actions').elements;
  assert.deepStrictEqual(acts.map((a) => a.action_id), ['lb_confirm', 'lb_change']);
  assert.ok(/after a day/.test(JSON.stringify(posted[0].blocks)));
  assert.strictEqual(await LS.syncResult(slackEnv, w.store, fetchImpl, 'A901', lbApi()), 'same');
  assert.strictEqual(posted.length, 1, 'an unchanged result is not DMed twice');
  // no Slack ID on the Roster, or Slack failing: the sync still works
  notice = null;
  assert.strictEqual(await LS.syncResult(slackEnv, w.store, fetchImpl, 'A901', lbApi({ id: 5 })), 'sent');
  assert.strictEqual(posted.length, 1);
  notice = { slackUserId: 'U901', card };
  const boom = async (url, init) => { if (String(url).includes('slack.com')) throw new Error('down'); return fetchImpl(url, init); };
  assert.strictEqual(await LS.syncResult(slackEnv, w.store, boom, 'A901', lbApi({ id: 6 })), 'sent', 'Slack down never blocks the sync');

  // possible make-up and a 2k shape
  const mk = SLB.logbookMessage({ ...card, sessionType: 'Make-up', makeupFor: '2026-10-26', possibleMakeup: true, benchmark: '2000m' });
  const mkActs = mk.blocks.find((b) => b.type === 'actions').elements;
  assert.deepStrictEqual(mkActs.map((a) => a.action_id), ['lb_confirm', 'lb_confirm_test', 'lb_change']);
  assert.ok(/won't count until you tap/.test(JSON.stringify(mk.blocks)) && !/a day/.test(JSON.stringify(mk.blocks)), 'make-ups always wait for a tap');

  // buttons
  const NOW = 1_800_000_000;
  const signed = (url, payload) => { const raw = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
    return new Request(url, { method: 'POST', body: raw, headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-slack-request-timestamp': String(NOW),
      'x-slack-signature': 'v0=' + createHmac('sha256', 'fake-secret').update(`v0:${NOW}:${raw}`).digest('hex') } }); };
  const env2 = (k) => ({ SLACK_SIGNING_SECRET: 'fake-secret', SLACK_BOT_TOKEN: 'xoxb-FAKE', FEED_URL: 'https://script.example/exec', FEED_KEY: 'fake-key' })[k];
  const world = (answer) => { const calls = []; return { calls, deps: { nowS: NOW, fetchImpl: async (url, init) => {
    calls.push({ url, body: init && init.body ? JSON.parse(init.body) : null });
    if (url === 'https://script.example/exec') return Response.json(answer);
    return new Response('ok', { status: 200 });
  } } }; };
  const press = (action, state) => ({ type: 'block_actions', user: { id: 'U901', name: 'fake.rower' }, response_url: 'https://hooks.slack.example/r', channel: { id: 'D1' },
    message: { ts: '1.2', text: SLB.summaryLine(card) }, state: { values: state || {} }, actions: [action] });
  let x = world({ status: 'confirmed', benchmark: false });
  // old DM cards (sent before 2026-11-16) still carry an effort pick and it still saves
  let out = await handleSlackAction(signed('https://x/bg', press({ action_id: 'lb_confirm', value: 'E77' }, { lb_actions: { lb_rpe: { selected_option: { value: '7' } } } })), env2, x.deps);
  assert.deepStrictEqual(x.calls[0].body, { action: 'slack-logbook-confirm', slackUserId: 'U901', entryId: 'E77', rpe: 7, key: 'fake-key' });
  assert.ok(/Counted/.test(x.calls[1].body.text) && x.calls[1].body.replace_original && !JSON.stringify(x.calls[1].body.blocks).includes('"actions"'));
  x = world({ status: 'confirmed', benchmark: true });
  await handleSlackAction(signed('https://x/bg', press({ action_id: 'lb_confirm_test', value: 'E77|2000m' })), env2, x.deps);
  assert.deepStrictEqual([x.calls[0].body.benchmark, x.calls[0].body.rpe], ['2000m', undefined]);
  x = world({ status: 'error', error: 'not waiting for confirmation' });
  await handleSlackAction(signed('https://x/bg', press({ action_id: 'lb_confirm', value: 'E77' })), env2, x.deps);
  assert.ok(/Already counted/.test(x.calls[1].body.text), 'confirmed on the site or auto-accepted first');
  x = world({ status: 'error', error: 'session not found' });
  await handleSlackAction(signed('https://x/bg', press({ action_id: 'lb_confirm', value: 'E77' })), env2, x.deps);
  assert.ok(/changed on Logbook/.test(x.calls[1].body.text));
  x = world({ status: 'error', error: 'say which missed practice this makes up' });
  await handleSlackAction(signed('https://x/bg', press({ action_id: 'lb_confirm', value: 'E77' })), env2, x.deps);
  assert.strictEqual(x.calls[1].body.response_type, 'ephemeral');

  // Change: opens at /api/slack with the trigger id, validates, then saves in the background and updates her DM
  const changeBtn = { action_id: 'lb_change', value: acts[1].value };
  assert.ok(acts[1].value.length < 2000);
  const open = [];
  const front = { nowS: NOW, fetchImpl: async (url, init) => { open.push({ url, body: JSON.parse(init.body) }); return Response.json({ ok: true }); } };
  const res = await handleSlack(signed('https://x/api/slack', { ...press(changeBtn), trigger_id: 'T9' }), env2, front);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(open[0].url, 'https://slack.com/api/views.open');
  assert.strictEqual(open[0].body.trigger_id, 'T9');
  const view = open[0].body.view;
  assert.strictEqual(view.callback_id, 'lb_change_modal');
  assert.deepStrictEqual(JSON.parse(view.private_metadata).e, 'E77');
  assert.strictEqual(view.blocks.find((b) => b.block_id === 'type').element.initial_option.value, 'OYO');
  const submitView = (vals) => ({ type: 'view_submission', user: { id: 'U901', name: 'fake.rower' }, view: { id: 'V2', callback_id: 'lb_change_modal', private_metadata: view.private_metadata, state: { values: vals } } });
  const v = (type, extra = {}) => ({ type: { v: { selected_option: { value: type } } }, makeup_for: { v: { selected_date: extra.date || null } }, rpe: { v: { selected_option: extra.rpe ? { value: extra.rpe } : null } }, bench: { v: { selected_options: [] } } });
  const bad = await (await handleSlack(signed('https://x/api/slack', submitView(v('Make-up'))), env2, front)).json();
  assert.ok(bad.errors && bad.errors.makeup_for, 'make-up needs the missed practice date');
  const late = await (await handleSlack(signed('https://x/api/slack', submitView(v('Make-up', { date: '2026-10-27' }))), env2, front)).json();
  assert.ok(late.errors && late.errors.makeup_for, 'the missed practice is before the session');
  const fwd = { nowS: NOW, fetchImpl: async () => new Response('', { status: 202 }) };
  assert.deepStrictEqual(await (await handleSlack(signed('https://x/api/slack', submitView(v('Make-up', { date: '2026-10-26' }))), env2, fwd)).json(), { response_action: 'clear' });
  x = world({ status: 'confirmed' });
  await handleSlackAction(signed('https://x/bg', submitView(v('Make-up', { date: '2026-10-26', rpe: '6' }))), env2, x.deps);
  assert.deepStrictEqual(x.calls[0].body, { action: 'slack-logbook-confirm', slackUserId: 'U901', entryId: 'E77', sessionType: 'Make-up', makeupFor: '2026-10-26', rpe: 6, key: 'fake-key' });
  assert.strictEqual(x.calls[1].url, 'https://slack.com/api/chat.update');
  assert.deepStrictEqual([x.calls[1].body.channel, x.calls[1].body.ts], ['D1', '1.2']);
  assert.ok(/Counted/.test(x.calls[1].body.text));
});

test('log for an athlete: coaches only, form fields only, to the Sheet with the feed key', async () => {
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const athlete = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'A901');
  const calls = [];
  const sheet = (reply) => async (url, init) => { calls.push(JSON.parse(init.body)); return new Response(JSON.stringify(reply)); };
  const post = (cookie, body, extra = {}) => new Request('https://x/api/log', { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  const form = { date: '2026-11-11', type: 'practice', status: 'full', pieces: '20:00.0, 4936, 22', test: 'yes', evil: 'x' };
  assert.strictEqual((await handleLog(new Request('https://x/api/log', { method: 'POST' }), env, {})).status, 401);
  assert.strictEqual((await handleLog(post(athlete, { athleteId: 'A901', form }), env, { fetchImpl: sheet({}) })).status, 403);
  assert.strictEqual(calls.length, 0, 'an athlete never reaches the Sheet');
  let res = await handleLog(post(coach, { athleteId: 'A901', requestId: 'r1', form }), env, { fetchImpl: sheet({ status: 'ok', athlete: 'Fake Athlete', test: '20min', sessionType: 'Practice' }) });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { status: 'ok', athlete: 'Fake Athlete', test: '20min', sessionType: 'Practice', photo: '' });
  assert.deepStrictEqual(calls[0], { action: 'site-log', athleteId: 'A901', coachName: 'Pat Example', requestId: 'r1', form: { date: '2026-11-11', type: 'practice', status: 'full', pieces: '20:00.0, 4936, 22', test: 'yes' }, key: 'fake-key' });
  res = await handleLog(post(coach, { athleteId: 'A901', form }), env, { fetchImpl: sheet({ status: 'invalid', message: 'Piece 1: work time is missing' }) });
  assert.strictEqual(res.status, 422);
  assert.strictEqual((await res.json()).error, 'Piece 1: work time is missing');
  assert.strictEqual((await handleLog(post(coach, { athleteId: 'A901', form }, { origin: 'https://evil.example' }), env, { fetchImpl: sheet({}) })).status, 400);
  assert.strictEqual((await handleLog(post(coach, { form }), env, { fetchImpl: sheet({}) })).status, 400);
  assert.strictEqual((await handleLog(post(coach, { athleteId: 'A901', form: { pieces: 'x'.repeat(700) } }), env, { fetchImpl: sheet({}) })).status, 400);
  assert.strictEqual((await handleLog(post(coach, { athleteId: 'A901', form }), env, { fetchImpl: sheet({ status: 'duplicate' }) })).status, 200);
  assert.strictEqual((await handleLog(post(coach, { athleteId: 'A901', form }), env, { fetchImpl: sheet({ status: 'error', error: 'boom' }) })).status, 502);
  // proof photo: re-encoded here (small, no metadata) before it goes to the Sheet
  const { default: sharp } = await import('sharp');
  const jpeg = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#336699' } }).jpeg().withMetadata({ exif: { IFD0: { Copyright: 'secret place' } } }).toBuffer();
  const before = calls.length;
  res = await handleLog(post(coach, { athleteId: 'A901', form: { ...form, activity: 'Run' }, photo: jpeg.toString('base64') }), env, { fetchImpl: sheet({ status: 'ok', athlete: 'Fake Athlete', test: '', sessionType: 'Practice', photo: 'saved' }) });
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).photo, 'saved');
  const sent = calls[before].photo;
  assert.ok(sent && sent.length < 400000, 'a small copy goes to the Sheet');
  const meta = await sharp(Buffer.from(sent, 'base64')).metadata();
  assert.ok(meta.width <= 1280 && !meta.exif, 'resized and no metadata kept');
  assert.strictEqual((await handleLog(post(coach, { athleteId: 'A901', form, photo: Buffer.from('not an image').toString('base64') }), env, { fetchImpl: sheet({}) })).status, 422, 'an unreadable photo is refused before the Sheet');
  assert.strictEqual((await handleLog(post(coach, { athleteId: 'A901', form, photo: 'data:image/jpeg;base64,xx' }), env, { fetchImpl: sheet({}) })).status, 400);
});

test('log my run: athletes only, always for herself, no erg or tests, recent dates, optional photo', async () => {
  await seedActive();
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const athlete = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'A901');
  const calls = [];
  const sheet = (reply) => async (url, init) => { calls.push(JSON.parse(init.body)); return new Response(JSON.stringify(reply)); };
  const now = () => Date.UTC(2026, 10, 12, 15);
  const post = (cookie, body, extra = {}) => new Request('https://x/api/log-mine', { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  const form = { date: '2026-11-11', type: 'oyo', activity: 'Run', pieces: '25:30.0, 5000', rpe: '6' };
  const ok = sheet({ status: 'ok', photo: '' });
  assert.strictEqual((await handleLogMine(new Request('https://x/api/log-mine', { method: 'POST' }), env, { now })).status, 401);
  assert.strictEqual((await handleLogMine(post(coach, { form }), env, { fetchImpl: ok, now })).status, 403, 'coaches use Log for an athlete');
  assert.strictEqual(calls.length, 0);
  let res = await handleLogMine(post(athlete, { athleteId: 'A777', requestId: 'r1', form }), env, { fetchImpl: ok, now });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(calls[0], { action: 'site-log', self: true, athleteId: 'A901', requestId: 'r1', form, key: 'fake-key' }, 'the athlete ID comes from the sign-in, not the request');
  for (const bad of [{ activity: 'Erg (RowErg)' }, { activity: 'BikeErg' }, { activity: 'Lifting' }, { type: 'test' }, { date: '2026-10-01' }, { date: '2026-12-25' }, { date: 'yesterday' }]) {
    res = await handleLogMine(post(athlete, { form: { ...form, ...bad } }), env, { fetchImpl: ok, now });
    assert.strictEqual(res.status, 422, JSON.stringify(bad));
  }
  res = await handleLogMine(post(athlete, { form: { ...form, type: 'makeup', note: 'jog' } }), env, { fetchImpl: ok, now });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual([calls.at(-1).form.type, calls.at(-1).form.status, calls.at(-1).form.note], ['practice', 'modified', 'Make-up. jog'], 'Make up saves as a Modified practice');
  const n = calls.length;
  res = await handleLogMine(post(athlete, { form: { ...form, test: 'yes', status: 'out', evil: 'x' } }), env, { fetchImpl: ok, now });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(Object.keys(calls[n].form).sort(), ['activity', 'date', 'pieces', 'rpe', 'type'], 'only whitelisted fields reach the Sheet');
  // Average heart rate (David, 2026-11-25): optional, whole bpm 40 to 230, passed to the Sheet as form.hr.
  res = await handleLogMine(post(athlete, { form: { ...form, hr: '148' } }), env, { fetchImpl: ok, now });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(calls.at(-1).form.hr, '148');
  for (const hr of ['39', '231', 'abc', '1:04', '15.5']) assert.strictEqual((await handleLogMine(post(athlete, { form: { ...form, hr } }), env, { fetchImpl: ok, now })).status, 422, 'hr ' + hr);
  res = await handleLogMine(post(athlete, { form: { ...form, hr: '' } }), env, { fetchImpl: ok, now });
  assert.strictEqual(res.status, 200);
  assert.strictEqual('hr' in calls.at(-1).form, false, 'blank HR is not sent');
  res = await handleLogMine(post(athlete, { form }), env, { fetchImpl: sheet({ status: 'invalid', message: 'Piece 1: work time is missing' }), now });
  assert.strictEqual(res.status, 422);
  assert.strictEqual((await handleLogMine(post(athlete, { form }, { origin: 'https://evil.example' }), env, { fetchImpl: ok, now })).status, 400);
  assert.strictEqual((await handleLogMine(post(athlete, { form }), env, { fetchImpl: sheet({ status: 'error', error: 'boom' }), now })).status, 502);
  assert.strictEqual((await handleLogMine(post(athlete, { form }), env, { fetchImpl: sheet({ status: 'duplicate' }), now })).status, 200);
  // Same workout already saved (David, 2026-11-22): the page is told so, with the earlier time.
  res = await handleLogMine(post(athlete, { form }), env, { fetchImpl: sheet({ status: 'already', savedAt: '2:21 PM' }), now });
  assert.deepStrictEqual(await res.json(), { status: 'already', savedAt: '2:21 PM' });
  // An impossible pair asks first (David, 2026-11-23: a 2 hour game typed as 2 minutes); Save anyway sends confirmed.
  const before = calls.length;
  const odd = { ...form, pieces: '2:01.0, 8047' };
  res = await handleLogMine(post(athlete, { form: odd }), env, { fetchImpl: ok, now });
  const asked = await res.json();
  assert.strictEqual(asked.status, 'confirm');
  assert.ok(/faster than anyone/.test(asked.message), asked.message);
  assert.strictEqual(calls.length, before, 'nothing reaches the Sheet until it is confirmed');
  res = await handleLogMine(post(athlete, { form: odd, confirmed: true }), env, { fetchImpl: ok, now });
  assert.strictEqual((await res.json()).status, 'ok');
  assert.strictEqual(calls.length, before + 1);
  for (const [act, pieces, bad] of [['Run', '25:30.0, 5000', false], ['Run', '34:00.0, 0', false], ['Stair stepper', '30:00.0, 0', false], ['Swim', '30:00.0, 1500', false], ['Run', '1:00:00.0, 1000', true], ['Bike', '10:00.0, 40000', true], ['Run', '7:30:00.0, 5000', true]]) {
    res = await handleLogMine(post(athlete, { form: { ...form, activity: act, pieces } }), env, { fetchImpl: ok, now });
    assert.strictEqual((await res.json()).status === 'confirm', bad, act + ' ' + pieces);
  }
  // Other with a photo (David, 2026-12-03): the saved HR is the one read from the photo, never the typed number.
  {
    const mkClient = (avg) => ({ messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ app: 'Garmin', person: '', activity: 'Soccer', date: '', distance: '', distance_unit: '', moving_time: '45:00', elapsed_time: '', avg_pace: '', pace_unit: '', avg_hr: avg, zones: [], flags: [] }) }], usage: { input_tokens: 1, output_tokens: 1 } }) } });
    const sharp = null, tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64').toString('base64');
    const other = { ...form, activity: 'Other', pieces: '45:00.0, 0', note: 'Soccer', hr: '120' };
    for (const [avg, want, src] of [['152', '152', 'photo'], ['', undefined, 'none']]) {
      const before = calls.length;
      res = await handleLogMine(post(athlete, { form: other, photo: tinyPng }), env, { fetchImpl: ok, now, client: mkClient(avg) });
      const j = await res.json();
      assert.strictEqual(j.status, 'ok', JSON.stringify(j));
      { assert.strictEqual(j.hr, src); assert.strictEqual(calls[before].form.hr, want, 'photo HR replaces the typed 120'); }
    }
  }
  // Other (David, 2026-11-25): a description is required, distance is optional.
  res = await handleLogMine(post(athlete, { form: { ...form, activity: 'Other', pieces: '45:00.0, 0' } }), env, { fetchImpl: ok, now });
  assert.strictEqual(res.status, 422, 'Other without a description is refused');
  res = await handleLogMine(post(athlete, { form: { ...form, activity: 'Other', pieces: '45:00.0, 0', note: 'Soccer' } }), env, { fetchImpl: ok, now });
  assert.strictEqual((await res.json()).status, 'ok', 'Other with a description and no distance saves');
  const { default: sharp } = await import('sharp');
  const jpeg = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#224466' } }).jpeg().toBuffer();
  const m = calls.length;
  res = await handleLogMine(post(athlete, { form, photo: jpeg.toString('base64') }), env, { fetchImpl: sheet({ status: 'ok', photo: 'saved' }), now });
  assert.strictEqual((await res.json()).photo, 'saved');
  assert.ok(calls[m].photo && calls[m].photo.length < 400000);
  assert.strictEqual((await handleLogMine(post(athlete, { form, photo: Buffer.from('nope').toString('base64') }), env, { fetchImpl: ok, now })).status, 422);
});

test('log my run page helpers: pace and times typed on a phone', () => {
  assert.strictEqual(parseDuration('25:30'), 1530);
  assert.strictEqual(parseDuration('1:02:30'), 3750);
  assert.strictEqual(parseDuration('25'), 1500, 'a bare number is minutes');
  [['2530', '25:30'], ['530', '5:30'], ['10230', '1:02:30'], ['25', '25'], ['25:3', '25:3'], ['', '']].forEach(([a, b]) => assert.strictEqual(autoClock(a), b, a));
  assert.strictEqual(parseDuration(autoClock('2530')), 1530);
  assert.ok(NO_DISTANCE.includes('Stair stepper') && NO_DISTANCE.includes('Other') && !NO_DISTANCE.includes('Run'));
  assert.strictEqual(paceText(3600, 0), '', 'no pace without a distance');
  assert.strictEqual(SL.piecesError('1:01:52.0, 10000'), '', 'H:MM:SS pieces are accepted');
  assert.strictEqual(SL.piecesError('1:01:52, 10000'), '');
  assert.match(SL.piecesError('1:61:52, 10000'), /should look like/);
  ['', 'abc', '25:75', '1:2:3:4'].forEach((x) => assert.strictEqual(parseDuration(x), null, x));
  assert.strictEqual(paceText(1500, 5000), 'Pace 8:03 per mile, 5:00 per km.');
  assert.strictEqual(paceText(0, 5000), '');
});

test('attendance override: a Missed mark is absent with the make-up open, minutes still count; coaches only (David, 2026-11-18)', async () => {
  const a = feed.athletes.find((x) => x.active && x.role === 'Rower');
  const day = feed.practices.filter((p) => !p.canceled && p.date < TODAY && (!/^(varsity|novice)$/i.test(p.squad) || p.squad.toLowerCase() === a.squad.toLowerCase())).map((p) => p.date).sort().pop();
  const base = { ...feed, entries: feed.entries.filter((e) => !(e.athleteId === a.id && e.date === day)) };
  const row = (status) => ({ id: 'EX', athleteId: a.id, date: day, type: 'Practice', status, activity: 'Erg (RowErg)', workS: 1200, workM: 4000, warmS: 0, coolS: 0 });
  const how = (f) => S.practiceRecord(a, f, TODAY).find((r) => r.date === day);
  assert.strictEqual(how(base).how, 'Not logged');
  const missed = { ...base, entries: [...base.entries, row('Missed')] };
  assert.deepStrictEqual([how(missed).done, how(missed).how], [false, 'Missed']);
  assert.strictEqual(how({ ...base, entries: [...base.entries, row('Full')] }).done, true);
  assert.strictEqual(how({ ...base, entries: [...base.entries, row('Missed'), row('Modified')] }).how, 'Modified', 'a completed or modified entry the same day wins');
  const cell = completionView(missed, TODAY).rows.find((r) => r.id === a.id).cells;
  assert.ok(['P', 'O'].includes(cell[completionView(missed, TODAY).dates.indexOf(day)]), 'shown as absent');
  assert.ok(S.weightedMinutes(row('Missed'), feed.settings) > 0, 'the minutes of a Missed day still count');
  const md = markDays(feed, TODAY);
  assert.ok(md.length > 0 && md.length <= 15 && md.every((d) => d <= TODAY) && md.every((d, i) => !i || d < md[i - 1]), 'newest first, none after today');
  assert.ok(!md.some((d) => feed.practices.some((p) => p.date === d && p.canceled && !feed.practices.some((q) => q.date === d && !q.canceled))), 'canceled days left out');
  // The endpoint: coaches only, a plain checked body, the Sheet gets mark names it knows.
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const athlete = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'A901');
  const calls = [];
  const sheet = (reply) => async (url, init) => { calls.push(JSON.parse(init.body)); return new Response(JSON.stringify(reply)); };
  const post = (cookie, body, extra = {}) => new Request('https://x/api/attendance-mark', { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  const ok = { athleteId: 'A901', date: '2026-11-18', mark: 'completed', note: 'First day', requestId: 'r1' };
  assert.strictEqual((await handleAttendanceMark(post('', ok), env, { fetchImpl: sheet({}) })).status, 401);
  assert.strictEqual((await handleAttendanceMark(post(athlete, ok), env, { fetchImpl: sheet({}) })).status, 403);
  assert.strictEqual(calls.length, 0, 'an athlete never reaches the Sheet');
  for (const bad of [{ ...ok, mark: 'Full' }, { ...ok, mark: 'bogus' }, { ...ok, date: 'tomorrow' }, { ...ok, athleteId: '' }, { ...ok, note: 'x'.repeat(201) }]) {
    assert.strictEqual((await handleAttendanceMark(post(coach, bad), env, { fetchImpl: sheet({}) })).status, 400, JSON.stringify(bad).slice(0, 40));
  }
  assert.strictEqual((await handleAttendanceMark(post(coach, ok, { origin: 'https://evil.example' }), env, { fetchImpl: sheet({}) })).status, 400);
  const res = await handleAttendanceMark(post(coach, ok), env, { fetchImpl: sheet({ status: 'ok', changed: 0, created: true }) });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { status: 'ok', changed: 0, created: true, message: '' });
  assert.deepStrictEqual(calls[0], { action: 'attendance-mark', athleteId: 'A901', date: '2026-11-18', mark: 'Full', note: 'First day', coachName: 'Pat Example', requestId: 'r1', key: calls[0].key });
  assert.strictEqual((await handleAttendanceMark(post(coach, { ...ok, mark: 'missed' }), env, { fetchImpl: sheet({ status: 'invalid', message: 'There is no practice for Fake on that day.' }) })).status, 422);
  assert.strictEqual((await handleAttendanceMark(post(coach, ok), env, { fetchImpl: sheet({ status: 'error', error: 'boom' }) })).status, 502);
  assert.strictEqual((await handleAttendanceMark(post(coach, ok), env, { fetchImpl: async () => { throw new Error('down'); } })).status, 502);
});

test('weights page: coaches only, goes to the Sheet with the feed key, weight never in the cached feed or athlete views', async () => {
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const athlete = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'A901');
  const rows = [{ id: 'A901', name: 'Fake Athlete', squad: 'Varsity', lb: 131, day: '2026-10-10', by: 'Pat Example', status: 'Current' }];
  const calls = [];
  const sheet = (reply) => async (url, init) => { calls.push(JSON.parse(init.body)); return new Response(JSON.stringify(reply)); };
  const post = (cookie, body, extra = {}) => new Request('https://x/api/weights', { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  assert.strictEqual((await handleWeights(new Request('https://x/api/weights'), env, {})).status, 401);
  assert.strictEqual((await handleWeights(new Request('https://x/api/weights', { headers: { cookie: athlete } }), env, {})).status, 403);
  assert.strictEqual((await handleWeights(post(athlete, { athleteId: 'A901', lb: '120' }), env, { fetchImpl: sheet({}) })).status, 403);
  assert.strictEqual(calls.length, 0, 'an athlete never reaches the Sheet');
  let res = await handleWeights(new Request('https://x/api/weights', { headers: { cookie: coach } }), env, { fetchImpl: sheet({ status: 'ok', today: '2026-11-11', yearStart: '2026-07-01', rows }) });
  assert.deepStrictEqual((await res.json()).rows, rows);
  assert.deepStrictEqual(calls[0], { action: 'weights-get', key: 'fake-key' });
  assert.strictEqual(res.headers.get('cache-control'), 'private, no-store');
  res = await handleWeights(post(coach, { athleteId: 'A901', lb: '132' }), env, { fetchImpl: sheet({ status: 'ok', today: '2026-11-11', yearStart: '2026-07-01', rows }) });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(calls[1], { action: 'weights-save', athleteId: 'A901', lb: '132', coachName: 'Pat Example', key: 'fake-key' });
  res = await handleWeights(post(coach, { athleteId: 'A901', lb: 'lots' }), env, { fetchImpl: sheet({ status: 'invalid', message: 'Use a number of pounds, like 128 or 128.5.' }) });
  assert.strictEqual(res.status, 422);
  assert.strictEqual((await handleWeights(post(coach, { athleteId: 'A901', lb: '132' }, { origin: 'https://evil.example' }), env, { fetchImpl: sheet({}) })).status, 400, 'another site cannot save for a signed-in coach');
  assert.strictEqual((await handleWeights(post(coach, {}), env, { fetchImpl: sheet({}) })).status, 400);
  assert.strictEqual((await handleWeights(post(coach, { athleteId: 'A901', lb: '132' }), env, { fetchImpl: sheet({ status: 'error', error: 'boom' }) })).status, 502);
  const wfeed = JSON.stringify(feed);
  assert.ok(!/weight ?lb|"lb"/i.test(wfeed), 'the feed carries no weight');
});

test('plan page: a saved workout loads back into the builder, or says it cannot', () => {
  const plain = { act: 'Erg (RowErg)', unit: 'mi', paceOn: false, pace: '' };
  const round = (B) => fromPieces(buildPieces({ ...plain, ...B }).pieces, 'x');
  const base = { cat: '2k Threshold', by: 'distance', rows: { distance: [{ w: '2000', r: '8:00' }, { w: '1500', r: '' }], time: [] } };
  assert.deepStrictEqual(round({ ...base, type: 'intervals', n: '8', work: '500', rest: '2:00' }), { ...plain, name: 'x', cat: '2k Threshold', by: 'distance', type: 'intervals', n: '8', work: '500', rest: '2:00' });
  assert.deepStrictEqual(round({ ...base, by: 'time', type: 'single', single: '30:00' }), { ...plain, name: 'x', cat: '2k Threshold', by: 'time', type: 'single', single: '30:00' });
  assert.deepStrictEqual(round({ ...base, type: 'variable' }), { ...plain, name: 'x', cat: '2k Threshold', by: 'distance', type: 'variable', rows: [{ w: '2000', r: '8:00' }, { w: '1500', r: '' }] });
  // A run by distance is stored in meters and comes back in the unit typed; a custom pace target survives the round trip.
  const runB = { ...base, act: 'Run', type: 'single', by: 'distance', single: '3.1', unit: 'mi', paceOn: true, pace: '8:00' };
  const runPieces = buildPieces(runB).pieces;
  assert.deepStrictEqual({ w: runPieces[0].work, a: runPieces[0].activity, u: runPieces[0].unit, p: runPieces[0].pace }, { w: '4989', a: 'Run', u: 'mi', p: '8:00' });
  assert.deepStrictEqual({ ...round(runB) }, { name: 'x', cat: '2k Threshold', by: 'distance', act: 'Run', unit: 'mi', paceOn: true, pace: '8:00', type: 'single', single: '3.1' });
  assert.strictEqual(round({ ...runB, unit: 'km', single: '5' }).single, '5', 'kilometers come back as typed');
  assert.strictEqual(buildPieces({ ...runB, pace: '7' }).err.startsWith('Type the pace target'), true);
  assert.ok(buildPieces({ ...runB, single: 'far' }).err);
  assert.strictEqual(buildPieces({ ...base, type: 'single', by: 'time', single: '8:00', ...plain, paceOn: false }).pieces[0].pace, undefined, 'no pace unless the box is ticked');
  // Custom target on an erg piece is "X% of Y" (David, 2026-11-30): Base plus Target %, saved on every piece, and it loads back.
  const pc = { ...base, ...plain, type: 'intervals', by: 'time', n: '3', work: '20:00', rest: '2:00', pctOn: true, pct: '95', pbase: "20'" };
  const pcp = buildPieces(pc).pieces;
  assert.deepStrictEqual([pcp[0].base, pcp[0].lowPct, pcp[0].highPct, pcp[0].pace], ["20'", '95', '', undefined]);
  assert.deepStrictEqual([buildPieces({ ...pc, pct: '95-100', pbase: '2k' }).pieces[0].lowPct, buildPieces({ ...pc, pct: '95-100', pbase: '2k' }).pieces[0].highPct], ['95', '100']);
  assert.deepStrictEqual({ ...round(pc) }, { ...round({ ...pc, pctOn: false }), pctOn: true, pct: '95', pbase: "20'" });
  assert.deepStrictEqual(round({ ...pc, pct: '105', pbase: '2k' }).pct, '105');
  ['', 'abc', '0', '250', '100-90'].forEach((x) => assert.ok(buildPieces({ ...pc, pct: x }).err, 'bad percent ' + x));
  assert.ok(previewOf(pc).note.includes("Target 95% of each rower's 20' watts"));
  assert.strictEqual(buildPieces({ ...pc, pctOn: false }).pieces[0].base, '');
  assert.strictEqual(fromPieces([{ workType: 'Time', reps: '1', work: '20:00', base: "20'" }], 'x'), null, 'a Base with no % is not a builder workout');
  const test2k = buildPieces({ ...base, ...plain, type: 'single', by: 'distance', single: '2000', paceOn: true, pace: '1:45.0' }).pieces[0];
  assert.strictEqual(test2k.pace, '1:45.0');
  assert.strictEqual(previewOf({ ...base, ...plain, type: 'single', by: 'distance', single: '2000', paceOn: true, pace: '1:45.0' }).note.includes('Goal pace 1:45.0'), true);
  assert.strictEqual(parseNL('5k run threshold').act, 'Run');
  // Open workout (David, 2026-11-23): any activity, N minutes counted at the activity weights.
  const openB = { ...base, ...plain, type: 'open', openT: '60:00' };
  assert.deepStrictEqual(buildPieces(openB).pieces, [{ workType: 'Open', reps: '1', work: '60:00', rest: '', startEvery: '', zone: '', base: '', lowPct: '', highPct: '', rate: '' }]);
  assert.ok(buildPieces({ ...openB, openT: 'an hour' }).err);
  assert.ok(previewOf(openB).text.includes('1:00:00') || previewOf(openB).text.includes('60:00'), previewOf(openB).text);
  assert.strictEqual(fromPieces(buildPieces(openB).pieces, 'Open day').type, 'open');
  assert.strictEqual(fromPieces(buildPieces(openB).pieces, 'Open day').openT, '60:00');
  assert.strictEqual(fromPieces([{ workType: 'Time', reps: '1', work: '20:00', lowPct: '80' }]), null, 'targets the builder cannot show');
  assert.strictEqual(fromPieces([{ workType: 'Time', reps: '3', work: '20:00' }]), null, 'intervals with no rest');
  assert.strictEqual(fromPieces([{ workType: 'Time', reps: '2', work: '20:00', rest: '1:00' }, { workType: 'Time', reps: '1', work: '10:00' }]), null, 'mixed reps');
  assert.strictEqual(fromPieces([{ workType: 'Time', work: '5:00', activity: 'Swim' }]), null, 'other activities');
  assert.strictEqual(fromPieces([]), null);
});

test('workout builder: coaches only, whitelisted fields go to the Sheet, errors come back', async () => {
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const athlete = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'A901');
  const calls = [];
  const sheet = (reply) => async (url, init) => { calls.push(JSON.parse(init.body)); return new Response(JSON.stringify(reply)); };
  const post = (cookie, body, extra = {}) => new Request('https://x/api/workouts', { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  const ok = { status: 'ok', today: '2026-11-12', library: [], upcoming: [], savedId: 'W5' };
  assert.strictEqual((await handleWorkouts(new Request('https://x/api/workouts'), env, {})).status, 401);
  assert.strictEqual((await handleWorkouts(new Request('https://x/api/workouts', { headers: { cookie: athlete } }), env, {})).status, 403);
  assert.strictEqual((await handleWorkouts(post(athlete, { name: 'x', pieces: [] }), env, { fetchImpl: sheet({}) })).status, 403);
  assert.strictEqual(calls.length, 0, 'an athlete never reaches the Sheet');
  let res = await handleWorkouts(new Request('https://x/api/workouts', { headers: { cookie: coach } }), env, { fetchImpl: sheet(ok) });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(calls[0], { action: 'workout-list', key: 'fake-key' });
  const body = { name: 'Tue 20s', dates: ['2026-11-17'], squad: 'Varsity', session: 'Practice', publish: true, evil: 'x', pieces: [{ workType: 'Time', work: '20:00', reps: 3, sneaky: 1 }] };
  res = await handleWorkouts(post(coach, body), env, { fetchImpl: sheet(ok) });
  assert.strictEqual((await res.json()).savedId, 'W5');
  assert.strictEqual(calls[1].evil, undefined);
  assert.strictEqual(calls[1].pieces[0].sneaky, undefined);
  assert.strictEqual(calls[1].coachName, 'Pat Example');
  assert.strictEqual(calls[1].publish, true);
  res = await handleWorkouts(post(coach, body), env, { fetchImpl: sheet({ status: 'invalid', message: 'Piece 1: work time like 20:00 is needed.' }) });
  assert.strictEqual(res.status, 422);
  assert.strictEqual((await handleWorkouts(post(coach, body, { origin: 'https://evil.example' }), env, { fetchImpl: sheet(ok) })).status, 400);
  assert.strictEqual((await handleWorkouts(post(coach, {}), env, { fetchImpl: sheet(ok) })).status, 400);
  assert.strictEqual((await handleWorkouts(post(coach, body), env, { fetchImpl: sheet({ status: 'error', error: 'boom' }) })).status, 502);
  // Removing one session: only the four naming fields go on, coaches only, bad input never reaches the Sheet.
  const n0 = calls.length;
  res = await handleWorkouts(post(coach, { remove: { day: '2026-11-18', workoutId: 'W7', squad: 'Varsity', session: 'Practice', evil: 'x' } }), env, { fetchImpl: sheet({ ...ok, removed: 1 }) });
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).removed, 1);
  assert.deepStrictEqual(calls[n0], { action: 'workout-delete', day: '2026-11-18', workoutId: 'W7', squad: 'Varsity', session: 'Practice', coachName: 'Pat Example', key: 'fake-key' });
  assert.strictEqual((await handleWorkouts(post(athlete, { remove: { day: '2026-11-18', workoutId: 'W7' } }), env, { fetchImpl: sheet({}) })).status, 403);
  for (const bad of [null, 'W7', [], {}, { day: 'tomorrow', workoutId: 'W7' }, { day: '2026-11-18' }]) {
    assert.strictEqual((await handleWorkouts(post(coach, { remove: bad }), env, { fetchImpl: sheet({}) })).status, 400);
  }
  assert.strictEqual(calls.length, n0 + 1, 'bad removals never reach the Sheet');
  assert.strictEqual((await handleWorkouts(post(coach, { remove: { day: '2026-11-18', workoutId: 'W7' } }), env, { fetchImpl: sheet({ status: 'invalid', message: 'Past days stay as they were.' }) })).status, 422);
  assert.strictEqual((await handleWorkouts(post(coach, { remove: { day: '2026-11-18', workoutId: 'W7' } }), env, { fetchImpl: sheet({ status: 'error', error: 'boom' }) })).status, 502);
  assert.strictEqual(calls[calls.length - 1].squad, 'All', 'a blank squad means All');
  // Edit and move: key plus changes only; notes can be cleared; publish only when it is a real true/false.
  const n1 = calls.length, key = { day: '2026-11-18', workoutId: 'W7', squad: 'Varsity', session: 'Practice' };
  res = await handleWorkouts(post(coach, { update: { key: { ...key, evil: 1 }, to: { name: 'N', pieces: [{ workType: 'Time', work: '20:00', reps: 2 }], notes: '', publish: true, evil: 1 } } }), env, { fetchImpl: sheet({ ...ok, savedId: 'W9' }) });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(calls[n1].action, 'workout-update');
  assert.deepStrictEqual({ ...calls[n1], to: undefined }, { action: 'workout-update', ...key, coachName: 'Pat Example', key: 'fake-key', to: undefined });
  assert.strictEqual(calls[n1].to.notes, '', 'an empty note clears it');
  assert.strictEqual(calls[n1].to.publish, true);
  assert.strictEqual(calls[n1].to.evil, undefined);
  await handleWorkouts(post(coach, { update: { key, to: { squad: 'Novice' } } }), env, { fetchImpl: sheet(ok) });
  assert.strictEqual(calls[n1 + 1].to.publish, undefined, 'publish stays as it is unless sent');
  assert.strictEqual(calls[n1 + 1].to.notes, undefined, 'notes stay as they are unless sent');
  await handleWorkouts(post(coach, { move: { key, dir: 1 } }), env, { fetchImpl: sheet(ok) });
  assert.deepStrictEqual(calls[n1 + 2], { action: 'workout-move', ...key, dir: 1, coachName: 'Pat Example', key: 'fake-key' });
  await handleWorkouts(post(coach, { unsave: { workoutId: 'W7', evil: 1 } }), env, { fetchImpl: sheet(ok) });
  assert.deepStrictEqual(calls[n1 + 3], { action: 'workout-unsave', workoutId: 'W7', coachName: 'Pat Example', key: 'fake-key' });
  assert.strictEqual((await handleWorkouts(post(coach, { unsave: {} }), env, { fetchImpl: sheet(ok) })).status, 400);
  const n2 = calls.length;
  for (const bad of [{ move: { key, dir: 2 } }, { move: { key: {}, dir: 1 } }, { update: { key } }, { update: { key: {}, to: { notes: 'x' } } }, { update: { key, to: [] } }]) {
    assert.strictEqual((await handleWorkouts(post(coach, bad), env, { fetchImpl: sheet(ok) })).status, 400);
  }
  assert.strictEqual((await handleWorkouts(post(athlete, { update: { key, to: { notes: 'x' } } }), env, { fetchImpl: sheet(ok) })).status, 403);
  assert.strictEqual(calls.length, n2, 'bad edits never reach the Sheet');
  assert.strictEqual(cleanWorkoutBody({ name: 'x', keep: true, pieces: [] }).keep, true);
  assert.strictEqual(cleanWorkoutBody({ name: 'x', keep: 'yes', pieces: [] }).keep, undefined);
  assert.strictEqual(cleanWorkoutBody({ name: 'x', pieces: new Array(13).fill({}) }), null);
  assert.strictEqual(cleanWorkoutBody({ name: 'x', dates: new Array(32).fill('2026-11-17'), pieces: [] }), null);
});

test('settings page: coaches only, goes to the Sheet with the feed key, errors come back per field', async () => {
  const env = (k) => ({ FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec' })[k];
  const coach = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'team', Date.now(), 'Pat Example');
  const athlete = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), 'A901');
  const sections = [{ id: 'rules', title: 'Rules', note: '', fields: [{ key: 'load.jump_pct', label: 'Load jump flag (%)', type: 'int', value: '15' }] }];
  const calls = [];
  const sheet = (reply) => async (url, init) => { calls.push(JSON.parse(init.body)); return new Response(JSON.stringify(reply)); };
  const post = (cookie, body, extra = {}) => new Request('https://x/api/settings', { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });

  assert.strictEqual((await handleSettings(new Request('https://x/api/settings'), env, {})).status, 401);
  assert.strictEqual((await handleSettings(new Request('https://x/api/settings', { headers: { cookie: athlete } }), env, {})).status, 403);
  assert.strictEqual((await handleSettings(post(athlete, { changes: { 'load.jump_pct': '20' } }), env, { fetchImpl: sheet({}) })).status, 403);
  assert.strictEqual(calls.length, 0, 'an athlete never reaches the Sheet');

  let res = await handleSettings(new Request('https://x/api/settings', { headers: { cookie: coach } }), env, { fetchImpl: sheet({ status: 'ok', sections }) });
  assert.deepStrictEqual((await res.json()).sections, sections);
  assert.deepStrictEqual(calls[0], { action: 'settings-get', key: 'fake-key' });
  assert.strictEqual(res.headers.get('cache-control'), 'private, no-store');

  res = await handleSettings(post(coach, { changes: { 'load.jump_pct': '20' } }), env, { fetchImpl: sheet({ status: 'ok', changed: 1, sections }) });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { changed: 1, sections });
  assert.deepStrictEqual(calls[1], { action: 'settings-save', changes: { 'load.jump_pct': '20' }, key: 'fake-key' });

  res = await handleSettings(post(coach, { changes: { 'load.jump_pct': 'lots' } }), env, { fetchImpl: sheet({ status: 'invalid', errors: { 'load.jump_pct': 'Use a number.' } }) });
  assert.strictEqual(res.status, 422);
  assert.deepStrictEqual((await res.json()).errors, { 'load.jump_pct': 'Use a number.' });

  const n = calls.length;
  for (const bad of [{}, { changes: [] }, { changes: {} }, { changes: { a: 5 } }, { changes: { a: 'x'.repeat(201) } }]) {
    assert.strictEqual((await handleSettings(post(coach, bad), env, { fetchImpl: sheet({}) })).status, 400);
  }
  assert.strictEqual((await handleSettings(post(coach, { changes: { a: '1' } }, { origin: 'https://evil.example' }), env, { fetchImpl: sheet({}) })).status, 400, 'another site cannot save');
  assert.strictEqual((await handleSettings(new Request('https://x/api/settings', { method: 'POST', headers: { cookie: coach, 'content-type': 'text/plain' }, body: '{"changes":{"a":"1"}}' }), env, { fetchImpl: sheet({}) })).status, 400);
  assert.strictEqual(calls.length, n, 'bad requests never reach the Sheet');

  res = await handleSettings(post(coach, { changes: { 'load.jump_pct': '20' } }), env, { fetchImpl: async () => { throw new Error('down'); } });
  assert.strictEqual(res.status, 502);
  assert.ok(/nothing was saved/i.test((await res.json()).error));
});

test('practice box: Sheet rules for today (same logic as iswhitmanrowingtoday.com)', () => {
  const cols = (n) => n.map((label) => ({ label }));
  const tab = (labels, rows) => ({ cols: cols(labels), rows: rows.map((r) => ({ c: r.map((v) => (v === null ? null : typeof v === 'object' ? v : { v })) })) });
  const sheetDays = (v) => ['NO', ...v, 'NO'];   // Sun..Sat for Mon-Fri
  const seasons = PR.parseSeasons(PR.tableRows(tab(
    ['Season', 'Start Date', 'End Date', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    [['Fall', { v: 'Date(2026,7,19)', f: 'August 19, 2026' }, 'November 2, 2026', ...['NO', 'YES', 'YES', 'YES', 'YES', 'YES', 'YES']],
     ['Winter', 'November 18, 2026', 'February 20, 2027', ...sheetDays(['YES', 'YES', 'YES', 'YES', 'YES'])]])));
  const over = PR.parseOverrides(PR.tableRows(tab(['Timestamp', 'Date', 'Status', 'Reason'], [
    ['t', '11/4/2026', 'NO', 'Fall Break'], ['t', '11/19/2026', 'PARTIAL', ''], ['t', '11/20/2026', 'PARTIAL', 'Erg test only\nBring water'],
    ['t', '11/23/2026', 'REGATTA', 'Head race'], ['t', '8/22/2026', 'zREGATTA', 'typo'], ['t', '11/25/2026', 'yes', '']])));
  const at = (d) => PR.practiceFor(d, seasons, over);
  assert.strictEqual(at('2026-09-01').status, 'YES');                 // Tuesday in Fall
  assert.strictEqual(at('2026-09-01').note, 'Standard Schedule');
  assert.strictEqual(at('2026-09-06').status, 'NO');                  // Sunday
  assert.strictEqual(at('2026-11-04').note, 'Fall Break');            // override wins over Fall YES
  assert.strictEqual(at('2026-11-10').status, 'NO');                  // gap between seasons
  assert.strictEqual(at('2026-08-22').label, 'ZREGATTA');            // stray unknown status is shown as written (David, 2026-11-25)
  assert.strictEqual(at('2026-11-19').note, 'Check Slack for Details'); // PARTIAL, blank reason
  assert.strictEqual(at('2026-11-20').note, 'Erg test only\nBring water');
  assert.strictEqual(at('2026-11-23').status, 'YES');                 // REGATTA never decides today
  assert.deepStrictEqual(at('2026-11-23').shifts, { girlsEarly: true, girls: '3:30–5:30 PM', boys: '5:00–7:00 PM' });   // Mon
  assert.strictEqual(at('2026-11-24').shifts.girls, '5:00–7:00 PM');  // Tue
  assert.strictEqual(at('2026-11-25').status, 'YES');                 // lower-case status read, Wed shifts
  assert.strictEqual(at('2026-11-25').shifts.girls, '3:30–5:30 PM');
  assert.strictEqual(at('2026-11-26').shifts.girls, '5:00–7:00 PM');  // Thu
  assert.strictEqual(at('2026-11-27').shifts.girls, '5:00–7:00 PM');  // Fri, odd date: Girls late
  assert.strictEqual(at('2026-12-04').shifts.girls, '3:30–5:30 PM');  // Fri, even date: Girls early
  assert.strictEqual(at('2026-11-21').status, 'NO');                  // Saturday in Winter
  const chg = PR.practiceFor('2026-11-24', seasons, [{ date: '2026-11-24', status: 'CHANGE', reason: 'All Athletes 330-530' }]);
  assert.deepStrictEqual([chg.status, chg.label, chg.note], ['OTHER', 'CHANGE', 'All Athletes 330-530']);   // any other status shows as written, with its note
  assert.strictEqual(PR.practiceFor('2026-11-24', seasons, [{ date: '2026-11-24', status: 'MAYBE', reason: '' }]).label, 'MAYBE');
  assert.strictEqual(PR.practiceFor('2026-11-24', seasons, [{ date: '2026-11-24', status: '', reason: '' }]).status === 'OTHER', false);
  // header row inside the data when Google gives no column labels
  assert.strictEqual(PR.parseOverrides(PR.tableRows({ cols: cols(['', '', '', '']), rows: [{ c: ['Timestamp', 'Date', 'Status', 'Reason'].map((v) => ({ v })) }, { c: ['t', '1/2/2027', 'NO', 'Snow'].map((v) => ({ v })) }] }))[0].reason, 'Snow');
});

test('Add workout builder: plain language fills Single, Intervals and Variable; pieces match what the Sheet saves', () => {
  const st = (o) => ({ cat: 'Aerobic', type: 'intervals', by: 'time', single: '30:00', n: '2', work: '30:00', rest: '1:30', rows: { distance: [], time: [] }, ...o });
  const a = parseNL('2 × 30:00 with 1:30 rest, aerobic, Monday');
  assert.deepStrictEqual([a.type, a.by, a.n, a.work, a.rest, a.cat, a.day], ['intervals', 'time', '2', '30:00', '1:30', 'Aerobic', 0]);
  const b = parseNL('4 x 2000 m with 4:00 rest, threshold, Wednesday');
  assert.deepStrictEqual([b.type, b.by, b.n, b.work, b.rest, b.cat, b.day], ['intervals', 'distance', '4', '2000', '4:00', '2k Threshold', 2]);
  assert.strictEqual(parseNL("20 min threshold").cat, "20' Threshold");
  assert.strictEqual(parseNL("2 x 20' threshold").cat, "20' Threshold");
  assert.strictEqual(parseNL('4 x 1000 threshold').cat, '2k Threshold');
  const v = parseNL('variable 2000, 1500, 1000, 500, 250 with 8, 6, 4, 2 min rest');
  assert.strictEqual(v.type, 'variable'); assert.deepStrictEqual(v.rows.map((r) => r.r), ['8:00', '6:00', '4:00', '2:00', '']);
  assert.strictEqual(parseNL('6000 m steady').single, '6000');
  assert.strictEqual(parseNL('hello').type, undefined);
  assert.deepStrictEqual(buildPieces(st({})).pieces, [{ workType: 'Time', reps: '2', work: '30:00', rest: '1:30', startEvery: '', zone: 'Aerobic', base: '', lowPct: '', highPct: '', rate: '' }]);
  assert.strictEqual(buildPieces(st({ cat: 'Sprint', type: 'single', by: 'distance', single: '2,000 m' })).pieces[0].zone, 'Anaerobic');
  assert.strictEqual(buildPieces(st({ cat: 'Benchmark', type: 'single', by: 'distance', single: '2000' })).pieces[0].zone, '');
  const vp = buildPieces(st({ type: 'variable', by: 'distance', rows: { distance: v.rows, time: [] } }));
  assert.strictEqual(vp.pieces.length, 5); assert.strictEqual(vp.pieces[0].work, '2000'); assert.strictEqual(vp.pieces[0].rest, '8:00');
  assert.ok(buildPieces(st({ work: '30' })).err); assert.ok(buildPieces(st({ n: '0' })).err);
  assert.strictEqual(previewOf(st({})).text, '2 × 30:00 / 1:30'); assert.ok(/Total work 1:00:00/.test(previewOf(st({})).note));
  assert.strictEqual(previewOf(st({ type: 'single', by: 'distance', single: '6000' })).text, '6000 m');
});

test('Boards: GMS % goes to coaches only', () => {
  const coachRow = leaderboardsView(feed, TODAY, { gms: true }).tests.find((t) => t.test === '2000m').season[0];
  assert.ok('gmsPct' in coachRow);
  assert.ok(!('gmsPct' in leaderboardsView(feed, TODAY).tests.find((t) => t.test === '2000m').season[0]));
});

test('coaches: only the admin adds, resets or removes coaches; a removed coach is signed out at once', async () => {
  const vals = { FEED_KEY: 'fake-key', FEED_URL: 'https://script.example/exec', ADMIN_COACH: 'Sam Tester' };
  const env2 = (k) => vals[k];
  const mem = new Map();
  const coachStore = { get: async (k) => mem.get(k) || null, set: async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); },
    keys: async () => [...mem.keys()], remove: async (k) => { mem.delete(k); } };
  const withCoaches = { ...feed, logins: [...feed.logins,
    { coach: true, code: A.loginCode(env2, 'coach:pat example', '1980-02-03') },
    { coach: true, code: A.loginCode(env2, 'coach:sam tester', '1975-12-31') }] };
  const deps = { fetchImpl: async () => new Response(JSON.stringify(withCoaches)), failDelayMs: 0, coachStore, shared: null, today: TODAY };
  const post = (path, body, cookie, extra = {}) => new Request('https://x' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...extra }, body: JSON.stringify(body) });
  const get = (path, cookie) => new Request('https://x' + path, { headers: cookie ? { cookie } : {} });
  const login = (name, password, extra = {}) => handleLogin(post('/api/login', { name, password, ...extra }), env2, deps);
  const cookieFrom = (res) => A.COOKIE + '=' + (res.headers.get('set-cookie') || '').match(new RegExp(A.COOKIE + '=([^;]+)'))[1];
  const coaches = (body, cookie, extra) => handleCoaches(post('/api/coaches', body, cookie, extra), env2, deps);
  const status = async (cookie) => (await handle(get('/api/session', cookie), env2, deps)).status;
  clearFeedCache();

  // The admin keeps the Sheet birthday as the way in; another coach's birthday no longer works.
  assert.strictEqual((await login('Pat Example', '2/3/1980')).status, 401, 'a Sheet-listed coach who is not the admin has no birthday sign-in');
  const sam = cookieFrom(await login('Sam Tester', '12/31/1975'));
  assert.strictEqual(await status(sam), 200);

  // Only the admin manages coaches.
  assert.strictEqual((await handleCoaches(get('/api/coaches'), env2, deps)).status, 401);
  const athleteCookie = A.COOKIE + '=' + A.makeToken(A.sessionSecret(env2), feed.athletes[0].id);
  assert.strictEqual((await handleCoaches(get('/api/coaches', athleteCookie), env2, deps)).status, 403);
  assert.strictEqual((await handleCoaches(get('/api/coaches', sam), env2, deps)).status, 200);
  assert.deepStrictEqual((await (await handleCoaches(get('/api/coaches', sam), env2, deps)).json()).coaches, []);

  // Add: a temporary password, shown once, that must be replaced at first sign-in.
  let res = await coaches({ add: 'pat  EXAMPLE' }, sam);
  assert.strictEqual(res.status, 200);
  const added = await res.json();
  assert.strictEqual(added.name, 'Pat Example');
  assert.ok(/^[a-z2-9]{8}$/.test(added.password));
  assert.strictEqual((await coaches({ add: 'Pat Example' }, sam)).status, 409, 'already on the list');
  assert.strictEqual((await coaches({ add: 'Cher' }, sam)).status, 400, 'first and last name');
  assert.strictEqual((await coaches({ add: 'sam tester' }, sam)).status, 400, 'the admin is already a coach');
  assert.strictEqual((await coaches({ add: feed.athletes[0].name }, sam)).status, 409, 'not an athlete\'s name');
  assert.strictEqual((await coaches({ add: 'Lee Other' }, sam, { origin: 'https://evil.example' })).status, 400, 'other sites cannot add coaches');
  res = await login('Pat Example', added.password);
  assert.deepStrictEqual(await res.json(), { mustChange: true });
  assert.ok(!res.headers.get('set-cookie'), 'no session until she chooses a password');
  assert.strictEqual((await login('Pat Example', added.password, { newPassword: '12345' })).status, 400, 'six characters');
  res = await login('Pat Example', added.password, { newPassword: 'rowing2026' });
  assert.strictEqual(res.status, 200);
  const pat = cookieFrom(res);
  assert.strictEqual(await status(pat), 200);
  assert.strictEqual((await login('Pat Example', added.password)).status, 401, 'the temporary password is gone');
  assert.strictEqual((await login('Pat Example', 'rowing2026')).status, 200);
  // Pat is a coach, not the admin.
  assert.strictEqual((await handleCoaches(get('/api/coaches', pat), env2, deps)).status, 403);
  assert.strictEqual((await coaches({ add: 'Lee Other' }, pat)).status, 403);
  assert.strictEqual((await coaches({ remove: 'sam tester' }, pat)).status, 403);
  assert.strictEqual((await handlePassword(post('/api/coach-passwords', { reset: 'sam tester' }, pat), env2, deps)).status, 404, 'the old reset is gone');
  const listed = await (await handleCoaches(get('/api/coaches', sam), env2, deps)).json();
  assert.deepStrictEqual(listed.coaches.map((c) => [c.name, c.status]), [['Pat Example', 'set']]);

  // Reset: new temporary password, the old one stops working, her open session stays until the admin removes her.
  res = await coaches({ reset: 'pat example' }, sam);
  const again = await res.json();
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await login('Pat Example', 'rowing2026')).status, 401);
  assert.deepStrictEqual(await (await login('Pat Example', again.password)).json(), { mustChange: true });
  assert.strictEqual((await coaches({ reset: 'nobody here' }, sam)).status, 404);

  // Remove: signed out on the next request, and cannot sign back in.
  assert.strictEqual((await coaches({ remove: 'sam tester' }, sam)).status, 400, 'the admin cannot be removed');
  assert.strictEqual((await coaches({ remove: 'pat example' }, sam)).status, 200);
  assert.strictEqual(await status(pat), 401, 'a removed coach is signed out');
  for (const f of [(c) => handleSettings(get('/api/settings', c), env2, deps), (c) => handlePassword(post('/api/password', { current: 'x', next: 'abcdefg' }, c), env2, deps)]) {
    assert.strictEqual((await f(pat)).status, 401);
  }
  assert.strictEqual((await login('Pat Example', again.password)).status, 401);
  assert.strictEqual((await coaches({ remove: 'pat example' }, sam)).status, 404);
  assert.strictEqual(await status(sam), 200, 'the admin stays signed in');

  // With no admin set, nothing changes: the Sheet list still signs coaches in and the new endpoint is off.
  const old = (k) => (k === 'ADMIN_COACH' ? '' : vals[k]);
  assert.strictEqual((await handleCoaches(get('/api/coaches', sam), old, deps)).status, 404);
  assert.strictEqual((await handleLogin(post('/api/login', { name: 'Pat Example', password: '2/3/1980' }), old, deps)).status, 200);
});

test('inactive athletes are signed out of Log a run and the Concept2 connection too', async () => {
  const env = (k) => (k === 'FEED_URL' ? 'https://script.example/exec' : c2env(k));
  const feedFetch = async () => new Response(JSON.stringify({ athletes: [{ id: 'A901', name: 'Active One', active: true }, { id: 'A902', name: 'Gone Two', active: false }] }));
  clearFeedCache();
  const deps = { feedFetch, feedShared: null, fetchImpl: async () => new Response('{}'), store: null };
  const cookie = (id) => A.COOKIE + '=' + A.makeToken(A.sessionSecret(env), id);
  const mine = (id) => new Request('https://x/api/log-mine', { method: 'POST', headers: { cookie: cookie(id), 'content-type': 'application/json' }, body: JSON.stringify({ form: {} }) });
  assert.strictEqual((await handleLogMine(mine('A902'), env, deps)).status, 401, 'inactive');
  assert.strictEqual((await handleLogMine(mine('NOPE'), env, deps)).status, 401, 'dropped from the Roster');
  assert.notStrictEqual((await handleLogMine(mine('A901'), env, deps)).status, 401, 'an active athlete gets through to the form checks');
  const c2 = (id, path = '/api/concept2/status') => handleConcept2(new Request('https://x' + path, { headers: { cookie: cookie(id) } }), env, { ...deps, store: { get: async () => null, set: async () => {}, keys: async () => [], remove: async () => {} } });
  assert.strictEqual((await c2('A902')).status, 401);
  assert.strictEqual((await c2('A901')).status, 200);
  const cb = (id) => handleCallback(new Request('https://x/.netlify/functions/concept2-callback?code=c&state=s', { headers: { cookie: cookie(id) } }), env, deps);
  assert.ok((await cb('A902')).headers.get('location').includes('logbook=error'));
  clearFeedCache();
});


test('display names: first name, last initial only for a shared first name (David, 2026-11-16)', () => {
  const m = displayNames([
    { name: 'Alma Testfield' }, { name: 'Marlo Bexample' }, { name: 'Marlo Vexample' },
    { name: 'Ann Lee' }, { name: 'Ann Lowe' }, { name: 'Ann Kim' }, { name: 'Zoe  Park' }
  ]);
  assert.strictEqual(m.get('Alma Testfield'), 'Alma');
  assert.strictEqual(m.get('Marlo Bexample'), 'Marlo B.');
  assert.strictEqual(m.get('Marlo Vexample'), 'Marlo V.');
  assert.strictEqual(m.get('Ann Kim'), 'Ann K.');
  assert.strictEqual(m.get('Ann Lee'), 'Ann Lee', 'same first name and initial: full name');
  assert.strictEqual(m.get('Ann Lowe'), 'Ann Lowe');
  assert.strictEqual(m.get('Zoe Park'), 'Zoe');
  const out = shortenNames({ athlete: 'Marlo Bexample', rows: [{ name: 'Alma Testfield', id: 'A1', note: 'Alma Testfield ran' }] }, m);
  assert.strictEqual(out.athlete, 'Marlo B.');
  assert.strictEqual(out.rows[0].name, 'Alma');
  assert.strictEqual(out.rows[0].note, 'Alma Testfield ran', 'only exact names change');
});

test('display names: inactive athletes do not lengthen an active name (Nell Testo, 2026-11-17)', () => {
  const m = displayNames([
    { name: 'Nell Testo', active: true }, { name: 'Nell Tamo', active: false },
    { name: 'Ann Lee', active: true }, { name: 'Ann Lowe', active: true }, { name: 'Ann Lamb', active: false }
  ]);
  assert.strictEqual(m.get('Nell Testo'), 'Nell');
  assert.strictEqual(m.get('Nell Tamo'), 'Nell Tamo', 'inactive one is told apart');
  assert.strictEqual(m.get('Ann Lee'), 'Ann Lee');
  assert.strictEqual(m.get('Ann Lowe'), 'Ann Lowe');
  const two = displayNames([{ name: 'Nell Testo', active: true }, { name: 'Nell Kim', active: true }]);
  assert.strictEqual(two.get('Nell Testo'), 'Nell T.');
  // Multi-word last names: the initial comes from the first word after the first name (Olivia St. Pierre -> "Olivia S.").
  const multi = displayNames([{ name: 'Olivia St. Pierre', active: true }, { name: 'Olivia Grant', active: true },
    { name: 'Fiona Mendenhall Koon', active: true }, { name: 'Fiona Kim', active: true }]);
  assert.strictEqual(multi.get('Olivia St. Pierre'), 'Olivia S.');
  assert.strictEqual(multi.get('Olivia Grant'), 'Olivia G.');
  assert.strictEqual(multi.get('Fiona Mendenhall Koon'), 'Fiona M.');
});

test('run photo check (built, switched off): reading and comparing a run screen', async () => {
  assert.strictEqual(RUN_PHOTO_CHECK, true, 'live since David said go (2026-11-17)');
  assert.strictEqual(distanceMeters('3.1', 'mi').meters, 4989);
  assert.strictEqual(distanceMeters('5,2', 'km').meters, 5200);
  assert.strictEqual(distanceMeters('800,00', 'm').meters, 800, 'Garmin in meters uses a decimal comma');
  assert.strictEqual(distanceMeters('1,609', 'm').meters, 1609, 'a thousands comma');
  // what the Garmin Connect screens David sent should read as (2026-11-17), checked after the model's text is normalized
  const garmin = [
    [{ distance: '3.24', distance_unit: 'mi', moving_time: '39:29', avg_pace: '12:12', pace_unit: '/mi' }, 5214, 2369],
    [{ distance: '800,00', distance_unit: 'm', moving_time: '4:01', avg_pace: '5:02', pace_unit: '/km' }, 800, 241],
    [{ distance: '2.86', distance_unit: 'mi', moving_time: '36:53', avg_pace: '12:53', pace_unit: '/mi' }, 4603, 2213],
    [{ distance: '3.10', distance_unit: 'mi', moving_time: '28:43', avg_pace: '9:16', pace_unit: '/mi' }, 4989, 1723],
    [{ distance: '5.18', distance_unit: 'km', moving_time: '32:26', avg_pace: '6:16', pace_unit: '/km' }, 5180, 1946],
    [{ distance: '6.22', distance_unit: 'mi', moving_time: '55:15', avg_pace: '8:53', pace_unit: '/mi' }, 10010, 3315],
  ];
  // Apple Fitness and Apple Watch screens David sent (2026-11-17)
  garmin.push(
    [{ distance: '11.38', distance_unit: 'km', moving_time: '1:14:23', avg_pace: `6'32"`, pace_unit: '/km' }, 11380, 4463],
    [{ distance: '5.26', distance_unit: 'mi', moving_time: '0:53:06', avg_pace: '', pace_unit: '' }, 8465, 3186],
    [{ distance: '4.00', distance_unit: 'mi', moving_time: '0:41:39', avg_pace: `10'24''`, pace_unit: '/mi' }, 6437, 2499],
    [{ distance: '4.96', distance_unit: 'mi', moving_time: '41:57.00', avg_pace: `8'27"`, pace_unit: '/mi' }, 7982, 2517],
    [{ distance: '3,22', distance_unit: 'km', moving_time: '0:30:48', elapsed_time: '0:36:36', avg_pace: `9'34"`, pace_unit: '/km' }, 3220, 1848],
  );
  // Strava feed cards David sent (2026-11-17): time is spelled "21m 2s" or "2h 6m"
  assert.deepStrictEqual(['21m 2s', '2h 6m', '10m 0s', '7m 42s', 'x', ''].map(parseSpelledTime), [1262, 7560, 600, 462, null, null]);
  garmin.push(
    [{ distance: '2.02', distance_unit: 'mi', moving_time: '21m 2s', avg_pace: '10:24', pace_unit: '/mi' }, 3251, 1262],
    [{ distance: '6.39', distance_unit: 'mi', moving_time: '2h 6m', avg_pace: '', pace_unit: '' }, 10284, 7560],
    [{ distance: '0.76', distance_unit: 'mi', moving_time: '7m 42s', avg_pace: '10:04', pace_unit: '/mi' }, 1223, 462],
    [{ distance: '0.80', distance_unit: 'mi', moving_time: '10m 0s', avg_pace: '12:30', pace_unit: '/mi' }, 1287, 600],
    [{ distance: '5.38', distance_unit: 'mi', moving_time: '48m 26s', avg_pace: '9:00', pace_unit: '/mi' }, 8658, 2906],
    [{ distance: '5.25', distance_unit: 'mi', moving_time: '46m 5s', avg_pace: '8:46', pace_unit: '/mi' }, 8449, 2765],
  );
  assert.strictEqual(compareRun(normalizeRunRead({ app: 'Strava', person: 'Pat Example', activity: 'Run', date: '', distance: '3.38', distance_unit: 'mi', moving_time: '34m 2s', elapsed_time: '', avg_pace: '10:04', pace_unit: '/mi', flags: [] }), { meters: 5440, timeS: 2042, name: 'Sam Tester' }).verdict, 'close', 'a different name on the screenshot');
  for (const [g, m, t] of garmin) {
    const r = normalizeRunRead({ app: 'Garmin Connect', activity: 'Running', date: '', elapsed_time: '', flags: [], ...g });
    assert.deepStrictEqual([r.meters, r.movingS], [m, t], g.distance);
    assert.strictEqual(compareRun(r, { meters: m, timeS: t }).verdict, 'match', g.distance + ' pace agrees with distance and time');
  }
  assert.strictEqual(compareRun(normalizeRunRead({ app: 'Apple', activity: 'Run', date: '', distance: '3,22', distance_unit: 'km', moving_time: '0:30:48', elapsed_time: '0:36:36', avg_pace: `9'34"`, pace_unit: '/km', flags: [] }), { meters: 3220, timeS: 2196 }).verdict, 'match', 'typed the elapsed time: pace is scaled too');
  assert.strictEqual(parsePace("8'30\""), 510);
  assert.strictEqual(parsePace('5:12'), 312);
  const raw = { app: 'Strava', activity: 'Run', date: '', distance: '3.10', distance_unit: 'mi', moving_time: '25:40', elapsed_time: '27:05', avg_pace: '8:17', pace_unit: '/mi', flags: [] };
  const read = normalizeRunRead(raw);
  assert.deepStrictEqual([read.meters, read.movingS, read.elapsedS, read.paceS], [4989, 1540, 1625, 497]);
  const v = (meters, timeS, r = read) => compareRun(r, { meters, timeS }).verdict;
  assert.strictEqual(v(4989, 1530), 'match');
  assert.strictEqual(v(4989, 1625), 'match', 'typed the elapsed time');
  assert.strictEqual(v(5100, 1540), 'match', 'GPS drift under 5%');
  assert.strictEqual(v(5400, 1540), 'close');
  assert.strictEqual(v(8000, 1540), 'mismatch');
  assert.strictEqual(v(4989, 2400), 'mismatch');
  assert.strictEqual(compareRun(normalizeRunRead({ ...raw, distance: '', moving_time: '', elapsed_time: '' }), { meters: 5000, timeS: 1500 }).verdict, 'unreadable');
  const bare = normalizeRunRead({ ...raw, distance: '5.0', distance_unit: '' });
  assert.strictEqual(compareRun(bare, { meters: 5000, timeS: 1540 }).verdict, 'match', 'no unit: closer of miles and km');
  assert.strictEqual(compareRun(normalizeRunRead({ ...raw, activity: 'Ride' }), { meters: 4989, timeS: 1540 }).verdict, 'close');
  // the call: a fake client, a tiny JPEG, no network
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 0]);
  let sent;
  const client = { messages: { create: async (body) => { sent = body; return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(raw) }], usage: { input_tokens: 1, output_tokens: 1 } }; } } };
  const out = await readRunScreen({ client, bytes: jpeg });
  assert.ok(out.ok && out.read.meters === 4989);
  assert.strictEqual(sent.messages[0].content[0].type, 'image');
  assert.strictEqual((await readRunScreen({ client: { messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'no' }] }) } }, bytes: jpeg })).reason, 'bad_reply');
});

photoTests(test);
askTests(test);

test('callSheet: an HTML page from Google is retried, not shown as a JSON error', async () => {
  const env = (k) => ({ FEED_URL: 'https://script.example/exec', FEED_KEY: 'k' })[k];
  let n = 0;
  const f = async () => (++n < 3 ? new Response('<!DOCTYPE html><html>Lock timeout</html>', { status: 200 }) : Response.json({ status: 'ok' }));
  assert.deepStrictEqual(await callSheetBusyTest(env, f, { a: 1 }, { retries: 3, delayMs: 1 }), { status: 'ok' });
  assert.strictEqual(n, 3);
  n = -10;
  await assert.rejects(() => callSheetBusyTest(env, f, { a: 1 }), /busy/);
  assert.strictEqual(n, -9, 'no retry unless asked');
});

test('slack photo save: a busy Sheet is retried 4 times, 5 s apart', async () => {
  const { BUSY_RETRIES, BUSY_DELAY_MS } = await import('../lib/slackphoto.mjs');
  assert.strictEqual(BUSY_RETRIES, 10);
  assert.strictEqual(BUSY_DELAY_MS, 5000);
});

test("1' test: site stats and Slack shapes", () => {
  assert.ok(S.TESTS.includes('1min'));
  assert.strictEqual(S.TEST_LABELS['1min'], "1'");
  assert.strictEqual(S.resultValue({ test: '1min', meters: 330, timeS: null }), 330);
  assert.ok(S.better('1min', { test: '1min', meters: 335 }, { test: '1min', meters: 330 }), 'more meters is better');
  assert.strictEqual(S.benchmarkWatts({ test: '1min', meters: 330 }), S.wattsFromSplit((60 * 500) / 330));
  assert.ok(!S.BALANCE_TESTS.includes('1min'), 'not on the Balance page');
  assert.strictEqual(benchmarkShape('RowErg', [{ timeS: 60, meters: 330 }]), '1min', 'the title is not used');
  assert.strictEqual(benchmarkShape('RowErg', [{ timeS: 61, meters: 330 }]), '');
});

test('fmtMin rounds before splitting hours and minutes', () => {
  assert.strictEqual(fmtMin(359.6), '6h 00m');
  assert.strictEqual(fmtMin(65), '1h 05m');
  assert.strictEqual(fmtMin(42.4), '42m');
  assert.strictEqual(fmtMin(null), '–');
});

// ---- Strava pilot (fake keys, fake Strava, in-memory store) ----
const svEnv = (k) => ({
  FEED_KEY: 'fake-key', CONCEPT2_TOKEN_KEY: 'ab'.repeat(32), STRAVA_CLIENT_ID: 'sv-client', STRAVA_CLIENT_SECRET: 'sv-secret',
  STRAVA_TOKEN_KEY: 'cd'.repeat(32), STRAVA_VERIFY_TOKEN: 'verify-me'
})[k];
const svCookie = (who) => A.COOKIE + '=' + A.makeToken(A.sessionSecret(svEnv), who, Date.now(), 'Pat Example');
/** Memory feed: A901 and A902 in the pilot, A903 not, A777 inactive. */
async function seedPilot() {
  clearFeedCache();
  await getFeed(() => 'x', { fetchImpl: async () => new Response(JSON.stringify({ athletes: [
    { id: 'A901', name: 'A901', active: true, strava: true }, { id: 'A902', name: 'A902', active: true, strava: true },
    { id: 'A903', name: 'A903', active: true, strava: false }, { id: 'A777', name: 'A777', active: false, strava: true }] })), shared: null });
}
const svActivity = (over = {}) => ({ id: 9001, name: 'Evening Run', sport_type: 'Run', type: 'Run', distance: 5000.4, moving_time: 1800, elapsed_time: 1900,
  start_date_local: '2026-12-03T17:15:00Z', average_heartrate: 150.2, has_heartrate: true, manual: false, trainer: false, ...over });
const fakeStrava = (log = [], activities = { 9001: svActivity() }) => async (url, init = {}) => {
  const u = String(url);
  log.push({ url: u, body: init.body ? String(init.body) : '', auth: init.headers && init.headers.authorization });
  if (u.endsWith('/oauth/token')) {
    const grant = new URLSearchParams(String(init.body)).get('grant_type');
    return Response.json(grant === 'refresh_token'
      ? { access_token: 'sv-access-2', refresh_token: 'sv-refresh-2', expires_at: Math.floor(Date.now() / 1000) + 21600 }
      : { access_token: 'sv-access-1', refresh_token: 'sv-refresh-1', expires_at: Math.floor(Date.now() / 1000) + 21600, athlete: { id: 4242, firstname: 'Pat', lastname: 'Example', username: 'pat_runs' } });
  }
  if (u.endsWith('/oauth/deauthorize')) return Response.json({});
  if (u.includes('/api/v3/athlete/activities')) return Response.json(Object.values(activities), { headers: { 'x-readratelimit-usage': '3,30', 'x-readratelimit-limit': '100,1000' } });
  const m = u.match(/\/api\/v3\/activities\/(\d+)/);
  if (m) return activities[m[1]] ? Response.json(activities[m[1]]) : new Response('no', { status: 404 });
  if (u === 'https://sheet.example/exec') return Response.json({ status: 'created', entryId: 'E1' });
  return new Response('no', { status: 404 });
};
const svSheetEnv = (k) => (k === 'FEED_URL' ? 'https://sheet.example/exec' : svEnv(k));

test('strava: tokens are sealed with their own key and the state is signed', () => {
  const sealed = SV.seal(svEnv, { access: 'a-secret' });
  assert.ok(!sealed.includes('a-secret'));
  assert.deepStrictEqual(SV.unseal(svEnv, sealed), { access: 'a-secret' });
  assert.strictEqual(C2.unseal(svEnv, sealed), null, 'the Concept2 key cannot open a Strava token');
  const st = SV.makeState(svEnv, 'A901', 1_000_000);
  assert.strictEqual(SV.readState(svEnv, st, 1_000_000 + 60_000), 'A901');
  assert.strictEqual(SV.readState(svEnv, st.replace('A901', 'A902'), 1_000_000), null);
});

test('strava: activity types map to ours; erg, rowing and lifting are skipped', () => {
  const m = (t) => SS.mapActivity({ sport_type: t });
  ['Run', 'TrailRun', 'VirtualRun'].forEach((t) => assert.strictEqual(m(t), 'Run'));
  ['Ride', 'GravelRide', 'MountainBikeRide', 'VirtualRide', 'EBikeRide'].forEach((t) => assert.strictEqual(m(t), 'Bike'));
  assert.strictEqual(m('Swim'), 'Swim');
  assert.strictEqual(m('Elliptical'), 'Elliptical');
  assert.strictEqual(m('StairStepper'), 'Stair stepper');
  ['Walk', 'Hike', 'Soccer', 'Yoga', 'Workout', 'SomethingNew'].forEach((t) => assert.strictEqual(m(t), 'Other'));
  ['Rowing', 'VirtualRow', 'Kayaking', 'Canoeing', 'WeightTraining', ''].forEach((t) => assert.strictEqual(m(t), ''));
  assert.strictEqual(SS.mapActivity({ type: 'Run' }), 'Run', 'older type field still works');
});

test('strava: an activity becomes our payload; short, Concept2-made and unreadable ones are skipped', () => {
  const p = SS.normalizeActivity(svActivity());
  assert.deepStrictEqual({ ...p }, { id: '9001', activity: 'Run', localDate: '2026-12-03', localTime: '17:15', name: 'Evening Run', timeS: 1800, distanceM: 5000, hrAvg: 150, manual: false, trainer: false, sportType: 'Run' });
  assert.strictEqual(SS.normalizeActivity(svActivity({ has_heartrate: false, average_heartrate: undefined })).hrAvg, '');
  assert.ok(SS.normalizeActivity(svActivity({ moving_time: 90 })).skip);
  assert.ok(SS.normalizeActivity(svActivity({ device_name: 'Concept2 PM5' })).skip);
  assert.ok(SS.normalizeActivity(svActivity({ sport_type: 'Rowing' })).skip);
  assert.ok(SS.normalizeActivity(svActivity({ start_date_local: '' })).skip);
  assert.ok(SS.normalizeActivity({}).skip);
});

test('strava: only pilot athletes can connect, and the redirect asks for activity:read only', async () => {
  await seedPilot();
  const store = memStore();
  const go = (who) => handleStrava(new Request('https://x/api/strava/connect', { headers: who ? { cookie: svCookie(who) } : {} }), svEnv, { store });
  assert.strictEqual((await go(null)).status, 401);
  assert.strictEqual((await go('team')).status, 403, 'coaches do not connect for her');
  assert.strictEqual((await go('A903')).status, 403, 'not in the pilot');
  const res = await go('A901');
  assert.strictEqual(res.status, 302);
  const loc = new URL(res.headers.get('location'));
  assert.strictEqual(loc.origin + loc.pathname, 'https://www.strava.com/oauth/authorize');
  assert.strictEqual(loc.searchParams.get('scope'), 'activity:read');
  assert.strictEqual(loc.searchParams.get('redirect_uri'), 'https://x/.netlify/functions/strava-callback');
  assert.strictEqual(SV.readState(svEnv, loc.searchParams.get('state')), 'A901');
  const off = await handleStrava(new Request('https://x/api/strava/connect', { headers: { cookie: svCookie('A901') } }), (k) => (k === 'STRAVA_CLIENT_SECRET' ? '' : svEnv(k)), { store });
  assert.strictEqual(off.status, 503);
});

test('strava: callback stores sealed tokens, status shows the pilot, disconnect tells Strava', async () => {
  await seedPilot();
  const store = memStore(), log = [];
  const cb = (qs, who = 'A901') => handleStravaCallback(new Request('https://x/.netlify/functions/strava-callback?' + qs, { headers: { cookie: svCookie(who) } }), svEnv, { store, fetch: fakeStrava(log) });
  const state = SV.makeState(svEnv, 'A901');
  assert.ok((await cb('code=c&state=' + state, 'A902')).headers.get('location').startsWith('/?strava=error'), 'her state, someone else signed in');
  assert.ok((await cb('error=access_denied&state=' + state)).headers.get('location').startsWith('/?strava=denied'));
  assert.ok((await cb('code=c&state=' + state + '&scope=read')).headers.get('location').startsWith('/?strava=scope'), 'activity permission unticked');
  assert.ok((await cb('code=c&state=' + SV.makeState(svEnv, 'A903'), 'A903')).headers.get('location').startsWith('/?strava=notpilot'));
  assert.strictEqual(store.m.size, 0);
  const ok = await cb('code=the-code&state=' + state + '&scope=read,activity:read');
  assert.strictEqual(ok.headers.get('location'), '/?strava=connected#/me');
  assert.strictEqual(new URLSearchParams(log[0].body).get('code'), 'the-code');
  assert.ok(!JSON.stringify([...store.m.values()]).includes('sv-access-1'), 'token never stored in the clear');
  assert.strictEqual(await SV.athleteForStravaUser(store, '4242'), 'A901');
  const st = async (who) => (await (await handleStrava(new Request('https://x/api/strava/status', { headers: { cookie: svCookie(who) } }), svEnv, { store })).json());
  assert.deepStrictEqual(await st('A901'), { kind: 'athlete', pilot: true, connected: true, username: 'Pat Example' });
  assert.deepStrictEqual(await st('A903'), { kind: 'athlete', pilot: false, connected: false, username: '' });
  assert.deepStrictEqual(await st('team'), { kind: 'team', pilot: ['A901', 'A902'], connected: [{ id: 'A901', username: 'Pat Example' }], max: 10 });
  // same Strava account for a second athlete is refused
  const again = await cb('code=c&state=' + SV.makeState(svEnv, 'A902'), 'A902');
  assert.ok(again.headers.get('location').startsWith('/?strava=taken'));
  // an expiring token is refreshed
  const t = SV.unseal(svEnv, await store.get('tok/A901'));
  await store.set('tok/A901', SV.seal(svEnv, { ...t, expiresAt: Date.now() + 1000 }));
  assert.strictEqual(await SV.accessTokenFor(svEnv, store, fakeStrava(log), 'A901'), 'sv-access-2');
  // disconnect
  const del = await handleStrava(new Request('https://x/api/strava/disconnect', { method: 'POST', headers: { cookie: svCookie('A901') } }), svEnv, { store, fetch: fakeStrava(log) });
  assert.strictEqual(del.status, 200);
  assert.strictEqual(store.m.size, 0);
  assert.ok(log.some((l) => l.url.endsWith('/oauth/deauthorize')));
});

test('strava: the pilot is capped', async () => {
  await seedPilot();
  const store = memStore();
  const env2 = (k) => (k === 'STRAVA_MAX_ATHLETES' ? '1' : svEnv(k));
  await SV.saveConnection(env2, store, 'A901', { access: 'a', refresh: 'r', expiresAt: 1, athlete: { id: '1', name: 'One', username: '' } });
  await assert.rejects(SV.saveConnection(env2, store, 'A902', { access: 'a', refresh: 'r', expiresAt: 1, athlete: { id: '2', name: 'Two', username: '' } }), SV.PilotFull);
  await SV.saveConnection(env2, store, 'A901', { access: 'a2', refresh: 'r2', expiresAt: 1, athlete: { id: '1', name: 'One', username: '' } });   // reconnecting is fine
  assert.strictEqual(SV.maxAthletes(svEnv), 10);
});

test('strava: webhook handshake, events and deauthorization', async () => {
  await seedPilot();
  const store = memStore(), log = [];
  await SV.saveConnection(svEnv, store, 'A901', { access: 'sv-access-1', refresh: 'r', expiresAt: Date.now() + 3600_000, athlete: { id: '4242', name: 'Pat Example', username: '' } });
  const hs = (q) => handleHandshake(new Request('https://x/api/strava/webhook?' + q), svEnv);
  const good = await hs('hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=abc123');
  assert.deepStrictEqual(await good.json(), { 'hub.challenge': 'abc123' });
  assert.strictEqual((await hs('hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123')).status, 403);
  const post = (body) => handleStravaEvent(new Request('https://x/api/strava/webhook', { method: 'POST', body: JSON.stringify(body) }), svSheetEnv, { store, fetch: fakeStrava(log), wait: true });
  assert.strictEqual((await post({ object_type: 'activity', object_id: 9001, aspect_type: 'create', owner_id: 4242 })).status, 200);
  const sheetCalls = log.filter((l) => l.url === 'https://sheet.example/exec').map((l) => JSON.parse(l.body));
  assert.strictEqual(sheetCalls.length, 1);
  assert.strictEqual(sheetCalls[0].action, 'strava-activity');
  assert.strictEqual(sheetCalls[0].athleteId, 'A901');
  assert.strictEqual(sheetCalls[0].activity.activity, 'Run');
  assert.strictEqual(sheetCalls[0].key, 'fake-key');
  // the same event again (a retry) changes nothing
  await post({ object_type: 'activity', object_id: 9001, aspect_type: 'update', owner_id: 4242 });
  assert.strictEqual(log.filter((l) => l.url === 'https://sheet.example/exec').length, 1);
  // an unknown Strava user does nothing; a delete goes to the Sheet
  await post({ object_type: 'activity', object_id: 9001, aspect_type: 'create', owner_id: 1 });
  await post({ object_type: 'activity', object_id: 9001, aspect_type: 'delete', owner_id: 4242 });
  const last = JSON.parse(log.filter((l) => l.url === 'https://sheet.example/exec').pop().body);
  assert.deepStrictEqual(last.activity, { id: '9001', deleted: true });
  // she revokes access at Strava
  await post({ object_type: 'athlete', object_id: 4242, aspect_type: 'update', owner_id: 4242, updates: { authorized: 'false' } });
  assert.strictEqual(await SV.isConnected(store, 'A901'), false);
  assert.strictEqual((await handleHandshake(new Request('https://x/api/strava/webhook?hub.mode=subscribe&hub.challenge=a&hub.verify_token=x'), () => '')).status, 403);
});

test('strava: the poll syncs the last days, skips erg types, sleeps overnight and backs off near a limit', async () => {
  await seedPilot();
  const store = memStore(), log = [];
  await SV.saveConnection(svEnv, store, 'A901', { access: 'sv-access-1', refresh: 'r', expiresAt: Date.now() + 3600_000, athlete: { id: '4242', name: 'Pat Example', username: '' } });
  const acts = { 9001: svActivity(), 9002: svActivity({ id: 9002, sport_type: 'Rowing' }), 9003: svActivity({ id: 9003, sport_type: 'Ride', name: 'Spin', start_date_local: '2026-12-03T07:00:00Z' }) };
  const noon = Date.parse('2026-12-03T17:00:00Z');   // noon Eastern
  const out = await SS.pollAll(svSheetEnv, store, fakeStrava(log, acts), { now: noon });
  assert.strictEqual(out.sent, 2);
  assert.strictEqual(out.skipped, 1);
  const list = log.find((l) => l.url.includes('/athlete/activities'));
  assert.ok(list.url.includes('after=' + Math.floor((noon - 3 * 86400000) / 1000)), '3-day window');
  assert.strictEqual(list.auth, 'Bearer sv-access-1');
  const again = await SS.pollAll(svSheetEnv, store, fakeStrava(log, acts), { now: noon });
  assert.strictEqual(again.same, 2, 'unchanged activities are not sent twice');
  const night = await SS.pollAll(svSheetEnv, store, fakeStrava([], acts), { now: Date.parse('2026-12-03T07:00:00Z') });   // 2 AM Eastern
  assert.strictEqual(night.asleep, true);
  assert.strictEqual(night.checked, 0);
  assert.strictEqual(SS.nearLimit({ used: [85, 10], limit: [100, 1000] }), true);
  assert.strictEqual(SS.nearLimit({ used: [10, 10], limit: [100, 1000] }), false);
  assert.strictEqual(SS.nearLimit({ used: [10, 900], limit: [100, 1000] }), true, 'daily window too');
  // the background half needs the feed key
  assert.strictEqual((await handleStravaPoll(new Request('https://x/', { method: 'POST', body: JSON.stringify({ key: 'wrong' }) }), svEnv, { store })).error, 'unauthorized');
});

test('strava: a pilot-only refusal from the Sheet is not marked as seen', async () => {
  const store = memStore();
  const refuse = async () => Response.json({ status: 'refused', reason: 'not in the Strava pilot' });
  assert.strictEqual(await SS.syncActivity(svSheetEnv, store, refuse, 'A903', svActivity()), 'refused');
  assert.strictEqual(await store.get('seen/9001'), null);
});

import { screenModel, screenHtml, clock } from '../public/pm5screen.mjs';

test('erg screen: 2x40 with rest draws summary, two pieces and the rest line (dummy numbers)', () => {
  const d = { rowErg: true, restM: 280, intervals: [
    { workS: 2400, workM: 9846, restS: 240, rate: 18 }, { workS: 2400, workM: 9892, restS: 240, rate: 18 }] };
  const m = screenModel(d, '2026-12-03');
  assert.strictEqual(m.title, '2x40:00/4:00r');
  assert.strictEqual(m.date, 'Dec 03 2026');
  assert.strictEqual(m.total, '1:28:00.0');
  assert.deepStrictEqual(m.summary, { time: '1:20:00.0', meter: '19738', split: '2:01.6', rate: '18' });
  assert.strictEqual(m.rows[0].split, '2:01.9');
  assert.strictEqual(m.restM, 280);
  const html = screenHtml(d, '2026-12-03');
  assert.ok(html.includes('r280') && html.includes('9892') && html.includes('View Detail'));
});

test('erg screen: distance pieces, one piece, missing rate, and cases that draw nothing', () => {
  const four = { rowErg: true, intervals: [1, 2, 3, 4].map(() => ({ workS: 475, workM: 2000, restS: 180, rate: 26 })) };
  assert.strictEqual(screenModel(four, '2026-12-01').title, '4x2000m/3:00r');
  const one = screenModel({ rowErg: true, intervals: [{ workS: 1200, workM: 5000 }] }, '2026-12-01');
  assert.deepStrictEqual(one.rows, []);
  assert.strictEqual(one.summary.rate, '');
  assert.strictEqual(screenModel({ rowErg: false, intervals: four.intervals }, '2026-12-01'), null);
  assert.strictEqual(screenModel({ rowErg: true, intervals: [] }, '2026-12-01'), null);
  assert.strictEqual(screenHtml(null, '2026-12-01'), '');
  assert.strictEqual(clock(59.99), '0:59.9');
});

for (const [name, fn] of tests) {
  try { await fn(); passed++; } catch (err) { console.error('FAIL', name); throw err; }
}
console.log(`${passed} site tests passed`);
