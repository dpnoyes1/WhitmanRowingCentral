// Hourly backup for the Strava webhook: look at each connected athlete's last few days and send any activity the Sheet
// hasn't seen. Hourly (not every 15 minutes like Logbook) because Strava's daily read limit is small. The work runs in
// strava-poll-background; if that hand-off fails, the short run happens here.
import * as S from '../lib/strava.mjs';
import { pollAll } from '../lib/strava-sync.mjs';

export async function startPoll(envFn, fetchImpl, siteUrl) {
  const key = envFn('FEED_KEY');
  if (!siteUrl || !key) return false;
  try {
    const res = await fetchImpl(new URL('/.netlify/functions/strava-poll-background', siteUrl).toString(), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key })
    });
    return res.status === 202 || res.ok;
  } catch (err) {
    console.error('strava poll hand-off failed:', err.message);
    return false;
  }
}

export default async () => {
  const env = (k) => Netlify.env.get(k);
  if (!S.configured(env)) return;
  if (await startPoll(env, fetch, env('URL'))) { console.log('strava poll: started in the background'); return; }
  try {
    const store = await S.defaultStore();
    if (!store) return;
    console.log('strava poll:', JSON.stringify(await pollAll(env, store, fetch)));
  } catch (err) {
    console.error('strava poll failed:', err.message);
  }
};

export const config = { schedule: '5 * * * *' };
