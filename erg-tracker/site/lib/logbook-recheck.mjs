// One-off read-only recheck (David, 2026-12-05): which single 1:00 rower pieces on a day did the Logbook sync skip?
// Lists each connected athlete's results for that day from Concept2 and returns only the ones that are one piece of
// about 1:00. Writes nothing to the Sheet or the store (a token refresh is the one normal side effect).
import { accessTokenFor } from './concept2.mjs';
import { listRecent } from './logbook-sync.mjs';

export const RECHECK_CHUNK = 10;   // athletes asked at once

/** True for a Logbook list result that is one rower piece of 59 to 61 s. Pure. */
export function isOneMinutePiece(r) {
  const s = Number(r && r.time) / 10;
  const ivs = r && r.workout && Array.isArray(r.workout.intervals) ? r.workout.intervals.length : 0;
  return !!r && r.type === 'rower' && s >= 59 && s <= 61 && ivs <= 1;
}

/** { day, athletes, checked, failed, found: [{athleteId, resultId, time, meters, title}] } for one day (yyyy-mm-dd). */
export async function recheckOneMinute(env, store, fetchImpl, day, { now = Date.now() } = {}) {
  const ids = (await store.list('conn/')).map((k) => k.slice(5)).sort();
  const out = { day, athletes: ids.length, checked: 0, failed: 0, found: [] };
  const from = new Date(Date.parse(day + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  for (let i = 0; i < ids.length; i += RECHECK_CHUNK) {
    await Promise.all(ids.slice(i, i + RECHECK_CHUNK).map(async (id) => {
      try {
        const access = await accessTokenFor(env, store, fetchImpl, id, now);
        const list = access ? await listRecent(fetchImpl, access, from) : null;
        if (!list || list.status !== 200 || !Array.isArray(list.data)) { out.failed++; return; }
        out.checked++;
        for (const r of list.data) {
          if (String(r.date || '').slice(0, 10) !== day || !isOneMinutePiece(r)) continue;
          out.found.push({ athleteId: id, resultId: r.id, time: String(r.date).slice(11, 16), meters: Number(r.distance) || 0, title: String(r.comments || r.workout_type || '') });
        }
      } catch (err) { out.failed++; console.error('logbook recheck failed:', err.message); }
    }));
  }
  out.found.sort((a, b) => a.athleteId.localeCompare(b.athleteId));
  return out;
}
