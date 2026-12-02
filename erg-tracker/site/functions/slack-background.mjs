// The slow half of Slack. slack.mjs (POST /api/slack) checks and answers Slack,
// then forwards the signed request here. A "-background" function answers 202 at
// once and keeps running, so the Sheet's few seconds don't hit Slack's 3-second
// limit. Handles the coach buttons on plan-flag messages (apps-script/PlanFlags.gs)
// the saved /log modal (apps-script/SlackLog.gs), erg-screen photos sent to the bot
// (lib/slackphoto.mjs), questions (lib/ask.mjs: a DM text with no photo waiting,
// or @ErgBot in the coaches' channel) and the Logbook DM buttons. Needs SLACK_SIGNING_SECRET,
// SLACK_BOT_TOKEN, FEED_URL, FEED_KEY, for photos ANTHROPIC_API_KEY, and for
// questions ERGBOT_ANTHROPIC_API_KEY and SLACK_COACH_CHANNEL (see lib/ask.mjs).
import { signatureValid, callSheet, planOp, planFlagReply, sendReply, dmUser, chatUpdate } from '../lib/slack.mjs';
import { readLogForm, logReply, fyiText } from '../lib/slacklog.mjs';
import { readChange, changeRequest, confirmRequest, confirmReply } from '../lib/slacklogbook.mjs';
import { handlePhotoEvent, handlePhotoButton, nearNames } from '../lib/slackphoto.mjs';
import { handleQuestion } from '../lib/ask.mjs';

async function handleLogSubmission(payload, envFn, fetchImpl) {
  let result;
  const form = readLogForm(payload.view);
  try {
    result = await callSheet(envFn, fetchImpl, {
      action: 'slack-log', slackUserId: payload.user.id, slackName: payload.user.name || payload.user.username || payload.user.id, viewId: payload.view.id, form
    }, { retries: 4, delayMs: 5000 });
  } catch (err) {
    result = { status: 'error', error: err.message };
  }
  const near = result.status === 'unknown_name' && form.athlete ? await nearNames(form.athlete, envFn, fetchImpl) : [];
  const sent = await dmUser(envFn, fetchImpl, payload.user.id, logReply(result, near));
  const fyi = fyiText(result);
  if (fyi) await dmUser(envFn, fetchImpl, result.notifySlackId, fyi);
  console.log('slack: /log', result.status, sent ? 'dm sent' : 'dm failed', fyi ? 'fyi sent' : '');
  return { status: result.status, dm: sent };
}

/** The Change modal was saved: confirm through the Sheet, then update her DM (or tell her in a new one). */
async function handleChangeSubmission(payload, envFn, fetchImpl) {
  const change = readChange(payload.view);
  let result;
  try { result = await callSheet(envFn, fetchImpl, changeRequest(payload.user.id, change)); } catch (err) { result = { status: 'error', error: err.message }; }
  const reply = confirmReply(result, change.meta.x || 'Found on Logbook', payload.user.name);
  const updated = reply.replace_original && change.meta.c && change.meta.t && await chatUpdate(envFn, fetchImpl, change.meta.c, change.meta.t, reply);
  if (!updated) await dmUser(envFn, fetchImpl, payload.user.id, reply.text);
  console.log('slack: logbook change', result.status, updated ? 'message updated' : 'dm sent');
  return { status: result.status };
}

const env = (k) => Netlify.env.get(k);

export async function handleSlackAction(req, envFn, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const raw = await req.text();
  if (!signatureValid(envFn('SLACK_SIGNING_SECRET'), req.headers, raw, deps.nowS)) {
    console.log('slack: bad signature, ignored');
    return { ignored: 'signature' };
  }
  let payload;
  try { payload = raw.trimStart().startsWith('{') ? JSON.parse(raw) : JSON.parse(new URLSearchParams(raw).get('payload')); } catch { return { ignored: 'payload' }; }
  if (payload && payload.type === 'event_callback') {
    if (payload.event && payload.event.type === 'message' && payload.event.channel_type === 'im') {
      console.log('slack: message received', payload.event.files ? payload.event.files.length + ' file(s)' : 'text');
      try {
        const out = await handlePhotoEvent(payload.event, envFn, deps);
        console.log('slack: message', JSON.stringify(out));
        // Text with no photo waiting for a name or a date is a question (David, 2026-11-07: photo replies come first).
        if (out && out.ignored === 'nothing pending') {
          const q = await handleQuestion(payload.event, envFn, deps.ask || deps);
          console.log('slack: question', JSON.stringify(q));
          return q;
        }
        return out;
      } catch (err) {   // never go silent: she is told, and the log says why (2026-11-07, a photo got no reply)
        console.log('slack: message crashed', err && err.stack ? err.stack : String(err));
        if (payload.event.user) await dmUser(envFn, deps.fetchImpl || fetch, payload.event.user, ':warning: Something went wrong reading that. Please send it again in a minute, or ask your coach.').catch(() => false);
        return { status: 'crashed' };
      }
    }
    // An @mention in the bot's own DM also arrives as a DM message, which answers it; skip the duplicate.
    if (payload.event && payload.event.type === 'app_mention' && !/^D/.test(payload.event.channel || '')) {
      try {
        const q = await handleQuestion(payload.event, envFn, deps.ask || deps, { channel: payload.event.channel });
        console.log('slack: mention', JSON.stringify(q));
        return q;
      } catch (err) {
        console.log('slack: mention crashed', err && err.stack ? err.stack : String(err));
        return { status: 'crashed' };
      }
    }
    return { ignored: 'event' };
  }
  if (payload && payload.type === 'block_actions' && payload.actions && payload.actions[0] && /^photo_/.test(payload.actions[0].action_id)) {
    const out = await handlePhotoButton(payload, envFn, deps);
    console.log('slack: photo button', out.status || JSON.stringify(out));
    return out;
  }
  if (payload && payload.type === 'view_submission' && payload.view && payload.view.callback_id === 'log_modal') {
    return handleLogSubmission(payload, envFn, fetchImpl);
  }
  if (payload && payload.type === 'view_submission' && payload.view && payload.view.callback_id === 'lb_change_modal') {
    return handleChangeSubmission(payload, envFn, fetchImpl);
  }
  const action = payload && payload.type === 'block_actions' && payload.actions && payload.actions[0];
  if (action && (action.action_id === 'lb_confirm' || action.action_id === 'lb_confirm_test')) {   // Logbook DM buttons
    let result;
    try { result = await callSheet(envFn, fetchImpl, confirmRequest(payload, action)); } catch (err) { result = { status: 'error', error: err.message }; }
    const text = (payload.message && payload.message.text) || 'Found on Logbook';
    const via = await sendReply(envFn, fetchImpl, payload, confirmReply(result, text, payload.user.name));
    console.log('slack: logbook confirm', result.status, via);
    return { status: result.status, via };
  }
  const op = action && planOp(action.action_id);
  if (!op) return { ignored: 'not a plan button' };   // e.g. the Open in Sheet link
  const name = payload.user.name || payload.user.username || payload.user.id;
  const text = (payload.message && payload.message.text) || 'Plan check';
  let result;
  try {
    result = await callSheet(envFn, fetchImpl, {
      action: 'plan-flag-action', entryId: action.value, op, slackUserId: payload.user.id, slackName: name
    }, { retries: 4, delayMs: 5000 });
  } catch (err) {
    result = { status: 'error', error: err.message };
  }
  const via = await sendReply(envFn, fetchImpl, payload, planFlagReply(result, op, name, text));
  console.log('slack: plan button', op, result.status, via);
  return { status: result.status, via };
}

export default async (req) => {
  await handleSlackAction(req, env);
};
