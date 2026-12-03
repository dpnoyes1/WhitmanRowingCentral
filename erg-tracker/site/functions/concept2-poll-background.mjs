// The Logbook poll's long half (Dec 2): started by concept2-poll every 15 minutes, answers 202 at once and checks every
// connected athlete in one run (a background function may run 15 minutes). Needs FEED_KEY in the body, so nobody
// outside can start it.
import { createHash, timingSafeEqual } from 'node:crypto';
import * as C2 from '../lib/concept2.mjs';
import { pollAll } from '../lib/logbook-sync.mjs';

const digest = (s) => createHash('sha256').update(String(s || '')).digest();

export async function handlePollBackground(req, envFn, deps = {}) {
  let body = {};
  try { body = await req.json(); } catch { body = {}; }
  const key = envFn('FEED_KEY');
  if (!key || !timingSafeEqual(digest(key), digest(body && body.key))) return { ok: false, error: 'unauthorized' };
  if (!C2.configured(envFn)) return { ok: false, error: 'not set up' };
  const store = deps.store === undefined ? await C2.defaultStore() : deps.store;
  if (!store) return { ok: false, error: 'no storage' };
  const out = await pollAll(envFn, store, deps.fetch || fetch, { batch: 500 });
  return { ok: true, ...out };
}

export default async (req) => {
  try {
    const out = await handlePollBackground(req, (k) => Netlify.env.get(k));
    if (out.ok) console.log('logbook poll:', JSON.stringify(out));
    else console.error('logbook poll background:', out.error);
  } catch (err) {
    console.error('logbook poll failed:', err.message);
  }
};
