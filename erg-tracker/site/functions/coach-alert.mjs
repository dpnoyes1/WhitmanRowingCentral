// POST /api/coach-alert { key, ts?, text, blocks? }: the Sheet's plan check posts its #ergbot-coaches alerts through
// here (apps-script/PlanFlags.gs planSlackSend_), so one alert per athlete and day can be rewritten in place
// (David, 2026-12-02). The Slack bot token stays in Netlify. Needs FEED_KEY (the Sheet's feed key),
// SLACK_BOT_TOKEN and SLACK_COACH_CHANNEL. The channel is always the coaches' channel; the caller cannot pick one.
import { createHash, timingSafeEqual } from 'node:crypto';

const env = (k) => Netlify.env.get(k);
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const digest = (s) => createHash('sha256').update(String(s || '')).digest();

export async function handleCoachAlert(req, envFn, fetchImpl = fetch) {
  let body = {};
  try { body = JSON.parse(await req.text()); } catch { body = {}; }
  const key = envFn('FEED_KEY');
  if (!key || !timingSafeEqual(digest(key), digest(body.key))) return json({ ok: false, error: 'unauthorized' }, 401);
  const token = envFn('SLACK_BOT_TOKEN'), channel = envFn('SLACK_COACH_CHANNEL');
  if (!token || !channel) return json({ ok: false, error: 'SLACK_BOT_TOKEN and SLACK_COACH_CHANNEL must be set' }, 503);
  const text = String(body.text || '').slice(0, 3900);
  if (!text) return json({ ok: false, error: 'no text' }, 400);
  const ts = /^\d+\.\d+$/.test(String(body.ts || '')) ? String(body.ts) : '';
  const msg = { channel, text, ...(Array.isArray(body.blocks) ? { blocks: body.blocks } : {}) };
  const res = await fetchImpl(`https://slack.com/api/${ts ? 'chat.update' : 'chat.postMessage'}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(ts ? { ...msg, ts } : msg)
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) return json({ ok: false, error: data.error || 'slack ' + res.status }, 502);
  return json({ ok: true, ts: data.ts, channel: data.channel });
}

export default (req) => handleCoachAlert(req, env);

export const config = { path: '/api/coach-alert', method: 'POST' };
