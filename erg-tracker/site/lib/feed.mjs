// Reads the Sheet's private feed (Apps Script web app, see apps-script/Feed.gs).
// Building the feed takes Apps Script several seconds, so visitors should never
// wait on it (David, 2026-10-23): a scheduled function (refresh-feed.mjs)
// fetches it into one shared copy (when a save marks it out of date, or every 5 minutes) in Netlify Blobs, and every
// function instance reads that copy, keeping it in memory for 10 seconds.
// If the shared copy is missing or old, the Sheet is asked directly; if the
// Sheet is slow or down, the last good copy is served for up to a day and
// marked stale.

export const FEED_TTL_MS = 10 * 1000;            // in-memory, per instance (short so a refresh after a save reaches every instance quickly)
export const SHARED_FRESH_MS = 15 * 60 * 1000;   // shared copy counts as current
const STALE_LIMIT_MS = 24 * 60 * 60 * 1000;
const BLOB_STORE = 'feed', BLOB_KEY = 'latest', DIRTY_KEY = 'dirty-at';
export const WRITE_GAP_MS = 10 * 1000;           // at most one save-triggered Sheet read per this long
export const SCHEDULE_MAX_AGE_MS = 5 * 60 * 1000; // idle: the scheduled check still refreshes this often

// Sheet actions that change what the feed shows (David, 2026-11-30: quicker refresh after a workout or Publish).
export const FEED_WRITE_ACTIONS = new Set(['workout-save', 'workout-unsave', 'site-log', 'slack-log', 'slack-photo', 'logbook-result', 'strava-activity',
  'logbook-confirm', 'logbook-accept-due', 'slack-logbook-confirm', 'attendance-mark', 'settings-save', 'plan-flag-action']);
let cache = null;   // { data, at }
let inflight = null;   // the load already under way, so a crowd of visitors shares one Sheet call (QA 2026-11-03)

export function clearFeedCache() {
  cache = null;
  inflight = null;
}

/** The shared copy in Netlify Blobs: { get(), set(entry) }, or null where Blobs isn't available (tests, local dev). */
async function defaultShared() {
  try {
    const { getStore } = await import('@netlify/blobs');
    const store = getStore(BLOB_STORE);
    return {
      get: () => store.get(BLOB_KEY, { type: 'json' }),
      set: (entry) => store.setJSON(BLOB_KEY, entry),
      // "Something changed in the Sheet at this time" (see refreshAfterWrite).
      getDirty: async () => Number(await store.get(DIRTY_KEY, { type: 'text' })) || 0,
      setDirty: (at) => store.set(DIRTY_KEY, String(at))
    };
  } catch {
    return null;
  }
}

/** Asks the Sheet for the feed. Several seconds; throws on any problem. */
async function fetchSheet(env, fetchImpl) {
  const url = env('FEED_URL'), key = env('FEED_KEY');
  if (!url || !key) throw new Error('FEED_URL and FEED_KEY must be set in Netlify');
  // Apps Script answers a POST with a redirect to the result; fetch follows it.
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ key }),
    redirect: 'follow'
  });
  if (!res.ok) throw new Error('feed HTTP ' + res.status);
  const data = await res.json();
  if (data.error) throw new Error('feed said: ' + data.error);
  if (!Array.isArray(data.athletes)) throw new Error('feed has no athletes');
  return data;
}

/**
 * The feed for a request: memory, then the shared copy, then the Sheet.
 * deps: { fetchImpl, now, shared } (shared: null turns the shared copy off).
 */
export async function getFeed(env, deps = {}) {
  const { now = Date.now() } = deps;
  if (cache && now - cache.at < FEED_TTL_MS) return { data: cache.data, stale: false };
  // Requests that arrive while one is already loading wait for that answer instead of each asking Apps Script.
  if (inflight) return inflight;
  const run = loadFeed(env, deps).finally(() => { if (inflight === run) inflight = null; });
  inflight = run;
  return run;
}

async function loadFeed(env, { fetchImpl = fetch, now = Date.now(), shared } = {}) {
  const store = shared === undefined ? await defaultShared() : shared;
  const copy = store ? await store.get().catch(() => null) : null;
  if (copy && copy.data && now - copy.at < SHARED_FRESH_MS) {
    cache = { data: copy.data, at: now };
    return { data: copy.data, stale: false };
  }
  try {
    const data = await fetchSheet(env, fetchImpl);
    cache = { data, at: now };
    if (store) await store.set({ at: now, data }).catch((err) => console.error('feed copy not saved:', err.message));
    return { data, stale: false };
  } catch (err) {
    const last = [cache, copy].filter((x) => x && x.data && now - x.at < STALE_LIMIT_MS).sort((x, y) => y.at - x.at)[0];
    if (last) return { data: last.data, stale: true };
    throw err;
  }
}

/** Scheduled every 5 minutes: fetch the Sheet's feed into the shared copy. */
export async function refreshFeed(env, { fetchImpl = fetch, now = Date.now(), shared } = {}) {
  const store = shared === undefined ? await defaultShared() : shared;
  if (!store) throw new Error('Netlify Blobs is not available');
  const data = await fetchSheet(env, fetchImpl);
  await store.set({ at: now, data });
  cache = { data, at: now };
  return { athletes: data.athletes.length, generatedAt: data.generatedAt };
}

/**
 * Called after a save that changes the feed. Marks the shared copy as out of date, then refreshes it right
 * away unless it was refreshed in the last WRITE_GAP_MS (a burst of saves shares one Apps Script run; the
 * every-minute check below picks up whatever was skipped). Never throws: the save itself already worked.
 */
export async function refreshAfterWrite(env, { fetchImpl = fetch, now = Date.now(), shared, gapMs = WRITE_GAP_MS } = {}) {
  try {
    const store = shared === undefined ? await defaultShared() : shared;
    if (!store || !store.setDirty) return 'off';
    await store.setDirty(now);
    const copy = await store.get().catch(() => null);
    if (copy && now - copy.at < gapMs) return 'later';
    await refreshFeed(env, { fetchImpl, now, shared: store });
    return 'refreshed';
  } catch (err) {
    console.error('refresh after save failed:', err.message);
    return 'failed';
  }
}

/** The every-minute check: refresh when a save marked the copy out of date, or when it is 5 minutes old. */
export async function refreshIfDue(env, { fetchImpl = fetch, now = Date.now(), shared, maxAgeMs = SCHEDULE_MAX_AGE_MS } = {}) {
  const store = shared === undefined ? await defaultShared() : shared;
  if (!store) throw new Error('Netlify Blobs is not available');
  const copy = await store.get().catch(() => null);
  const dirtyAt = store.getDirty ? await store.getDirty().catch(() => 0) : 0;
  if (copy && copy.data && now - copy.at < maxAgeMs && !(dirtyAt > copy.at)) return null;
  return refreshFeed(env, { fetchImpl, now, shared: store });
}
