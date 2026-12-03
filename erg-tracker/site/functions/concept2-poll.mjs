// Scheduled backup for the Logbook webhook: every 15 minutes, look at each connected athlete's last few days of
// results and send any the Sheet hasn't seen. The work runs in concept2-poll-background (15 minutes allowed): a
// scheduled function gets about 30 seconds, and after the Dec 2 outage each new result took several seconds at the
// Sheet, so a run only reached a few athletes and Vera's results waited for hours. If the hand-off fails, the old
// short run happens here as before.
import * as C2 from '../lib/concept2.mjs';
import { pollAll } from '../lib/logbook-sync.mjs';

export async function startPoll(envFn, fetchImpl, siteUrl) {
  const key = envFn('FEED_KEY');
  if (!siteUrl || !key) return false;
  try {
    const res = await fetchImpl(new URL('/.netlify/functions/concept2-poll-background', siteUrl).toString(), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key })
    });
    return res.status === 202 || res.ok;
  } catch (err) {
    console.error('logbook poll hand-off failed:', err.message);
    return false;
  }
}

export default async () => {
  const env = (k) => Netlify.env.get(k);
  if (!C2.configured(env)) return;
  if (await startPoll(env, fetch, env('URL'))) { console.log('logbook poll: started in the background'); return; }
  try {
    const store = await C2.defaultStore();
    if (!store) return;
    console.log('logbook poll:', JSON.stringify(await pollAll(env, store, fetch)));
  } catch (err) {
    console.error('logbook poll failed:', err.message);
  }
};

export const config = { schedule: '*/15 * * * *' };
