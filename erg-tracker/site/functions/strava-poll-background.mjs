// The Strava poll's long half, started by strava-poll. Needs FEED_KEY in the body, so nobody outside can start it.
import { createHash, timingSafeEqual } from 'node:crypto';
import * as S from '../lib/strava.mjs';
import { pollAll } from '../lib/strava-sync.mjs';

const digest = (s) => createHash('sha256').update(String(s || '')).digest();

export async function handlePollBackground(req, envFn, deps = {}) {
  let body = {};
  try { body = await req.json(); } catch { body = {}; }
  const key = envFn('FEED_KEY');
  if (!key || !timingSafeEqual(digest(key), digest(body && body.key))) return { ok: false, error: 'unauthorized' };
  if (!S.configured(envFn)) return { ok: false, error: 'not set up' };
  const store = deps.store === undefined ? await S.defaultStore() : deps.store;
  if (!store) return { ok: false, error: 'no storage' };
  return { ok: true, ...(await pollAll(envFn, store, deps.fetch || fetch, { now: deps.now || Date.now() })) };
}

export default async (req) => {
  try {
    const out = await handlePollBackground(req, (k) => Netlify.env.get(k));
    if (out.ok) console.log('strava poll:', JSON.stringify(out));
    else console.error('strava poll background:', out.error);
  } catch (err) {
    console.error('strava poll failed:', err.message);
  }
};
