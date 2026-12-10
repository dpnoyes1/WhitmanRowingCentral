# Team site (whitmanrowingcentral.netlify.app)

Athlete-facing pages for the erg tracker, behind a sign-in: athletes use their name and birthday, coaches the same way, then a personal password they set themselves (any coach can reset another coach's from Settings). Plain HTML/JS plus Netlify Functions. There is no framework and no build step.

```
public/      index.html, app.js, style.css (hash routes: #/team, #/week, #/boards, #/stars (coaches only, shown as GMS Rating), #/completion or #/attendance (coaches only, shown as Attendance), #/lineups (coaches only), #/balance (coaches only), #/oyo, #/athletes, #/athlete/A001, #/week/A001 and #/week/prev for coaches, #/me, #/workout/E-ID)
functions/   slack.mjs (/api/slack: the /log command and Interactivity URL, answers Slack and opens or checks the /log form), slack-background.mjs (the slow half: plan-flag buttons, saving /log, erg-screen photos via lib/slackphoto.mjs, and questions via lib/ask.mjs), concept2.mjs (/api/concept2/connect, /status, /disconnect, /pending, /confirm), concept2-webhook.mjs (/api/concept2/webhook, called by Logbook), concept2-poll.mjs (every 15 minutes, backup), concept2-callback.mjs (the registered redirect URI /.netlify/functions/concept2-callback),
             refresh-feed.mjs (every 5 minutes), login.mjs (/api/login, /api/logout), api.mjs (/api/session, /api/team, /api/athlete/:id, /api/leaderboards, /api/stars (coaches only), /api/lineups (coaches only), /api/balance (coaches only), /api/oyo, /api/week, /api/week/:id, /api/workout/:id)
lib/         concept2.mjs (Logbook OAuth, encrypted token storage in Blobs store `concept2`), logbook-sync.mjs (result -> Sheet),
             auth.mjs (password, signed cookie), feed.mjs (reads the Sheet via a shared Netlify Blobs copy),
             stats.mjs (minutes, completion, streaks, bests), views.mjs (what each page gets)
             ergscreen.mjs, ergchecks.mjs (photo reader and its checks), slackphoto.mjs (the Slack photo flow), photocopy.mjs (shrinks the kept photo to ~150 KB with sharp, metadata gone); /api/photo/:id hands the kept copy to its owner or a coach
             ask.mjs (ErgBot questions: who is asking, the model picks a lookup, limits and the question log, Blobs store `ergbot-ask`), asklookups.mjs (the lookups and their replies, who may use each), askfree.mjs (step 2: written answers for coaches from the data, with the number check)
netlify.toml short links: /logworkout goes to the Google Form, /guide to the logging guide (a Google Doc).
             Both are linked from the sign-in page, the menu and the Today card.
scripts/     dummy-feed.js: the feed built from the dummy data, for local work and tests
tests/       run.mjs: `node erg-tracker/site/tests/run.mjs`
```

## How data flows

1. The Sheet's Apps Script publishes a private web app (`apps-script/Feed.gs`). It only answers a POST that carries the feed key.
2. `functions/refresh-feed.mjs` runs every 5 minutes on the live site and saves the feed to Netlify Blobs (store `feed`, key `latest`; `@netlify/blobs` in the root `package.json`). `lib/feed.mjs` serves that copy, keeps it in memory for a minute, and asks the Sheet directly only when the copy is missing or over 15 minutes old. If the Sheet is down, the last copy (up to a day old) is shown with a stale note. Visitors who arrive while one Sheet call is under way share that call.
3. `lib/views.mjs` shapes it for each page. Multipliers, OYO goals and completion are applied here, when the data is read.

The feed never sends weight, birthday dates, coach notes, Slack IDs or Roster notes. For sign-in it sends one keyed code per athlete (`logins`), which never leaves the server. GMS % and stars are worked out in the Sheet; each athlete's GMS % and stars go only to her own page and to coaches.

## Environment variables (Netlify, never in the repo)

| Name | What |
|---|---|
| `FEED_KEY` | The key from **Erg Tracker > Site feed key** in the Sheet. Mark it as secret. |
| `ADMIN_COACH` | The admin's full name (not a secret), e.g. `David Noyes`. Only the admin adds, resets or removes coaches, from Settings > Coaches. Leave it unset to keep the older Sheet-based coach list. |
| `FEED_URL` | The Apps Script web app URL (ends in `/exec`). |
| `COACH_PASSWORD` | For the coach view later. Not used yet. |
| `CONCEPT2_CLIENT_ID` | Concept2 Logbook app client ID (read-only app, scope `user:read,results:read`). |
| `CONCEPT2_CLIENT_SECRET` | Logbook app secret. Mark as secret. |
| `ERGBOT_ANTHROPIC_API_KEY` | ErgBot questions' own Anthropic API key, with a $10 monthly spend limit set in the Anthropic Console, so questions never stop the photo reader. Falls back to `ANTHROPIC_API_KEY` when unset. Mark as secret. |
| `SLACK_COACH_CHANNEL` | Channel ID of #ergbot-coaches (not a secret). @ErgBot answers there; anywhere else it says "Ask me in a DM". The 80% budget note goes there. The plan check's alerts are posted and rewritten there through `/api/coach-alert` (2026-12-02); without it they fall back to the webhook and can't be updated in place. |
| `ERGBOT_ATHLETE_QUESTIONS` | `on` lets athletes ask ErgBot questions (their own numbers, the boards, team averages of 4+). Anything else: coaches only. |
| `ERGBOT_MONTHLY_CAP_USD` | Optional. Questions pause for the month at this spend. Default 10. |
| `ERGBOT_ASK_MODEL` | Optional. The model that picks the lookup. Default `claude-haiku-5-5`. |
| `ERGBOT_FREE_ANSWERS` | Optional. `off` stops written answers (step 2) for coaches; on by default. |
| `ERGBOT_FREE_MODEL` | Optional. The model that writes those answers. Default `claude-sonnet-5-5`. |
| `CONCEPT2_TOKEN_KEY` | 64 random hex characters (`openssl rand -hex 32`). Encrypts the athletes' stored Logbook tokens; changing it disconnects everyone. Mark as secret. |
| `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | Strava API app (strava.com/settings/api; callback domain `whitmanrowingcentral.netlify.app`). Read-only scope `activity:read`. The site uses Strava's official Connect with Strava button and Powered by Strava logo (site/public/icons/strava-*.svg); keep them unaltered (developers.strava.com/guidelines). Mark the secret as secret. |
| `STRAVA_TOKEN_KEY` | 64 random hex characters. Encrypts stored Strava tokens; changing it disconnects everyone. Mark as secret. |
| `STRAVA_VERIFY_TOKEN` | Any random text; Strava sends it back when the webhook subscription is created. |
| `STRAVA_SUBSCRIPTION_ID` | Optional. The id Strava returns for the subscription; events from any other subscription are ignored. |
| `STRAVA_MAX_ATHLETES` | Optional. Default 10, the limit before Strava's review. |

## One-time setup

### A. Publish the feed from the Sheet

1. Get the latest scripts into the Sheet (clasp push, or paste `Feed.gs`, `Setup.gs` and `appsscript.json`).
2. Reload the Sheet and click **Erg Tracker > Site feed key**. Copy the key it shows.
3. In the Apps Script editor, click **Deploy > New deployment**. Next to "Select type", click the gear and choose **Web app**.
   - Description: `Team site feed`
   - Execute as: **Me**
   - Who has access: **Anyone**
4. Click **Deploy** and authorize if asked. Copy the **Web app URL**.

"Anyone" only means Google doesn't ask the caller to sign in. Without the key, the feed returns nothing.

When `Feed.gs` (or anything it uses) changes later, update the same deployment so the URL stays the same: **Deploy > Manage deployments**, then the pencil, then **Version: New version**, then **Deploy**.

### B. Netlify

1. Open the project at <https://app.netlify.com/projects/whitmanrowingcentral>.
2. Go to **Project configuration > Build & deploy > Continuous deployment**, click **Link repository**, and pick GitHub, then `dpnoyes1/WhitmanRowingCentral`, branch `main`. Leave the build fields as Netlify fills them from `netlify.toml`.
3. Go to **Project configuration > Environment variables > Add a variable**, and add `FEED_KEY` (tick "Contains secret values") and `FEED_URL`.
   - Secret variables start with a Production value only. Also fill in **Deploy Previews**, or the preview sign-in says "The site is not set up yet".
   - `FEED_KEY` is the 64-character key (digits and a-f) from the Sheet, not Netlify's gray "somevalue" placeholder.
4. Go to **Deploys > Trigger deploy > Deploy project**. New env values only take effect on the next deploy.

Deploy previews (one per pull request) are behind a Netlify login, so only coaches with Netlify access can open them. The live site needs a sign-in.

## Local check

`node erg-tracker/tests/run.js && node erg-tracker/site/tests/run.mjs` runs both test suites. Netlify runs them as the build command, so a failing test stops a deploy.

## Health check

`functions/health.mjs` answers `POST /api/health` with `{"key": FEED_KEY}`: whether the env vars are set, the feed loads and is fresh, and athletes have sign-in codes (counts and times only). Without the key it says nothing. The Sheet calls it every hour (`apps-script/Ops.gs`) and alerts the head coach when something breaks; see `docs/SETUP.md` Part C.
