// Strava activities -> the Sheet (pilot, David 2026-12-03). A webhook (strava-webhook) and an hourly poll (strava-poll)
// both end up in syncActivity(): fetch the activity with the athlete's own token, map it to one of our non-erg
// activities, and POST it to the Apps Script write action (apps-script/Strava.gs), which saves an Entries row that
// counts right away. Webhook payloads only say "look" (Strava sends ids, never the activity).
// Erg work is never taken from Strava: Concept2 Logbook and ErgBot own that, so rowing types are skipped.
import { callSheet } from './logbook-sync.mjs';
import { STRAVA, accessTokenFor, athleteForStravaUser, disconnect } from './strava.mjs';

const MIN_SECONDS = 120;   // like Logbook: under 2:00 is not a workout
const SEEN_KEY = (id) => 'seen/' + id;

const RUN = new Set(['Run', 'TrailRun', 'VirtualRun']);
const BIKE = new Set(['Ride', 'MountainBikeRide', 'GravelRide', 'EBikeRide', 'EMountainBikeRide', 'VirtualRide', 'Handcycle', 'Velomobile']);
const SKIP = new Set(['Rowing', 'VirtualRow', 'Canoeing', 'Kayaking', 'WeightTraining']);   // erg/rowing and Lifting (counts 0) are not imported
const ERG_DEVICE = /concept2|ergdata|\bpm[345]\b/i;

/** Strava sport_type (or older type) -> our Activity name, or '' to skip the activity. Unknown types are Other. */
export function mapActivity(a) {
  const t = String((a && (a.sport_type || a.type)) || '');
  if (!t || SKIP.has(t)) return '';
  if (RUN.has(t)) return 'Run';
  if (BIKE.has(t)) return 'Bike';
  if (t === 'Swim') return 'Swim';
  if (t === 'Elliptical') return 'Elliptical';
  if (t === 'StairStepper') return 'Stair stepper';
  return 'Other';
}

/** Strava activity -> the payload the Sheet expects, or { skip: reason }. start_date_local reads like 2026-12-03T06:15:00Z (her local time). */
export function normalizeActivity(a) {
  if (!a || !a.id) return { skip: 'no id' };
  const activity = mapActivity(a);
  if (!activity) return { skip: 'not imported: ' + (a.sport_type || a.type) };
  if (ERG_DEVICE.test(String(a.device_name || '')) || ERG_DEVICE.test(String(a.external_id || ''))) return { skip: 'recorded by a Concept2 monitor' };
  const m = String(a.start_date_local || '').match(/^(\d{4}-\d{2}-\d{2})T(\d{1,2}):(\d{2})/);
  if (!m) return { skip: 'no start time' };
  const timeS = Number(a.moving_time) || Number(a.elapsed_time) || 0;
  if (!(timeS >= MIN_SECONDS)) return { skip: 'under 2 minutes' };
  const hr = Number(a.average_heartrate);
  const name = String(a.name || '').trim().slice(0, 80);
  return {
    id: String(a.id), activity, localDate: m[1], localTime: Number(m[2]) + ':' + m[3],
    name, timeS: Math.round(timeS), distanceM: Number.isFinite(Number(a.distance)) ? Math.round(Number(a.distance)) : '',
    hrAvg: a.has_heartrate !== false && hr > 0 ? Math.round(hr) : '', manual: !!a.manual, trainer: !!a.trainer,
    sportType: String(a.sport_type || a.type || '')
  };
}

// ---- calls -------------------------------------------------------------------

/** GET a Strava API path with her token. Returns { status, data, usage } where usage is the read-limit headers (15-minute and daily use and limit). */
export async function stravaGet(fetchImpl, access, path) {
  const res = await fetchImpl(STRAVA + '/api/v3/' + path, { headers: { authorization: 'Bearer ' + access, accept: 'application/json' } });
  const data = res.status === 200 ? await res.json().catch(() => null) : null;
  const num = (h) => String(res.headers && res.headers.get ? res.headers.get(h) || '' : '').split(',').map((x) => Number(x));
  return { status: res.status, data, usage: { used: num('x-readratelimit-usage'), limit: num('x-readratelimit-limit') } };
}

export const fetchActivity = (fetchImpl, access, id) => stravaGet(fetchImpl, access, 'activities/' + encodeURIComponent(id));
export const listRecent = (fetchImpl, access, afterSec) => stravaGet(fetchImpl, access, 'athlete/activities?per_page=50&after=' + Math.floor(afterSec));

/** True when a read-limit header says this window is mostly used up (80%). */
export function nearLimit(usage) {
  if (!usage || !usage.used || !usage.limit) return false;
  return [0, 1].some((i) => usage.limit[i] > 0 && usage.used[i] / usage.limit[i] >= 0.8);
}

const fingerprint = (p) => JSON.stringify([p.activity, p.localDate, p.localTime, p.timeS, p.distanceM, p.hrAvg, p.name]);

/** Sends one activity to the Sheet unless it was already sent unchanged. Returns 'sent', 'same', 'skipped', or 'refused' (not in the pilot). */
export async function syncActivity(env, store, fetchImpl, athleteId, stravaActivity) {
  const p = normalizeActivity(stravaActivity);
  if (p.skip) return 'skipped';
  const fp = fingerprint(p);
  if ((await store.get(SEEN_KEY(p.id))) === fp) return 'same';
  const out = await callSheet(env, fetchImpl, { action: 'strava-activity', athleteId, activity: p });
  if (out && out.status === 'refused') return 'refused';
  await store.set(SEEN_KEY(p.id), fp);
  return out && out.status === 'skipped' ? 'skipped' : 'sent';
}

/**
 * One webhook event. Athlete deauthorized -> disconnect her. Activity created or updated -> fetch it and sync.
 * Activity deleted -> tell the Sheet, which removes the Strava entry (Strava's API policy asks that deletions follow).
 */
export async function handleWebhook(env, store, fetchImpl, body) {
  const b = body && typeof body === 'object' ? body : {};
  const owner = b.owner_id === undefined || b.owner_id === null ? '' : String(b.owner_id);
  if (!owner) return { status: 'ignored' };
  const athleteId = await athleteForStravaUser(store, owner);
  if (!athleteId) return { status: 'unknown user' };
  if (b.object_type === 'athlete') {
    if (b.updates && String(b.updates.authorized) === 'false') { await disconnect(env, store, athleteId); return { status: 'disconnected' }; }
    return { status: 'ignored' };
  }
  if (b.object_type !== 'activity' || b.object_id === undefined || b.object_id === null) return { status: 'ignored' };
  const id = String(b.object_id);
  if (b.aspect_type === 'delete') {
    await callSheet(env, fetchImpl, { action: 'strava-activity', athleteId, activity: { id, deleted: true } });
    await store.delete(SEEN_KEY(id));
    return { status: 'deleted' };
  }
  const access = await accessTokenFor(env, store, fetchImpl, athleteId);
  if (!access) return { status: 'no token' };
  const got = await fetchActivity(fetchImpl, access, id);
  if (got.status === 404) return { status: 'gone' };
  if (got.status !== 200 || !got.data) return { status: got.status === 429 ? 'rate limited' : 'fetch failed' };
  return { status: await syncActivity(env, store, fetchImpl, athleteId, got.data), event: b.aspect_type };
}

/**
 * One athlete's last few days of activities. The poll is only a safety net behind the webhook, so it is hourly and skips
 * itself when a read-limit window is mostly used. Returns counts, with failed: 1 if her token or Strava didn't answer,
 * and limited: true when it stopped for the rate limit.
 */
export async function syncAthlete(env, store, fetchImpl, athleteId, { now = Date.now(), days = 3 } = {}) {
  const out = { sent: 0, same: 0, skipped: 0, refused: 0, failed: 0, limited: false };
  try {
    const access = await accessTokenFor(env, store, fetchImpl, athleteId, now);
    if (!access) { out.failed++; return out; }
    const list = await listRecent(fetchImpl, access, (now - days * 86400000) / 1000);
    if (list.status === 429 || nearLimit(list.usage)) out.limited = true;
    if (list.status !== 200 || !Array.isArray(list.data)) { if (list.status !== 429) out.failed++; return out; }
    for (const a of list.data) {
      try { out[await syncActivity(env, store, fetchImpl, athleteId, a)]++; } catch (err) { out.failed++; console.error('strava sync failed:', err.message); }
    }
  } catch (err) {
    out.failed++;
    console.error('strava sync failed for one athlete:', err.message);
  }
  return out;
}

/** Hours (0-23) in America/New_York, so the poll sleeps overnight and spares the daily read limit. */
export function easternHour(now = Date.now()) {
  return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).format(new Date(now)));
}

export const POLL_FIRST_HOUR = 5;    // 5 AM through 11 PM Eastern
export const POLL_LAST_HOUR = 23;

/** The hourly backup poll across every connected athlete. Stops early if Strava says a read limit is close. */
export async function pollAll(env, store, fetchImpl, { now = Date.now(), days = 3 } = {}) {
  const hour = easternHour(now);
  const out = { athletes: 0, checked: 0, sent: 0, same: 0, skipped: 0, refused: 0, failed: 0, stoppedForLimit: false, asleep: false };
  if (hour < POLL_FIRST_HOUR || hour > POLL_LAST_HOUR) { out.asleep = true; return out; }
  const ids = (await store.list('conn/')).map((k) => k.slice(5)).sort();
  out.athletes = ids.length;
  for (const id of ids) {
    const one = await syncAthlete(env, store, fetchImpl, id, { now, days });
    out.checked++;
    for (const k of ['sent', 'same', 'skipped', 'refused', 'failed']) out[k] += one[k];
    if (one.limited) { out.stoppedForLimit = true; break; }
  }
  return out;
}
