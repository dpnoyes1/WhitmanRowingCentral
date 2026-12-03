// Strava connection (pilot, David 2026-12-03). Each athlete in the pilot connects her own Strava account once; tokens are
// kept encrypted in Netlify Blobs (its own store, "strava"), never in the repo or the Sheet. Read-only: scope
// activity:read. Same shape as the Concept2 Logbook connection (lib/concept2.mjs), whose seal and signed-state helpers
// are reused with STRAVA_TOKEN_KEY in place of CONCEPT2_TOKEN_KEY.
//
// Env (Netlify only): STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_TOKEN_KEY (random 64 hex characters),
// STRAVA_VERIFY_TOKEN (any random text, echoed back by the webhook handshake), optional STRAVA_REDIRECT_URI and
// STRAVA_MAX_ATHLETES (default 10, the cap Strava allows before its review).
import * as C2 from './concept2.mjs';

export const STRAVA = 'https://www.strava.com';
export const SCOPE = 'activity:read';
export const CALLBACK_PATH = '/.netlify/functions/strava-callback';   // set as the app's callback domain/URL at Strava
export const MAX_ATHLETES = 10;
const REFRESH_MARGIN_MS = 10 * 60 * 1000;   // Strava access tokens last 6 hours
const STORE = 'strava';

export function configured(env) {
  return !!(env('STRAVA_CLIENT_ID') && env('STRAVA_CLIENT_SECRET') && env('STRAVA_TOKEN_KEY'));
}

/** The shared seal/state helpers read CONCEPT2_TOKEN_KEY; give them the Strava key under that name. */
const keyed = (env) => (k) => (k === 'CONCEPT2_TOKEN_KEY' ? env('STRAVA_TOKEN_KEY') : env(k));

export const seal = (env, obj) => C2.seal(keyed(env), obj);
export const unseal = (env, text) => C2.unseal(keyed(env), text);
export const makeState = (env, athleteId, now) => C2.makeState(keyed(env), athleteId, now);
export const readState = (env, state, now) => C2.readState(keyed(env), state, now);

export function redirectUri(env, req) {
  return env('STRAVA_REDIRECT_URI') || new URL(req.url).origin + CALLBACK_PATH;
}

export function maxAthletes(env) {
  const n = Number(env('STRAVA_MAX_ATHLETES'));
  return Number.isInteger(n) && n > 0 ? n : MAX_ATHLETES;
}

export function authorizeUrl(env, req, state) {
  const q = new URLSearchParams({
    client_id: env('STRAVA_CLIENT_ID'), response_type: 'code', redirect_uri: redirectUri(env, req),
    approval_prompt: 'auto', scope: SCOPE, state
  });
  return STRAVA + '/oauth/authorize?' + q;
}

// ---- Strava calls ------------------------------------------------------------

async function tokenRequest(env, fetchImpl, params) {
  const res = await fetchImpl(STRAVA + '/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ client_id: env('STRAVA_CLIENT_ID'), client_secret: env('STRAVA_CLIENT_SECRET'), ...params })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error('Strava token request failed (' + res.status + ')');
  const a = body.athlete && typeof body.athlete === 'object' ? body.athlete : null;
  return {
    access: body.access_token, refresh: body.refresh_token || '',
    expiresAt: (Number(body.expires_at) || Math.floor(Date.now() / 1000) + 21600) * 1000,
    athlete: a && a.id ? { id: String(a.id), name: [a.firstname, a.lastname].filter(Boolean).join(' '), username: String(a.username || '') } : null
  };
}

export const exchangeCode = (env, fetchImpl, code) => tokenRequest(env, fetchImpl, { grant_type: 'authorization_code', code });
export const refreshTokens = (env, fetchImpl, refresh) => tokenRequest(env, fetchImpl, { grant_type: 'refresh_token', refresh_token: refresh });

/** Tells Strava the athlete disconnected (best effort: our copy of the tokens is deleted either way). */
export async function deauthorize(fetchImpl, access) {
  try {
    await fetchImpl(STRAVA + '/oauth/deauthorize', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ access_token: access })
    });
  } catch (err) { console.error('strava deauthorize failed:', err.message); }
}

/** Thrown when a Strava account is already linked to a different athlete, or the pilot is full. */
export class AccountTaken extends Error {}
export class PilotFull extends Error {}

// ---- storage -----------------------------------------------------------------

/** Netlify Blobs store { get, set, delete, list(prefix) -> keys }, or null where Blobs isn't available. */
export async function defaultStore() {
  try {
    const { getStore } = await import('@netlify/blobs');
    const s = getStore(STORE);
    return {
      get: (k) => s.get(k),
      set: (k, v) => s.set(k, v),
      delete: (k) => s.delete(k),
      list: async (prefix) => (await s.list({ prefix })).blobs.map((b) => b.key)
    };
  } catch {
    return null;
  }
}

const tokKey = (athleteId) => 'tok/' + athleteId;
const userKey = (stravaId) => 'user/' + stravaId;
const connKey = (athleteId) => 'conn/' + athleteId;

/** Links a Strava account to an athlete. One account per athlete, one athlete per account, at most `max` athletes. */
export async function saveConnection(env, store, athleteId, tokens, ownerGone = null) {
  const user = tokens.athlete;
  if (!user) throw new Error('Strava did not say who connected');
  const owner = await store.get(userKey(user.id));
  if (owner && owner !== athleteId) {
    if (ownerGone && (await ownerGone(owner))) await disconnect(env, store, owner);
    else throw new AccountTaken('Strava account already linked to another athlete');
  }
  const linked = (await store.list('conn/')).map((k) => k.slice(5));
  if (!linked.includes(athleteId) && linked.length >= maxAthletes(env)) throw new PilotFull('Strava pilot is full');
  const old = unseal(env, await store.get(tokKey(athleteId)));
  if (old && old.stravaId && old.stravaId !== user.id) await store.delete(userKey(old.stravaId));
  await store.set(tokKey(athleteId), seal(env, { access: tokens.access, refresh: tokens.refresh, expiresAt: tokens.expiresAt, stravaId: user.id }));
  await store.set(userKey(user.id), athleteId);
  await store.set(connKey(athleteId), JSON.stringify({ at: new Date().toISOString(), username: user.name || user.username }));
}

/** { at, username } or null. */
export async function connectionInfo(store, athleteId) {
  const raw = await store.get(connKey(athleteId));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return { at: '', username: '' }; }
}

export const isConnected = async (store, athleteId) => !!(await store.get(connKey(athleteId)));

/** [{ id, username }] for every connected athlete (coaches only). */
export async function connectedList(store) {
  const ids = (await store.list('conn/')).map((k) => k.slice(5));
  return Promise.all(ids.map(async (id) => ({ id, username: ((await connectionInfo(store, id)) || {}).username || '' })));
}

export async function athleteForStravaUser(store, stravaId) {
  return (await store.get(userKey(stravaId))) || null;
}

export async function disconnect(env, store, athleteId, fetchImpl = null) {
  const t = unseal(env, await store.get(tokKey(athleteId)));
  if (t && fetchImpl && t.access) await deauthorize(fetchImpl, t.access);
  if (t && t.stravaId) await store.delete(userKey(t.stravaId));
  await store.delete(tokKey(athleteId));
  await store.delete(connKey(athleteId));
}

/** A usable access token for her, refreshed when near expiry; null if not connected or the refresh failed. */
export async function accessTokenFor(env, store, fetchImpl, athleteId, now = Date.now()) {
  const t = unseal(env, await store.get(tokKey(athleteId)));
  if (!t) return null;
  if (t.expiresAt - REFRESH_MARGIN_MS > now) return t.access;
  try {
    const fresh = await refreshTokens(env, fetchImpl, t.refresh);
    await store.set(tokKey(athleteId), seal(env, { access: fresh.access, refresh: fresh.refresh || t.refresh, expiresAt: fresh.expiresAt, stravaId: t.stravaId }));
    return fresh.access;
  } catch (err) {
    console.error('strava refresh failed:', err.message);
    return null;
  }
}
