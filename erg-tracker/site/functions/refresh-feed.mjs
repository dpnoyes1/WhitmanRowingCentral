// Scheduled function: checks every minute; copies the Sheet's feed only when a save marked the copy out of date
// or it is 5 minutes old (so an idle day costs the same as before). Copies the Sheet's feed into Netlify Blobs
// so no page load waits on Apps Script (see lib/feed.mjs). Runs on the
// published production deploy only.
import { refreshIfDue } from '../lib/feed.mjs';

export default async () => {
  try {
    const r = await refreshIfDue((k) => Netlify.env.get(k));
    if (r) console.log('feed refreshed:', JSON.stringify(r));
  } catch (err) {
    console.error('feed refresh failed:', err.message);
  }
};

export const config = { schedule: '* * * * *' };
