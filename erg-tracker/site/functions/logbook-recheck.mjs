// Coaches open /api/logbook-recheck?day=2026-12-04 while signed in: a read-only list of single 1:00 Logbook pieces
// for that day (see lib/logbook-recheck.mjs). Nothing is saved.
import { liveSession } from '../lib/auth.mjs';
import * as C2 from '../lib/concept2.mjs';
import { recheckOneMinute } from '../lib/logbook-recheck.mjs';

const env = (k) => Netlify.env.get(k);
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

export async function handleRecheck(req, envFn, deps = {}) {
  if (req.method !== 'GET') return json({ error: 'Not found' }, 404);
  const who = await liveSession(envFn, req, deps);
  if (!who) return json({ error: 'signin' }, 401);
  if (who.kind !== 'team') return json({ error: 'Coaches only.' }, 403);
  const day = new URL(req.url).searchParams.get('day') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return json({ error: 'Add ?day=yyyy-mm-dd' }, 400);
  try {
    const store = deps.store || await C2.defaultStore();
    if (!store) return json({ error: 'Logbook is not set up.' }, 503);
    return json(await recheckOneMinute(envFn, store, deps.fetchImpl || fetch, day));
  } catch (err) {
    console.error('logbook recheck error:', err.message);
    return json({ error: 'Logbook did not answer. Try again in a minute.' }, 502);
  }
}

export default (req) => handleRecheck(req, env);
export const config = { path: '/api/logbook-recheck', method: 'GET' };
