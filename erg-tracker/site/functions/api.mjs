import { liveSession } from '../lib/auth.mjs';
import { getFeed } from '../lib/feed.mjs';
import { todayIn } from '../lib/stats.mjs';
import { callSheet } from '../lib/slack.mjs';
import { teamView, teamSplitsView, notLoggedView, athleteView, leaderboardsView, starsView, oyoView, totalMinutesView, weekView, insightsView, lineupsView, completionView, markDays, workoutView, balanceView, logbookMissingView, LOGBOOK_MISSING_FROM } from '../lib/views.mjs';
import * as C2 from '../lib/concept2.mjs';
import { displayNames, shortenNames } from '../lib/names.mjs';

const env = (k) => Netlify.env.get(k);
const baseJson = (body, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

export async function handle(req, envFn, deps = {}) {
  // First names on every page, last initial only for a shared first name (David, 2026-11-16).
  let names = null;
  const json = (body, status = 200) => baseJson(names ? shortenNames(body, names) : body, status);
  const who = await liveSession(envFn, req, deps);
  if (!who) return json({ error: 'signin' }, 401);
  const path = new URL(req.url).pathname.replace(/\/+$/, '');
  let feed;
  try {
    feed = await getFeed(envFn, deps);
  } catch (err) {
    console.error('feed error:', err.message);
    return json({ error: 'The team data could not be loaded. Try again in a minute.' }, 502);
  }
  const data = feed.data;
  names = displayNames(data.athletes);
  const today = deps.today || todayIn(data.settings.timezone || 'America/New_York');
  const meta = { generatedAt: data.generatedAt, stale: feed.stale };
  // A cookie lasts a year; an athlete dropped from the Roster or set inactive is signed out of every route, not just the page.
  if (who.kind === 'athlete' && !data.athletes.some((x) => x.id === who.id && x.active)) return json({ error: 'signin' }, 401);

  if (path === '/api/session') {
    const a = who.kind === 'athlete' && data.athletes.find((x) => x.id === who.id);
    return json({ kind: who.kind, athlete: a ? { id: a.id, name: a.name, squad: a.squad, role: a.role } : null, coachName: who.kind === 'team' ? who.name || null : null, meta });
  }
  // Coach split averages on the Team page: coaches only (David, 2026-10-25).
  // Stars: coaches see everyone's, an athlete only her own (David, 2026-12-10); enforced here, on the server.
  const myId = who.kind === 'athlete' ? who.id : null;
  const hideStars = (rows) => who.kind === 'team' ? rows : rows.map((r) => (r.id === myId ? r : { ...r, stars: null }));
  const boardHide = hideStars;
  if (path === '/api/team') {
    const tv = teamView(data, today);
    return json({ ...tv, athletes: hideStars(tv.athletes), ...(who.kind === 'team' ? { splits: teamSplitsView(data, today), notLogged: notLoggedView(data, today) } : {}), meta });
  }
  if (path === '/api/leaderboards') {
    const lv = leaderboardsView(data, today, { gms: who.kind === 'team' });
    return json({ ...lv, tests: lv.tests.map((t) => ({ ...t, season: boardHide(t.season), allTime: boardHide(t.allTime),
      freshman: { season: boardHide(t.freshman.season), allTime: boardHide(t.freshman.allTime) }, varsity: { season: boardHide(t.varsity.season), allTime: boardHide(t.varsity.allTime) } })), meta });
  }
  // Star rankings are coaches only (David, 2026-10-23); stars next to names are hidden from athletes except their own (2026-12-10).
  if (path === '/api/stars') return who.kind === 'team' ? json({ ...starsView(data, today), meta }) : json({ error: 'Coaches only.' }, 403);
  // Load flags, consistency table and trends for every rower: coaches only (David, 2026-10-23).
  if (path === '/api/insights') {
    if (who.kind !== 'team') return json({ error: 'Coaches only.' }, 403);
    // Missing Logbook account (David, 2026-11-12): from Dec 1; the connection list is read only once the card is live.
    let connected = null;
    if (today >= LOGBOOK_MISSING_FROM) {
      try {
        const store = deps.store === undefined ? await C2.defaultStore() : deps.store;
        if (store) connected = (await C2.connectedList(store)).map((c) => c.id);
      } catch (err) { console.error('logbook list error:', err.message); }
    }
    return json({ ...insightsView(data, today), logbook: logbookMissingView(data, connected, today), meta });
  }
  // Lineups: each rower's best 2k, 20' and GMS %, coaches only (David, 2026-11-11).
  if (path === '/api/lineups') return who.kind === 'team' ? json({ ...lineupsView(data, today), meta }) : json({ error: 'Coaches only.' }, 403);
  // Attendance: everyone on the team sees it (David, 2026-11-12); the OYO columns stay coaches only.
  if (path === '/api/completion') {
    const view = completionView(data, today);
    if (who.kind === 'team') return json({ ...view, markDays: markDays(data, today), meta });
    return json({ ...view, rows: view.rows.map(({ oyo, ...r }) => r), meta });
  }
  // 100m / 2k / 20' watts balance beside Paul's Law: coaches only, nothing for athletes (David, 2026-10-27).
  if (path === '/api/balance') return who.kind === 'team' ? json({ ...balanceView(data, today), meta }) : json({ error: 'Coaches only.' }, 403);
  if (path === '/api/oyo') return json({ ...oyoView(data, today), meta });
  if (path === '/api/minutes') return json({ ...totalMinutesView(data, today), meta });
  // Results vs goal: an athlete sees only her own; coaches see everyone's and can look back a week.
  const coach = who.kind === 'team';
  const offset = coach && new URL(req.url).searchParams.get('week') === 'prev' ? -1 : 0;
  if (path === '/api/week') {
    // A coxswain walks the boathouse and checks everyone's targets, with no results (David, 2026-11-19).
    const cox = !coach && data.athletes.some((x) => x.id === who.id && x.role === 'Coxswain');
    const view = coach ? weekView(data, today, null, { offset, results: 'all' }) : cox ? weekView(data, today, null, { results: 'targets' }) : weekView(data, today, who.id, { results: 'own' });
    return json({ ...view, meta });
  }
  const w = path.match(/^\/api\/week\/([A-Za-z0-9-]+)$/);
  if (w) {
    // An athlete's week, with her own targets, is for her and for coaches (David's rule: only your own targets).
    if (!coach && !(who.kind === 'athlete' && who.id === w[1])) return json({ error: 'That week is only for the athlete and coaches.' }, 403);
    const view = weekView(data, today, w[1], { offset, results: 'own' });
    return view ? json({ ...view, meta }) : json({ error: 'No athlete with that ID.' }, 404);
  }
  const m = path.match(/^\/api\/athlete\/([A-Za-z0-9-]+)$/);
  if (m) {
    const view = athleteView(data, m[1], today);
    if (!view) return json({ error: 'No athlete with that ID.' }, 404);
    // GMS % to the athlete herself and to coaches (they see everything); teammates see nothing (stars are hidden too, 2026-12-10).
    const own = who.kind === 'athlete' && who.id === m[1];
    const { todayPlan, insights, workouts, pacing, gmsSummary, starKey, ...rest } = view;
    // Her own page title shows the full name (David, 2026-11-16); everything else on it stays short.
    const full = (data.athletes.find((x) => x.id === m[1]) || {}).name || null;
    const body = shortenNames({ ...rest, gms: own || coach ? view.gms : [], todayPlan: own || coach ? todayPlan : [],
      insights: coach ? insights : own ? ownInsights(insights) : null, workouts: own || coach ? workouts : [], pacing: own || coach ? pacing : [], gmsSummary: own || coach ? gmsSummary : null, starKey: own || coach ? starKey : null, own, coach, meta }, names);
    return baseJson({ ...body, fullName: full });
  }
  // One logged workout: her own (or any, for coaches). Splits and targets come with it (David, 2026-10-25).
  const wk = path.match(/^\/api\/workout\/([A-Za-z0-9_-]+)$/);
  if (wk) {
    const entry = data.entries.find((x) => x.id === wk[1]);
    if (!entry || !(coach || (who.kind === 'athlete' && who.id === entry.athleteId))) return json({ error: 'No workout with that ID.' }, 404);
    return json({ ...workoutView(data, wk[1], today), meta });
  }
  // The kept copy of the photo for one workout: only the athlete who logged it and coaches (David, 2026-11-16; was team-visible
  // since 2026-10-28), the same rule as the workout page. The Drive folder is private; the Sheet's script hands the file to
  // this function, which passes it on. It is only asked for when a workout is opened.
  const ph = path.match(/^\/api\/photo\/([A-Za-z0-9_-]+)$/);
  if (ph) {
    const entry = data.entries.find((x) => x.id === ph[1]);
    if (!entry || !entry.hasPhoto || !(who.kind === 'team' || (who.kind === 'athlete' && who.id === entry.athleteId))) return json({ error: 'No photo for that workout.' }, 404);
    let out;
    try { out = await callSheet(envFn, deps.fetchImpl || fetch, { action: 'photo-get', entryId: entry.id }); } catch (err) {
      console.error('photo error:', err.message);
      return json({ error: 'The photo could not be loaded.' }, 502);
    }
    if (out.status !== 'ok') return json({ error: 'No photo for that workout.' }, 404);
    return new Response(Buffer.from(out.data, 'base64'), { headers: { 'content-type': out.mime || 'image/jpeg', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
  }
  return json({ error: 'Not found' }, 404);
}

/** Her own insights without the load-jump flag and trailing average, which are for coaches (David, 2026-10-23). */
function ownInsights(i) {
  const { jumpPct, ...rest } = i;
  return { ...rest, load: i.load.map((w) => ({ weekStart: w.weekStart, total: w.total, rpe: w.rpe, sessions: w.sessions })) };
}

export default (req) => handle(req, env);

export const config = { path: ['/api/team', '/api/athlete/:id', '/api/workout/:id', '/api/photo/:id', '/api/leaderboards', '/api/stars', '/api/oyo', '/api/minutes', '/api/insights', '/api/completion', '/api/lineups', '/api/balance', '/api/week', '/api/week/:id', '/api/session'], method: 'GET' };
