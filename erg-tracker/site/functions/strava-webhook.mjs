// Strava's webhook (one subscription for the whole app). GET is the handshake when the subscription is made: echo
// hub.challenge within 2 seconds. POST is an event: answer 200 at once and do the work after (Strava retries up to
// 3 times and expects a reply within 2 seconds). Events only say "look"; the activity is fetched with her token.
import * as S from '../lib/strava.mjs';
import { handleWebhook } from '../lib/strava-sync.mjs';

const env = (k) => Netlify.env.get(k);

export function handleHandshake(req, envFn) {
  const q = new URL(req.url).searchParams;
  const token = envFn('STRAVA_VERIFY_TOKEN');
  if (!token || q.get('hub.mode') !== 'subscribe' || q.get('hub.verify_token') !== token || !q.get('hub.challenge')) return new Response('forbidden', { status: 403 });
  return Response.json({ 'hub.challenge': q.get('hub.challenge') });
}

export async function handleEvent(req, envFn, deps = {}) {
  if (!S.configured(envFn)) return new Response('not set up', { status: 503 });
  const store = deps.store === undefined ? await S.defaultStore() : deps.store;
  if (!store) return new Response('no storage', { status: 503 });
  let body = {};
  try { body = await req.json(); } catch { body = {}; }
  // Only events for this app's subscription are acted on, when the subscription id is known.
  const sub = envFn('STRAVA_SUBSCRIPTION_ID');
  if (sub && String(body.subscription_id) !== String(sub)) return new Response('ok', { status: 200 });
  const work = (async () => {
    try { console.log('strava webhook:', JSON.stringify(await handleWebhook(envFn, store, deps.fetch || fetch, body))); } catch (err) { console.error('strava webhook failed:', err.message); }
  })();
  if (deps.wait) await work;
  else if (typeof deps.waitUntil === 'function') deps.waitUntil(work);
  return new Response('ok', { status: 200 });
}

export default (req, context) => (req.method === 'GET' ? handleHandshake(req, env) : handleEvent(req, env, { waitUntil: context && context.waitUntil ? context.waitUntil.bind(context) : undefined, wait: !(context && context.waitUntil) }));

export const config = { path: '/api/strava/webhook', method: ['GET', 'POST'] };
