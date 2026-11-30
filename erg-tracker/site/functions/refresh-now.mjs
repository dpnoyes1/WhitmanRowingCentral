// "Refresh now" for coaches (David, 2026-11-30): asks the Sheet for the feed right away, so a change typed
// straight into the Sheet shows on the site without waiting for the scheduled check. Coaches only; takes a few
// seconds; at most once every 5 seconds so a double tap doesn't stack Apps Script runs.
import { liveSession } from '../lib/auth.mjs';
import { refreshFeed } from '../lib/feed.mjs';

const env = (k) => Netlify.env.get(k);
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
const MIN_GAP_MS = 5000;

export async function handleRefreshNow(req, envFn, deps = {}) {
  if (req.method !== 'POST') return json({ error: 'Not found' }, 404);
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return json({ error: 'Bad request.' }, 400);
  const who = await liveSession(envFn, req, deps);
  if (!who) return json({ error: 'signin' }, 401);
  if (who.kind !== 'team') return json({ error: 'Coaches only.' }, 403);
  const now = deps.now || Date.now();
  try {
    const shared = deps.shared;
    if (deps.lastMs != null && now - deps.lastMs < MIN_GAP_MS) return json({ ok: true, skipped: true });
    const out = await refreshFeed(envFn, { fetchImpl: deps.fetchImpl || fetch, now, shared });
    return json({ ok: true, generatedAt: out.generatedAt });
  } catch (err) {
    console.error('refresh now error:', err.message);
    return json({ error: 'The Sheet did not answer. Try again in a minute.' }, 502);
  }
}

export default (req) => handleRefreshNow(req, env);
export const config = { path: '/api/refresh-now', method: 'POST' };
