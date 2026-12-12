// Slack side of the plan-flag buttons: signature check, the Sheet call, and the
// message updates. Pure and injectable so tests run with fake Slack and a fake Sheet.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { FEED_WRITE_ACTIONS, refreshAfterWrite } from './feed.mjs';

const TOLERANCE_S = 300;

/** Slack's v0 signature: HMAC SHA-256 of "v0:<timestamp>:<raw body>", five-minute window. */
export function signatureValid(secret, headers, raw, nowS = Date.now() / 1000) {
  const ts = headers.get('x-slack-request-timestamp');
  const sig = headers.get('x-slack-signature');
  if (!secret || !ts || !sig || !(Math.abs(nowS - Number(ts)) <= TOLERANCE_S)) return false;
  const want = Buffer.from('v0=' + createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex'));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The Sheet's feed endpoint (an Apps Script web app) with the feed key. Throws on any problem. */
export async function callSheet(env, fetchImpl, body, { retries = 0, delayMs = 4000 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { return await afterSave(env, body, await callSheetOnce(env, fetchImpl, body)); } catch (err) {
      if (attempt >= retries || !err.busy) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

// A save that changes the feed also refreshes the site's copy (feed.mjs refreshAfterWrite).
async function afterSave(env, body, out) {
  if (body && FEED_WRITE_ACTIONS.has(body.action) && !(out && (out.status === 'invalid' || out.error))) await refreshAfterWrite(env);
  return out;
}

async function callSheetOnce(env, fetchImpl, body) {
  const url = env('FEED_URL'), key = env('FEED_KEY');
  if (!url || !key) throw new Error('FEED_URL and FEED_KEY must be set in Netlify');
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...body, key }),
    redirect: 'follow'
  });
  if (!res.ok) throw new Error('sheet HTTP ' + res.status);
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    // Google sent an HTML page (lock timeout, quota, hiccup) instead of JSON.
    throw Object.assign(new Error('The Sheet was busy (got a web page, not an answer)'), { busy: true });
  }
  if (data.status === 'busy') throw Object.assign(new Error('The Sheet was busy'), { busy: true });
  if (data.error) throw new Error('sheet said: ' + data.error);
  return data;
}

// plan_confirm / plan_full since 2026-11-17 (entries are marked Modified first); the other two are on older messages.
const OPS = { plan_confirm: 'confirm', plan_full: 'full', plan_modified: 'modified', plan_missed: 'missed', plan_reviewed: 'reviewed', plan_makeup: 'makeup' };
const DONE = {
  confirm: (n) => `:white_check_mark: Marked by ${n}`,
  full: (n) => `:white_check_mark: Kept Completed by ${n}`,
  modified: (n) => `:white_check_mark: Set to Modified by ${n}`,
  missed: (n) => `:white_check_mark: Marked Missed by ${n}`,
  reviewed: (n) => `:white_check_mark: Looks right, marked by ${n}`,
  makeup: (n) => `:white_check_mark: Saved as a make-up by ${n}`
};
export const planOp = (actionId) => OPS[actionId] || null;

/** What Slack shows after a press, from the Sheet's answer. `text` is the original message text. */
export function planFlagReply(result, op, name, text) {
  const done = (line) => ({ replace_original: true, text: `${text}\n${line}`, blocks: [
    { type: 'section', text: { type: 'mrkdwn', text } },
    { type: 'context', elements: [{ type: 'mrkdwn', text: line }] }
  ] });
  const note = (line) => ({ response_type: 'ephemeral', replace_original: false, text: line });
  if (result.status === 'ok') {
    if (op === 'confirm' && result.mark === 'Missed') return done(`:white_check_mark: Missed confirmed by ${name}`);
    return done((DONE[op] || DONE.reviewed)(name));
  }
  if (result.status === 'already') return done(`:information_source: Already decided (${result.reviewStatus}).`);
  if (result.status === 'forbidden') return note('Only the coaches listed in the Sheet can use these buttons.');
  if (result.status === 'missing') return note('That entry is no longer on the Entries tab.');
  return note('Could not save that: ' + (result.error || 'unknown problem') + '. Try again, or change it in the Sheet.');
}

/** Updates the message: the press's response_url first, chat.update when that has expired. */
export async function sendReply(env, fetchImpl, payload, reply) {
  const res = await fetchImpl(payload.response_url, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(reply)
  });
  if (res.ok) return 'response_url';
  if (!reply.replace_original || !payload.channel || !payload.message) return 'failed';
  return (await chatUpdate(env, fetchImpl, payload.channel.id, payload.message.ts, reply)) ? 'chat.update' : 'failed';
}

/** Replaces a bot message in place. True when Slack said ok. */
export async function chatUpdate(env, fetchImpl, channel, ts, reply) {
  const token = env('SLACK_BOT_TOKEN');
  if (!token) return false;
  const up = await fetchImpl('https://slack.com/api/chat.update', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ channel, ts, text: reply.text, blocks: reply.blocks })
  });
  const data = await up.json().catch(() => ({}));
  return !!data.ok;
}

/** A direct message from the bot (chat.postMessage to a user ID opens the DM). True when Slack said ok. */
export const dmUser = (env, fetchImpl, userId, text) => dmBlocks(env, fetchImpl, userId, text);

/** The same with Block Kit blocks (text is the notification and fallback). */
export async function dmBlocks(env, fetchImpl, userId, text, blocks) {
  const token = env('SLACK_BOT_TOKEN');
  if (!token) return false;
  const res = await fetchImpl('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ channel: userId, text, ...(blocks ? { blocks } : {}) })
  });
  const data = await res.json().catch(() => ({}));
  return !!data.ok;
}
