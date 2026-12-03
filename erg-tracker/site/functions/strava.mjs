// /api/strava/connect (athlete in the pilot, redirects to Strava), /status, /disconnect.
// The pilot is the Roster "Strava" column (Yes), carried in the feed as athlete.strava.
import { liveSession, athleteStillActive } from '../lib/auth.mjs';
import { getFeed } from '../lib/feed.mjs';
import * as S from '../lib/strava.mjs';

const env = (k) => Netlify.env.get(k);
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

/** Active athletes in the pilot (ids), from the feed. */
export async function pilotIds(envFn, deps = {}) {
  const { data } = await getFeed(envFn, { fetchImpl: deps.feedFetch, shared: deps.feedShared });
  return data.athletes.filter((x) => x.active && x.strava).map((x) => x.id);
}

export async function handleStrava(req, envFn, deps = {}) {
  const who = await liveSession(envFn, req, deps);
  if (!who) return json({ error: 'signin' }, 401);
  let pilot;
  try { pilot = await pilotIds(envFn, deps); } catch (err) {
    console.error('feed error:', err.message);
    return json({ error: 'The team data could not be loaded. Try again in a minute.' }, 502);
  }
  try { if (!(await athleteStillActive(envFn, who, deps))) return json({ error: 'signin' }, 401); } catch { return json({ error: 'The team data could not be loaded. Try again in a minute.' }, 502); }
  const path = new URL(req.url).pathname.replace(/\/+$/, '');
  if (!S.configured(envFn)) return json({ error: 'Strava sync is not set up yet.' }, 503);
  const store = deps.store === undefined ? await S.defaultStore() : deps.store;
  if (!store) return json({ error: 'Storage is not available.' }, 503);

  if (path === '/api/strava/status') {
    if (who.kind === 'team') return json({ kind: 'team', pilot, connected: await S.connectedList(store), max: S.maxAthletes(envFn) });
    const inPilot = pilot.includes(who.id);
    const info = inPilot ? await S.connectionInfo(store, who.id) : null;
    return json({ kind: 'athlete', pilot: inPilot, connected: !!info, username: info ? info.username || '' : '' });
  }
  if (path === '/api/strava/disconnect' && req.method === 'POST') {
    const target = who.kind === 'team' ? new URL(req.url).searchParams.get('athlete') : who.id;
    if (!target || !/^[A-Za-z0-9-]+$/.test(target)) return json({ error: 'Say which athlete.' }, 400);
    await S.disconnect(envFn, store, target, deps.fetch || fetch);
    return json({ ok: true });
  }
  if (who.kind !== 'athlete') return json({ error: 'Athletes connect their own Strava account.' }, 403);
  if (path === '/api/strava/connect' && req.method === 'GET') {
    if (!pilot.includes(who.id)) return json({ error: 'Strava is not turned on for you yet.' }, 403);
    const url = S.authorizeUrl(envFn, req, S.makeState(envFn, who.id));
    return new Response(null, { status: 302, headers: { location: url, 'cache-control': 'no-store' } });
  }
  return json({ error: 'Not found.' }, 404);
}

export default (req) => handleStrava(req, env);

export const config = { path: ['/api/strava/connect', '/api/strava/status', '/api/strava/disconnect'] };
