// Erg-screen photos in Slack (David, 2026-10-28). A coach or an athlete sends a
// photo to the bot; the bot reads it (ergscreen.mjs), runs the checks
// (ergchecks.mjs), asks a coach which athlete (an athlete is found by the Slack
// member ID on her Roster row; she logs herself unless her message names another athlete and she confirms), and shows a card whose Save button saves it
// through the Sheet (no RPE question since 2026-11-07) (apps-script/SlackPhoto.gs). Pending photos and cards are kept
// in a small Netlify Blobs store; tests pass a fake `deps.store`.
import { callSheet, dmBlocks, sendReply as slackReply } from './slack.mjs';

// A save started by a typed reply has no button press to answer, so its replies go out as new DMs (payload.replyOverride).
const sendReply = (env, fetchImpl, payload, reply) => (payload.replyOverride ? payload.replyOverride(reply) : slackReply(env, fetchImpl, payload, reply));
import { readErgScreen, MODELS, MAX_IMAGE_BYTES, MAX_DOWNLOAD_BYTES } from './ergscreen.mjs';
import { runChecks, parseScreenDate, screenShape, titleNotUnderstood, formatClock, DATE_OK_DAYS } from './ergchecks.mjs';
import { todayEastern, NOT_ON_ROSTER, fyiText, flagReply } from './slacklog.mjs';
import { makeKeepCopy, shrinkForReading } from './photocopy.mjs';
import { getFeed } from './feed.mjs';
import { RUN_PHOTO_CHECK } from './runscreen.mjs';
import { looksLikeNoErg, startRunCard, saveRunCard } from './slackrun.mjs';
import { randomBytes } from 'node:crypto';

const MAX_PIECES = 10;
export const MAX_PHOTOS = 4;   // photos read from one message (David, 2026-11-20)
export const READING = ':eyes: Got your photo, reading it now. This takes a few seconds.';
export const SAVING = ':hourglass_flowing_sand: Saving, this can take several seconds. Please wait...';
// A busy Sheet (many photos at once) is retried: up to 10 more tries, 5 s apart (David, 2026-12-01; 4 tries then, 10 since 2026-12-04: a whole
// practice logs at once, planned for 200 at a time). The save runs in a background function, so the wait fits.
export const BUSY_RETRIES = 10;
export const BUSY_DELAY_MS = 5000;
const TOO_OLD_MS = 24 * 3600 * 1000;   // a pending photo is forgotten after a day

/** A client with the one call readErgScreen needs, over plain fetch (no SDK dependency). */
export function anthropicClient(apiKey, fetchImpl = fetch) {
  return { messages: { create: async (body) => {
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error && data.error.message) || 'Anthropic API ' + res.status);
    return data;
  } } };
}

async function defaultStore() {
  const { getStore } = await import('@netlify/blobs');
  const store = getStore('slack-photo');
  return {
    get: (k) => store.get(k, { type: 'json' }),
    set: (k, v) => store.setJSON(k, v),
    delete: (k) => store.delete(k)
  };
}

const meters = (n) => `${n} m`;

/**
 * What goes in the entry: one piece of totals for a single piece, the pieces for an interval workout
 * (from the title, or from the rows when the title can't be read but the screen shows rest; screenShape).
 */
/**
 * A title of N x T whose screen shows fewer than N rows (an app screenshot with the interval table collapsed) but whose
 * total is N x T: the total is spread evenly over N pieces (David, 2026-12-10). Else null.
 */
export function evenSplit(read) {
  const shape = screenShape(read);
  if (shape.from !== 'title' || shape.kind !== 'intervals' || shape.by !== 'time' || !(shape.reps > 1)) return null;
  if ((read.pieces || []).length >= shape.reps || read.totalTimeS == null || read.totalMeters == null) return null;
  if (Math.abs(read.totalTimeS - shape.reps * shape.value) > 0.1 * shape.reps + 0.3) return null;
  const base = Math.floor(read.totalMeters / shape.reps);
  const extra = read.totalMeters - base * shape.reps;
  return Array.from({ length: shape.reps }, (_, i) => ({
    timeS: shape.value, meters: base + (i < extra ? 1 : 0), rate: read.avgRate,
    restS: i < shape.reps - 1 ? shape.restS : 0
  }));
}

export function entryPieces(read) {
  const even = evenSplit(read);
  if (even) return even;
  const shape = screenShape(read);
  if (shape.kind === 'intervals' && read.pieces.length) {
    return read.pieces.map((p, i) => ({
      timeS: p.timeS,
      meters: p.meters != null ? p.meters : (shape.by === 'distance' ? shape.value : null),
      rate: p.rate,
      restS: i < read.pieces.length - 1 ? shape.restS : 0
    }));
  }
  return [{ timeS: read.totalTimeS, meters: read.totalMeters, rate: read.avgRate, restS: 0 }];
}

/** The coach note for a title ErgBot can't read (David, 2026-11-21), so a new screen format is seen the first time. '' when the title is fine. */
export function titleNote(read) {
  if (evenSplit(read)) return `Only part of the interval rows showed: the total was split evenly over ${screenShape(read).reps} pieces (estimated).`;
  if (!titleNotUnderstood(read.title)) return '';
  const shape = screenShape(read);
  return `Title "${String(read.title).trim().slice(0, 40)}" not understood` + (shape.from === 'rows' ? `; saved as ${read.pieces.length} intervals from the rows` : '');
}

/** One line describing the read, for the coach. */
export function summaryLine(read, pieces) {
  const total = pieces.reduce((a, p) => ({ t: a.t + (p.timeS || 0), m: a.m + (p.meters || 0) }), { t: 0, m: 0 });
  const what = pieces.length > 1 ? `${pieces.length} pieces` : 'one piece';
  return `${read.title ? read.title + ', ' : ''}${read.machine || 'erg'}, ${what}, ${meters(total.m)} in ${formatClock(total.t)}`;
}

/** Read and check, retrying once on the stronger model when a check fails. */
export async function readAndCheck({ client, bytes, today }) {
  const attempt = async (model) => {
    const r = await readErgScreen({ client, bytes, model });
    if (!r.ok) return { fail: r };
    return { checked: runChecks(r.read, { today, priorTotals: [] }) };
  };
  let a = await attempt(MODELS.primary);
  if (!a.checked || a.checked.status !== 'clean') {
    const b = await attempt(MODELS.retry);
    if (b.checked && (!a.checked || b.checked.status === 'clean')) a = b;
    else if (!a.checked) a = b;
  }
  return a;
}

const problemText = (issues) => issues.filter((i) => i.level === 'hold' || i.level === 'ask')
  .map((i) => (i.athlete || i.coach).replace(/ A coach has been told\.?/, '')).join('\n');

/**
 * A test always has "test" in its title (David, 2026-11-21), and a title with warm up or cool down in it is never a test.
 * Applies to the photo's workout title and the Logbook workout name.
 */
export function titleSaysTest(title) {
  const t = String(title || '');
  return /test/i.test(t) && !/warm|cool/i.test(t);
}

/**
 * A single RowErg piece of exactly 2000 m, 20:00 or 1:00 might be a benchmark
 * test (David, 2026-11-03). Returns '2000m', '20min', '1min' or '' (BikeErg never counts).
 * The title is not used: a photo title never says "test" (David, 2026-12-05). A 2000 m or 1:00 piece is always asked
 * about; a 20:00 piece is asked unless the day's plan has a steady 20:00 (the Sheet decides, 'ask_test'). A 1:00 piece is
 * not asked: it is a 1' test (David, 2026-12-08).
 */
export function benchmarkShape(machine, pieces) {
  if (machine !== 'RowErg' || !pieces || pieces.length !== 1) return '';
  const p = pieces[0];
  if (Number(p.meters) === 2000) return '2000m';
  if (Number(p.timeS) === 1200) return '20min';
  if (Number(p.timeS) === 60) return '1min';
  return '';
}
/** The card fields for a test-shaped piece: 2000 m asks now; 20:00 asks only if the Sheet says so when it saves; a single 1:00 is a 1' test with no question (David, 2026-12-08). */
const askFields = (shape) => (shape === '20min' ? { ask: null, plan20: true } : shape === '1min' ? { ask: null, benchmark: '1min' } : { ask: shape });
const TEST_NAME = { '2000m': '2k', '20min': "20'", '1min': "1'" };

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dateLabel = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTH_NAMES[m - 1]} ${d}, ${y}`; };
const cardIntro = (card) => `*For ${card.athlete}:* ${card.summary}, ${dateLabel(card.date)}.`;
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
/** The day before an ISO date (David, 2026-12-02: photos usually come in the day after practice). */
const dayBefore = (iso) => new Date(Date.parse(iso) - 86400000).toISOString().slice(0, 10);

const PHOTO_DATE_OTHER = 'photo_date_other:';

/** The date question: the screen's date is far from today (a dead battery resets the monitor clock). */
export function dateBlocks(text, token, card) {
  const btn = (id, label, style) => ({ type: 'button', action_id: id, value: token, text: { type: 'plain_text', text: label }, ...(style ? { style } : {}) });
  const els = [];
  if (card.dateAsk && card.dateAsk.shown) els.push(btn('photo_date_screen', `Use ${dateLabel(card.dateAsk.shown)}`));
  // "Other" (David, 2026-12-02): a Slack date picker for any date. A picker has no value field, so the token rides in the action id.
  if (!(card.dateAsk && card.dateAsk.shown === dayBefore(card.today))) els.push(btn('photo_date_yesterday', `Use yesterday (${dateLabel(dayBefore(card.today))})`));
  els.push(btn('photo_date_today', `Use today (${dateLabel(card.today)})`, 'primary'),
    { type: 'datepicker', action_id: PHOTO_DATE_OTHER + token, placeholder: { type: 'plain_text', text: 'Other date' } }, btn('photo_cancel', 'Cancel'));
  return [{ type: 'section', text: { type: 'mrkdwn', text } }, { type: 'actions', elements: els }];
}
const dateQuestion = (card) => `*For ${card.athlete}:* ${card.summary}.\nThe date on the erg screen is *${card.dateAsk.screen}*, which is far from today. Monitor clocks reset when the batteries change. Tap the right date, pick Other to choose any date${card.multi ? '' : ', or reply with it (for example 11/3/2026)'}.`;

/** What comes next on a card whose date is settled: the test question or Save. */
function nextBlocks(card, token) {
  if (card.ask) {
    const text = `${cardIntro(card)}\nThis is exactly ${card.ask === '2000m' ? '2000 m' : card.ask === '1min' ? '1:00' : '20:00'}. Was it a ${TEST_NAME[card.ask]} test? A test counts toward the best ${TEST_NAME[card.ask]}, stars and the boards. Tapping Yes or No saves it.`;
    return { text, blocks: askBlocks(text, token) };
  }
  const text = `${cardIntro(card)}\n${card.benchmark === '1min' ? "Exactly 1:00, so it saves as a 1' test.\n" : ''}Tap Save to log it.`;
  return { text, blocks: cardBlocks(text, token) };
}

/** The question card: is this one a test? */
export function askBlocks(text, token) {
  const btn = (id, label, style) => ({ type: 'button', action_id: id, value: token, text: { type: 'plain_text', text: label }, ...(style ? { style } : {}) });
  return [
    { type: 'section', text: { type: 'mrkdwn', text } },
    { type: 'actions', elements: [btn('photo_test_yes', 'Yes, it was a test', 'primary'), btn('photo_test_no', 'No, a normal workout'), btn('photo_cancel', 'Cancel')] }
  ];
}

/**
 * "Make-up or OYO?" (David, 2026-11-18): a photo from a day with no practice
 * is OYO, but when the athlete has missed a practice in the last week the
 * Sheet asks first. One button per open make-up (newest first, up to 3), then OYO.
 */
export const sessionQuestion = (missed) => `\nThere was no practice that day. Was this a make-up for ${missed.length > 1 ? 'a missed practice' : 'the practice missed on ' + dateLabel(missed[0])}, or on your own (OYO)?`;
export function sessionBlocks(text, token, missed) {
  const btn = (id, label, style) => ({ type: 'button', action_id: id, value: token, text: { type: 'plain_text', text: label }, ...(style ? { style } : {}) });
  return [
    { type: 'section', text: { type: 'mrkdwn', text } },
    { type: 'actions', elements: [...missed.slice(0, 3).map((d, i) => btn('photo_session_mk_' + i, `Make-up for ${dateLabel(d)}`, i === 0 ? 'primary' : undefined)),
      btn('photo_session_oyo', 'OYO (on my own)'), btn('photo_cancel', 'Cancel')] }
  ];
}

export function cardBlocks(text, token) {
  const btn = (id, label, style) => ({ type: 'button', action_id: id, value: token, text: { type: 'plain_text', text: label }, ...(style ? { style } : {}) });
  return [
    { type: 'section', text: { type: 'mrkdwn', text } },
    { type: 'actions', elements: [btn('photo_save', 'Save', 'primary'), btn('photo_cancel', 'Cancel')] }
  ];
}

// ---- Names a coach types (David, 2026-11-07): a first name alone is enough, a
// near miss gets a "Did you mean ...?" button, a shared first name asks which.
const norm = (n) => String(n || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}

/**
 * Matches a typed name against the active athletes' full names.
 * { kind: 'exact' | 'choose' | 'suggest' | 'none', names }
 */
export function resolveName(typed, names) {
  const t = norm(typed);
  if (!t) return { kind: 'none', names: [] };
  const full = names.map((n) => ({ n, k: norm(n) }));
  const exact = full.filter((x) => x.k === t || x.k.replace(/ /g, '') === t.replace(/ /g, ''));
  if (exact.length === 1) return { kind: 'exact', names: [exact[0].n] };
  if (exact.length > 1) return { kind: 'choose', names: exact.map((x) => x.n) };
  if (!t.includes(' ')) {   // first name alone
    const first = full.filter((x) => x.k.split(' ')[0] === t);
    if (first.length === 1) return { kind: 'exact', names: [first[0].n] };
    if (first.length > 1) return { kind: 'choose', names: first.map((x) => x.n) };
  }
  const limit = (len) => (len <= 4 ? 1 : 2);
  const scored = full.map((x) => {
    const dFull = editDistance(t, x.k);
    const dFirst = t.includes(' ') ? Infinity : editDistance(t, x.k.split(' ')[0]);
    return { n: x.n, d: Math.min(dFull, dFirst), max: limit(t.length) };
  }).filter((x) => x.d <= x.max).sort((a, b) => a.d - b.d);
  if (scored.length) return { kind: 'suggest', names: scored.slice(0, 3).map((x) => x.n) };
  return { kind: 'none', names: [] };
}

/** Names close to a mistyped athlete name, for the "did you mean" reply (David, 2026-11-23). [] when none or the list can't be read. */
export async function nearNames(typed, envFn, fetchImpl, deps = {}) {
  const names = await activeNames(envFn, fetchImpl, deps);
  if (!names) return [];
  const r = resolveName(typed, names);
  return r.kind === 'suggest' || r.kind === 'choose' ? r.names : [];
}

async function activeNames(envFn, fetchImpl, deps) {
  if (deps.athleteNames) return deps.athleteNames();
  try {
    const { data } = await getFeed(envFn, { fetchImpl });
    return data.athletes.filter((a) => a.active && a.role === 'Rower' && !/^alum$/i.test(a.squad || '')).map((a) => a.name);
  } catch { return null; }   // the Sheet's own exact check still works without the list
}

/**
 * Athlete names written in a photo's message text (David, 2026-12-02). A full name wins; otherwise a first name
 * written as a whole word matches every other athlete with it. The sender herself is never a match. [] when none.
 */
const COMMON_WORDS = new Set(['will', 'grace', 'hope', 'joy', 'faith', 'dawn', 'rose', 'may', 'april', 'june', 'summer', 'harmony', 'destiny', 'bay', 'ivy', 'eve', 'sky', 'star', 'rain']);
export function namesInText(text, names, selfName) {
  const cap = ` ${norm(text)} `;
  if (cap.trim() === '') return [];
  const self = norm(selfName);
  const others = names.filter((n) => norm(n) !== self);
  const full = others.filter((n) => cap.includes(` ${norm(n)} `));
  if (full.length) return full.slice(0, 4);
  // A first name that is also an ordinary word ("will", "grace", "hope") only counts as part of the full name.
  const first = others.filter((n) => { const f = norm(n).split(' ')[0]; return f.length >= 3 && !COMMON_WORDS.has(f) && cap.includes(` ${f} `); });
  return first.slice(0, 4);
}

/** "Save this for Nora Placeholder?" with a button per match, "No, save for me" and Cancel. */
export function teammateBlocks(text, names) {
  const btn = (id, label, style) => ({ type: 'button', action_id: id, value: 'tm', text: { type: 'plain_text', text: label }, ...(style ? { style } : {}) });
  const els = names.map((n, i) => btn(`photo_tm_${i}`, names.length === 1 ? `Yes, ${n}` : n, names.length === 1 ? 'primary' : undefined));
  els.push(btn('photo_tm_self', 'No, save for me'), btn('photo_cancel_tm', 'Cancel'));
  return [{ type: 'section', text: { type: 'mrkdwn', text } }, { type: 'actions', elements: els }];
}

function pickBlocks(text, token, names, suggest) {
  const btn = (id, label, style) => ({ type: 'button', action_id: id, value: token, text: { type: 'plain_text', text: label }, ...(style ? { style } : {}) });
  const els = names.map((n, i) => btn(`photo_pick_${i}`, suggest && names.length === 1 ? `Yes, ${n}` : n, suggest && names.length === 1 ? 'primary' : undefined));
  els.push(btn('photo_pickno', suggest && names.length === 1 ? 'No' : 'None of these'));
  return [{ type: 'section', text: { type: 'mrkdwn', text } }, { type: 'actions', elements: els }];
}

const isImage = (f) => f && /^image\/(jpeg|png)$/.test(f.mimetype || '');

async function download(envFn, fetchImpl, file) {
  const res = await fetchImpl(file.url_private_download || file.url_private, { headers: { authorization: `Bearer ${envFn('SLACK_BOT_TOKEN')}` } });
  if (!res.ok) throw new Error('Slack file download ' + res.status);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_DOWNLOAD_BYTES) throw new Error('Photo is over 25 MB');
  return bytes;
}

/** A message in the bot's DM: a photo (starts the flow) or text (the athlete's name). */
export async function handlePhotoEvent(event, envFn, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const store = deps.store || await defaultStore();
  const today = deps.today || todayEastern();
  const user = event.user;
  if (!user || event.bot_id || (event.subtype && event.subtype !== 'file_share')) return { ignored: 'not a person message' };
  const say = (text, blocks) => dmBlocks(envFn, fetchImpl, user, text, blocks);

  const files = event.files || [];
  const images = files.filter(isImage);
  const image = images[0];
  if (files.length && !image) { await say('I can only read JPEG or PNG photos of the erg screen.'); return { status: 'bad_file' }; }
  if (images.length > MAX_PHOTOS) { await say(`:warning: I can read up to ${MAX_PHOTOS} photos at a time, and you sent ${images.length}. Please send them again in smaller groups.`); return { status: 'too_many_photos' }; }

  if (image) {
    const who = await callSheet(envFn, fetchImpl, { action: 'slack-access', slackUserId: user }).catch((e) => ({ status: 'error', error: e.message }));
    if (who.status === 'not_allowed') { await say(NOT_ON_ROSTER); return { status: 'not_allowed' }; }
    if (who.status !== 'ok') { await say(':warning: I could not check the roster just now. Please send the photo again in a minute.'); return { status: 'error' }; }
    const key = envFn('ANTHROPIC_API_KEY');
    if (!key) { await say(':warning: Photo reading is not set up yet. Please ask your coach.'); return { status: 'no_key' }; }
    const several = images.length > 1;
    await say(several ? `:eyes: Got your ${images.length} photos, reading them now. This takes a little longer.` : READING);   // she sees at once that the photo arrived

    // Reads one photo. Returns { pending } to go on with, or { out } when this photo stops here (the athlete was told why).
    // With several photos a problem is named by number and never stops the others.
    const readOne = async (img, label) => {
      const warn = (t) => say(`:warning: ${label ? label + ': ' : ''}${t}`);
      console.log('slack: photo step download', img.size || '', img.mimetype || '');
      let bytes;
      try { bytes = await download(envFn, fetchImpl, img); } catch (err) { await warn(`I couldn't get that photo (${err.message}). Please send it again.`); return { out: { status: 'download_failed' } }; }
      console.log('slack: photo step downloaded', bytes.length);
      if (bytes.length > MAX_IMAGE_BYTES * 0.8) {   // too big for the reader: shrink it, she does nothing
        try { bytes = await (deps.shrink || shrinkForReading)(bytes); } catch (err) { await warn(`I couldn't shrink that photo (${err.message}). Please send it again, or ask your coach.`); return { out: { status: 'shrink_failed' } }; }
      }
      console.log('slack: photo step reading', bytes.length);
      const out = await readAndCheck({ client: anthropicClient(key, fetchImpl), bytes, today });
      if (out.fail) { await warn(`I couldn't read that photo (${out.fail.message}). Please send a clearer one, or ask your coach.`); return { out: { status: out.fail.reason } }; }
      const { read, issues, status } = out.checked;
      if (!label && (deps.runPhotos ?? RUN_PHOTO_CHECK) && looksLikeNoErg(read)) {   // not a Concept2 screen: it may be a run (off until David says go; one photo at a time)
        const run = await startRunCard({ client: anthropicClient(key, fetchImpl), bytes, who, user, envFn, fetchImpl, store, say, today, deps });
        if (run) return { out: run };
      }
      if (status !== 'clean') { await say(`:warning: ${label ? label + ': ' : ''}I can't save this one yet.\n${problemText(issues)}`); return { out: { status } }; }
      // Split rows that don't add up (a scrolled list, say): the total row is what counts, so save that and tell the coach.
      const unsure = !evenSplit(read) && issues.some((i) => i.code === 'splits_sum' || i.code === 'meters_sum' || i.code === 'pieces_missing');
      const pieces = unsure ? [{ timeS: read.totalTimeS, meters: read.totalMeters, rate: read.avgRate, restS: 0 }] : entryPieces(read);
      if (pieces.length > MAX_PIECES) { await warn(`That screen has more than ${MAX_PIECES} pieces. Please ask your coach.`); return { out: { status: 'too_many' } }; }
      // The entry takes the date on the screen (David, 2026-11-07). Over 2 weeks from today, or one that can't be read, is asked about.
      const shown = parseScreenDate(read.date, today);
      const useShown = shown && Math.abs(dayDiff(today, shown)) <= DATE_OK_DAYS && shown <= today;
      const dateAsk = !useShown && String(read.date || '').trim() ? { screen: String(read.date).trim().slice(0, 40), shown: shown && shown <= today ? shown : null } : null;
      const tnote = titleNote(read);   // first, so the 400-character cut never drops it
      const notes = [`Logged from an erg photo${who.role === 'athlete' ? '' : ' by a coach'}.`, ...(tnote ? [tnote] : []), ...issues.filter((i) => i.coach).map((i) => i.coach), ...read.flags];
      if (pieces.length === 1 && read.pieces.length > 1 && !unsure) notes.push('Splits: ' + read.pieces.map((p) => (p.splitS != null ? formatClock(p.splitS) : '?')).join(', '));
      // The small copy kept in Drive (step 6). A failure here never blocks logging the workout.
      let copy = '';
      try { copy = (await (deps.makeCopy || makeKeepCopy)(bytes)).bytes.toString('base64'); } catch (err) { notes.push('No photo copy kept (' + err.message + ').'); }
      return { pending: { at: Date.now(), image: copy, summary: summaryLine(read, pieces), machine: read.machine, title: read.title, date: useShown ? shown : today, pieces, check: unsure, today, dateAsk, note: notes.join(' | ').slice(0, 400), ...(label ? { label } : {}) } };
    };

    const items = [];
    for (let i = 0; i < images.length; i++) {   // one after the other: easy on the reader's rate limit
      const r = await readOne(images[i], several ? `Photo ${i + 1} of ${images.length}` : '');
      if (r.pending) items.push(r.pending); else if (!several) return r.out;
    }
    if (!items.length) return { status: 'none_readable' };
    await store.delete('datewait:' + user);
    await store.delete('tm:' + user);   // a new photo replaces any "Save this for X?" still waiting on an older one
    // One photo keeps the old single slot; several wait together and become one card each when the athlete is known.
    await store.set('pending:' + user, several ? { at: Date.now(), multi: items } : items[0]);
    if (who.role === 'athlete') {   // herself, unless the message names another athlete: then ask first (David, 2026-12-02)
      const names = String(event.text || '').trim() ? await activeNames(envFn, fetchImpl, deps) : null;
      const named = names ? namesInText(event.text, names, who.athlete) : [];
      if (named.length) {
        const typed = String(event.text).trim().slice(0, 60);
        const q = named.length === 1 ? `Your message says "${typed}". Save ${several ? 'these photos' : 'this photo'} for *${named[0]}* instead of you?`
          : `Your message says "${typed}". Which athlete is it for?`;
        await store.set('tm:' + user, { at: Date.now(), names: named, self: who.athlete });
        await say(q, teammateBlocks(q, named));
        return { status: 'ask_teammate', names: named };
      }
      return nameStep(who.athlete, user, event, envFn, fetchImpl, store, say, deps, true);   // herself
    }
    const caption = String(event.text || '').trim();
    if (!caption) {
      await say(several ? `:eyes: Read ${items.length} photos:\n${items.map((p) => `${p.label}: ${p.summary}`).join('\n')}\nThey must all be for one athlete. Which athlete? Reply with the athlete's name (first name is enough).`
        : `:eyes: Read: ${items[0].summary}.\nWhich athlete is this for? Reply with the athlete's name (first name is enough).`);
      return { status: 'asked' };
    }
    return nameStep(caption, user, event, envFn, fetchImpl, store, say, deps);
  }

  const name = String(event.text || '').trim();
  if (!name) return { ignored: 'empty' };
  const wait = await store.get('datewait:' + user);
  if (wait && Date.now() - wait.at <= TOO_OLD_MS) {   // she is answering the date question by typing
    const card = await store.get('card:' + wait.token);
    if (card && card.dateAsk) {
      const typed = parseScreenDate(name, card.today);
      if (!typed || typed > card.today) { await say(`I couldn't use "${name}" as a date. Reply with a date that is not in the future, like 11/3/2026, or tap a button above.`); return { status: 'bad_date' }; }
      const done = { ...card, date: typed, dateAsk: null };
      await store.set('card:' + wait.token, done);
      await store.delete('datewait:' + user);
      if (!done.ask) {   // one click, never two (David, 2026-12-02): a typed date saves at once, like tapping a date button
        const text = `${cardIntro(done)}\nTap Save to log it.`;
        const out = await handlePhotoButton({ type: 'block_actions', user: { id: user, name: user }, actions: [{ action_id: 'photo_save', value: wait.token }],
          message: { text }, replyOverride: (r) => say(r.text, r.blocks) }, envFn, deps);
        return { ...out, date: typed };
      }
      const next = nextBlocks(done, wait.token);
      await say(next.text, next.blocks);
      return { status: 'date_set', date: typed };
    }
  }
  const pending = await store.get('pending:' + user);
  if (!pending || Date.now() - pending.at > TOO_OLD_MS) return { ignored: 'nothing pending' };
  const tmAsk = await store.get('tm:' + user);
  if (tmAsk && Date.now() - tmAsk.at <= TOO_OLD_MS) { await say('Please tap one of the buttons above: the athlete, "No, save for me", or Cancel.'); return { status: 'waiting_teammate' }; }
  return nameStep(name, user, event, envFn, fetchImpl, store, say, deps);
}

async function nameStep(name, user, event, envFn, fetchImpl, store, say, deps = {}, resolved = false, forTeammate = false, picked = false) {
  const pending = await store.get('pending:' + user);
  if (!pending) return { ignored: 'nothing pending' };
  if (!resolved) {   // a coach typed this: first name, near miss or full name
    const names = await activeNames(envFn, fetchImpl, deps);
    if (names) {
      const r = resolveName(name, names);
      if (r.kind === 'choose' || r.kind === 'suggest') {
        const token = randomBytes(9).toString('hex');
        await store.set('choice:' + token, { user, names: r.names });
        const text = r.kind === 'choose' ? `More than one athlete is called "${name}". Which one is it?`
          : r.names.length === 1 ? `I can't find "${name}". Did you mean *${r.names[0]}*?` : `I can't find "${name}". Did you mean one of these?`;
        await say(text, pickBlocks(text, token, r.names, r.kind === 'suggest'));
        return { status: r.kind === 'choose' ? 'choose' : 'suggest', names: r.names };
      }
      if (r.kind === 'exact') name = r.names[0];
    }
  }
  const who = await callSheet(envFn, fetchImpl, { action: 'slack-access', slackUserId: user, athleteName: name, ...(forTeammate ? { forTeammate: true } : {}) }).catch((e) => ({ status: 'error', error: e.message }));
  if (who.status === 'not_allowed') { await say(NOT_ON_ROSTER); return { status: 'not_allowed' }; }
  if (who.status === 'not_yourself') { await say(':lock: You can only log your own sessions. Send the photo again without a name.'); return { status: 'not_yourself' }; }
  if (who.status === 'unknown_name') { await say(`I can't find "${name}" as an active athlete on the roster. Reply with the athlete's name as it is on the roster.`); return { status: 'unknown_name' }; }
  if (who.status !== 'ok') { await say(':warning: I could not check the roster just now. Please send the name again in a minute.'); return { status: 'error' }; }
  // Saves a card with no further tap: the same path as pressing Save, replies sent as new DMs.
  const saveNow = (c, tok) => handlePhotoButton({ type: 'block_actions', user: { id: user, name: user }, actions: [{ action_id: 'photo_save', value: tok }],
    message: { text: nextBlocks(c, tok).text }, replyOverride: (r) => say(r.text, r.blocks) }, envFn, deps);
  if (pending.multi) {   // several photos in one message: one card each, saved separately (David, 2026-11-20)
    await store.delete('pending:' + user);
    for (const item of pending.multi) {
      const tok = randomBytes(9).toString('hex');
      const c = { user, athlete: who.athlete, ...(forTeammate ? { forTeammate: true } : {}), ...item, summary: `${item.label}: ${item.summary}`, ...askFields(benchmarkShape(item.machine, item.pieces)), multi: true };
      await store.set('card:' + tok, c);
      if (c.dateAsk) { const t = dateQuestion(c); await say(t, dateBlocks(t, tok, c)); }   // buttons only: a typed date could not say which photo
      else if ((picked || forTeammate) && !c.ask) { await saveNow(c, tok); }   // the name tap was the one click (David, 2026-12-02)
      else { const n = nextBlocks(c, tok); await say(n.text, n.blocks); }
    }
    return { status: 'cards', athlete: who.athlete, count: pending.multi.length };
  }
  const token = randomBytes(9).toString('hex');
  const shape = benchmarkShape(pending.machine, pending.pieces);
  const card = { user, athlete: who.athlete, ...(forTeammate ? { forTeammate: true } : {}), ...pending, ...askFields(shape) };   // keeps the photo copy until she saves
  await store.set('card:' + token, card);
  await store.delete('pending:' + user);
  if (card.dateAsk) {   // the date comes first; a typed date answers it too
    await store.set('datewait:' + user, { token, at: Date.now() });
    const text = dateQuestion(card);
    await say(text, dateBlocks(text, token, card));
    return { status: 'card', athlete: who.athlete, asked: 'date' };
  }
  const next = nextBlocks(card, token);
  if ((forTeammate || picked) && (!shape || shape === '1min')) {   // her tap on "Yes, <name>" or the picked name was the one click: save now (David, 2026-12-02)
    const out = await saveNow(card, token);
    return { ...out, athlete: who.athlete };
  }
  await say(next.text, next.blocks);
  return { status: 'card', athlete: who.athlete, ...(shape && shape !== '20min' ? { asked: shape } : {}) };
}

/** A press on a card: Save (or a test Yes/No) saves, Cancel drops it, a name button picks the athlete. */
export async function handlePhotoButton(payload, envFn, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const store = deps.store || await defaultStore();
  const action = payload.actions[0];
  const other = typeof action.action_id === 'string' && action.action_id.startsWith(PHOTO_DATE_OTHER);   // the "Other" date picker
  let id = other ? 'photo_date_other' : action.action_id;
  const token = other ? action.action_id.slice(PHOTO_DATE_OTHER.length) : action.value;
  let text = (payload.message && payload.message.text) || 'Erg photo';
  const replace = (line, blocks) => ({ replace_original: true, text: `${text}\n${line}`, blocks: blocks || [
    { type: 'section', text: { type: 'mrkdwn', text } }, { type: 'context', elements: [{ type: 'mrkdwn', text: line }] }] });
  const note = (line) => ({ response_type: 'ephemeral', replace_original: false, text: line });

  if (/^photo_tm_|^photo_cancel_tm$/.test(id)) {   // "Save this for <name>?" (a name in an athlete's message)
    const ask = await store.get('tm:' + payload.user.id);
    if (!ask) { await sendReply(envFn, fetchImpl, payload, note('That question has expired or was already answered. Send the photo again.')); return { status: 'gone' }; }
    await store.delete('tm:' + payload.user.id);
    const say = (t, b) => dmBlocks(envFn, fetchImpl, payload.user.id, t, b);
    if (id === 'photo_cancel_tm') {
      await store.delete('pending:' + payload.user.id);
      await sendReply(envFn, fetchImpl, payload, replace(':x: Cancelled, nothing was saved.'));
      return { status: 'cancelled' };
    }
    const forSelf = id === 'photo_tm_self';
    const picked = forSelf ? ask.self : ask.names[Number(id.replace('photo_tm_', ''))];
    if (!picked) return { ignored: 'unknown button' };
    await sendReply(envFn, fetchImpl, payload, replace(forSelf ? ':white_check_mark: Saving for you.' : `:white_check_mark: ${picked}`));
    const out = await nameStep(picked, payload.user.id, null, envFn, fetchImpl, store, say, deps, true, !forSelf);
    return { ...out, picked };
  }

  if (/^photo_pick/.test(id)) {   // "Did you mean" and "which one" buttons
    const choice = await store.get('choice:' + token);
    if (!choice) { await sendReply(envFn, fetchImpl, payload, note('That question was already answered. Send the name again.')); return { status: 'gone' }; }
    if (choice.user !== payload.user.id) { await sendReply(envFn, fetchImpl, payload, note('Only the person who sent the photo can answer.')); return { status: 'not_owner' }; }
    await store.delete('choice:' + token);
    if (id === 'photo_pickno') {
      await sendReply(envFn, fetchImpl, payload, replace(':x: OK. Reply with the athlete\'s name as it is on the roster.'));
      return { status: 'pick_no' };
    }
    const picked = choice.names[Number(id.replace('photo_pick_', ''))];
    if (!picked) return { ignored: 'unknown button' };
    await sendReply(envFn, fetchImpl, payload, replace(`:white_check_mark: ${picked}`));
    const say = (t, b) => dmBlocks(envFn, fetchImpl, payload.user.id, t, b);
    const out = await nameStep(picked, payload.user.id, null, envFn, fetchImpl, store, say, deps, true, false, true);   // a name button was the one click
    return { ...out, picked };
  }

  let card = await store.get('card:' + token);
  if (!card) { await sendReply(envFn, fetchImpl, payload, note('That card was already used or has expired. Send the photo again.')); return { status: 'gone' }; }
  if (card.user !== payload.user.id) { await sendReply(envFn, fetchImpl, payload, note('Only the person who sent the photo can save it.')); return { status: 'not_owner' }; }
  if (card.kind === 'run' && /^photo_run_/.test(id)) {   // a run screenshot card (off until David says go)
    return saveRunCard({ payload, card, token, envFn, fetchImpl, store, text, reply: (r) => sendReply(envFn, fetchImpl, payload, r) });
  }
  if (id === 'photo_cancel') {
    await store.delete('card:' + token);
    await store.delete('datewait:' + payload.user.id);
    await sendReply(envFn, fetchImpl, payload, replace(':x: Cancelled, nothing was saved.'));
    return { status: 'cancelled' };
  }
  // A date was chosen. A card that still has a test question shows it (Yes or No saves); otherwise the date press saves at once.
  const dateChosen = async (c, date) => {
    const done = { ...c, date, dateAsk: null };
    await store.set('card:' + token, done);
    await store.delete('datewait:' + payload.user.id);
    if (done.ask) {
      const next = nextBlocks(done, token);
      await sendReply(envFn, fetchImpl, payload, { replace_original: true, text: next.text, blocks: next.blocks });
      return { save: false, out: { status: 'date_set', date } };
    }
    return { save: true, card: done, text: `${cardIntro(done)}\nTap Save to log it.` };
  };
  if (id === 'photo_date_other') {
    if (!card.dateAsk) { await sendReply(envFn, fetchImpl, payload, note('The date is already set.')); return { status: 'gone' }; }
    const picked = String(action.selected_date || '');
    if (!/^\d{4}-\d\d-\d\d$/.test(picked)) return { ignored: 'no date' };
    if (picked > card.today) { await sendReply(envFn, fetchImpl, payload, note('That date is in the future. Pick today or an earlier date.')); return { status: 'future_date' }; }
    const set = await dateChosen(card, picked);
    if (!set.save) return set.out;
    card = set.card; text = set.text; id = 'photo_save';   // no extra Save tap: picking the date saves (David, 2026-12-02)
  }
  if (id === 'photo_date_screen' || id === 'photo_date_today' || id === 'photo_date_yesterday') {
    if (!card.dateAsk) { await sendReply(envFn, fetchImpl, payload, note('The date is already set.')); return { status: 'gone' }; }
    const date = id === 'photo_date_screen' ? card.dateAsk.shown : id === 'photo_date_yesterday' ? dayBefore(card.today) : card.today;
    if (!date) return { ignored: 'no screen date' };
    const set = await dateChosen(card, date);
    if (!set.save) return set.out;
    card = set.card; text = set.text; id = 'photo_save';
  }
  if (card.dateAsk) { await sendReply(envFn, fetchImpl, payload, note('First confirm the date.')); return { status: 'asking_date' }; }
  let benchmark = card.benchmark || '';
  let yesNo = null;
  let session = null;
  if (/^photo_session_/.test(id)) {   // the answer to "Make-up or OYO?"
    if (!card.sessionAsk) return { ignored: 'not asking' };
    if (id === 'photo_session_oyo') session = { sessionType: 'oyo', makeupFor: '' };
    else {
      const missed = card.sessionAsk[Number(id.replace('photo_session_mk_', ''))];
      if (!missed) return { ignored: 'unknown button' };
      session = { sessionType: 'makeup', makeupFor: missed };
    }
  } else if (card.sessionAsk) {
    await sendReply(envFn, fetchImpl, payload, note('First tell me whether this was a make-up or on your own.'));
    return { status: 'asking_session' };
  } else if (id === 'photo_test_yes' || id === 'photo_test_no') {
    if (!card.ask) return { ignored: 'not asking' };
    yesNo = id === 'photo_test_yes';
    benchmark = yesNo ? card.ask : '';
  } else {
    // photo_save; the old RPE buttons on cards sent before 2026-11-07 save too (RPE is no longer asked)
    if (id !== 'photo_save' && id !== 'photo_norpe' && !/^photo_rpe_\d+$/.test(id)) return { ignored: 'unknown button' };
    if (card.ask) { await sendReply(envFn, fetchImpl, payload, note('First tell me whether this was a test.')); return { status: 'asking' }; }
  }
  await store.delete('card:' + token);   // first press wins
  const base = text.replace(/\nThis is exactly[\s\S]*$/, '').replace(/\nThere was no practice that day[\s\S]*$/, '').replace(/\nTap Save to log it\.$/, '');
  // Show at once that it is working: the Sheet can take several seconds.
  await sendReply(envFn, fetchImpl, payload, { replace_original: true, text: `${base}\n${SAVING}`,
    blocks: [{ type: 'section', text: { type: 'mrkdwn', text: base } }, { type: 'context', elements: [{ type: 'mrkdwn', text: SAVING }] }] });
  const name = payload.user.name || payload.user.username || payload.user.id;
  let result;
  try {
    result = await callSheet(envFn, fetchImpl, { action: 'slack-photo', slackUserId: payload.user.id, slackName: name, token, athlete: card.athlete, ...(card.forTeammate ? { forTeammate: true } : {}),
      photo: { benchmark, ...(card.plan20 && yesNo === null ? { askTest: '20min' } : {}), date: card.date, machine: card.machine, title: card.title, pieces: card.pieces, rpe: '', note: card.note, image: card.image || '', ...(session || {}) } }, { retries: BUSY_RETRIES, delayMs: BUSY_DELAY_MS });   // a busy Sheet is retried; the same token keeps it from saving twice
  } catch (err) {
    result = { status: 'error', error: err.message };
  }
  const done = (line) => sendReply(envFn, fetchImpl, payload, { replace_original: true, text: `${base}\n${line}`,
    blocks: [{ type: 'section', text: { type: 'mrkdwn', text: base } }, { type: 'context', elements: [{ type: 'mrkdwn', text: line }] }] });
  if (result.status === 'ok') {
    const fyi = fyiText(result);
    if (fyi) await dmBlocks(envFn, fetchImpl, result.notifySlackId, fyi);
    const kind = result.sessionType === 'OYO' ? ' as OYO (on your own)' : result.sessionType === 'Make-up' && result.makeupFor ? ` as a make-up for ${dateLabel(result.makeupFor)}` : '';
    await done(`:white_check_mark: Saved for ${result.athlete}. Logged on ${dateLabel(card.date)}${kind}.` + (result.benchmark ? ` It is on the ${TEST_NAME[benchmark] || ''} board as a test.` : '') + flagReply(result.flagged) +
      (result.athleteWarnings === true && card.check ? ' The rows on the photo didn\'t add up to the total, so it was saved from the total row and a coach will check it.' : '') +
      (result.athleteWarnings === true && result.photo === 'failed' ? ' The workout is saved, but the photo copy could not be kept.' : ''));
  } else if (result.status === 'merged') {
    await done(':white_check_mark: Concept2 Logbook already has this workout for ' + result.athlete + ', so its entry stands' +
      (result.photo === 'added' ? ' and your photo is kept with it.' : result.photo === 'failed' ? ' (the photo copy could not be kept).' : '.') +
      (benchmark ? ' To count it as a test, mark it on the Logbook card.' : ''));
  } else if (result.status === 'ask_makeup' && Array.isArray(result.missed) && result.missed.length) {
    const asking = { ...card, ask: null, benchmark, sessionAsk: result.missed.slice(0, 3) };
    await store.set('card:' + token, asking);
    const q = `${base}${sessionQuestion(asking.sessionAsk)}`;
    await sendReply(envFn, fetchImpl, payload, { replace_original: true, text: q, blocks: sessionBlocks(q, token, asking.sessionAsk) });
  } else if (result.status === 'ask_test') {
    const asking = { ...card, ask: result.shape || '20min', plan20: false };
    await store.set('card:' + token, asking);
    const n = nextBlocks(asking, token);
    await sendReply(envFn, fetchImpl, payload, { replace_original: true, text: n.text, blocks: n.blocks });
  } else if (result.status === 'duplicate') {
    await done(':information_source: Already saved. Nothing changed.');
  } else {
    await store.set('card:' + token, card);   // let her press again
    const line = `:warning: Not saved: ${result.error || result.status}. Press a button to try again.`;
    await sendReply(envFn, fetchImpl, payload, { replace_original: true, text: `${base}\n${line}`, blocks: card.sessionAsk ? sessionBlocks(`${base}\n${line}`, token, card.sessionAsk) : (card.ask ? askBlocks : cardBlocks)(`${base}\n${line}`, token) });
  }
  return { status: result.status, ...(yesNo === null ? {} : { test: yesNo }), ...(session ? { session: session.sessionType } : {}) };
}
