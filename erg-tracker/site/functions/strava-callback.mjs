// Strava sends the athlete back here. The signed state and her site sign-in must name the same athlete, and she must
// be in the pilot (Roster "Strava" column), so nobody can attach an account to someone else or join without a coach.
import { liveSession, athleteStillActive } from '../lib/auth.mjs';
import * as S from '../lib/strava.mjs';
import { pilotIds } from './strava.mjs';

const env = (k) => Netlify.env.get(k);
const back = (result) => new Response(null, { status: 302, headers: { location: '/?strava=' + result + '#/me', 'cache-control': 'no-store' } });

export async function handleStravaCallback(req, envFn, deps = {}) {
  const url = new URL(req.url);
  const who = await liveSession(envFn, req, deps);
  if (!who || who.kind !== 'athlete' || !S.configured(envFn)) return back('error');
  try { if (!(await athleteStillActive(envFn, who, deps))) return back('error'); } catch { return back('error'); }
  if (url.searchParams.get('error')) return back('denied');   // she tapped Cancel
  if (S.readState(envFn, url.searchParams.get('state')) !== who.id) return back('error');
  const code = url.searchParams.get('code');
  if (!code) return back('error');
  // Strava asks for activity:read; a person can untick it on its page. Without it nothing can sync.
  const scope = String(url.searchParams.get('scope') || '');
  if (scope && !scope.split(',').includes('activity:read') && !scope.split(',').includes('activity:read_all')) return back('scope');
  const store = deps.store === undefined ? await S.defaultStore() : deps.store;
  if (!store) return back('error');
  const fetchImpl = deps.fetch || fetch;
  try {
    if (!(await pilotIds(envFn, deps)).includes(who.id)) return back('notpilot');
    const tokens = await S.exchangeCode(envFn, fetchImpl, code);
    const gone = async (id) => !(await athleteStillActive(envFn, { kind: 'athlete', id }, deps));
    await S.saveConnection(envFn, store, who.id, tokens, gone);
    return back('connected');
  } catch (err) {
    if (err instanceof S.AccountTaken) return back('taken');
    if (err instanceof S.PilotFull) return back('full');
    console.error('strava connect failed:', err.message);
    return back('error');
  }
}

export default (req) => handleStravaCallback(req, env);
