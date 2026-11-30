// Concept2 sends the athlete back here (registered redirect URI, so this keeps
// Netlify's default function path). The signed state and her site sign-in must
// name the same athlete, so nobody can attach an account to someone else.
import { liveSession, athleteStillActive } from '../lib/auth.mjs';
import * as C2 from '../lib/concept2.mjs';

const env = (k) => Netlify.env.get(k);
const back = (result) => new Response(null, { status: 302, headers: { location: '/?logbook=' + result + '#/me', 'cache-control': 'no-store' } });

export async function handleCallback(req, envFn, deps = {}) {
  const url = new URL(req.url);
  const who = await liveSession(envFn, req, deps);
  if (!who || who.kind !== 'athlete' || !C2.configured(envFn)) return back('error');
  try { if (!(await athleteStillActive(envFn, who, deps))) return back('error'); } catch { return back('error'); }
  if (url.searchParams.get('error')) return back('denied');   // she tapped Deny
  if (C2.readState(envFn, url.searchParams.get('state')) !== who.id) return back('error');
  const code = url.searchParams.get('code');
  if (!code) return back('error');
  const store = deps.store === undefined ? await C2.defaultStore() : deps.store;
  if (!store) return back('error');
  const fetchImpl = deps.fetch || fetch;
  try {
    const tokens = await C2.exchangeCode(envFn, fetchImpl, code, C2.redirectUri(envFn, req));
    const user = await C2.fetchLogbookUser(fetchImpl, tokens.access);
    const gone = async (id) => !(await athleteStillActive(envFn, { kind: 'athlete', id }, deps));
    await C2.saveConnection(envFn, store, who.id, tokens, user, gone);
    return back('connected');
  } catch (err) {
    if (err instanceof C2.AccountTaken) { console.error('logbook connect refused: account already linked to another active athlete'); return back('taken'); }
    console.error('logbook connect failed:', err.message);
    return back('error');
  }
}

export default (req) => handleCallback(req, env);
