# Whitman Erg Tracker

Training tracker for the Whitman girls rowing squad (pilot; boys and Pyle MS out of scope). Athletes log erg and on-your-own (OYO) work; the tool turns it into weighted training minutes, benchmark PRs, Gold Medal Standard (GMS) %, stars and attendance. Owner: David Noyes (Head Coach). Coaches: David, Forrest, Greta. David prefers clarifying questions before building.

**Where details live (not auto-loaded):** `docs/rules-detail.md` has the full current rules by area (read the section before changing it); `docs/history.md` has dates, PR notes and reasons (grep by function name or date); `docs/sheet-schema.md` has columns; `docs/SETUP.md` has setup. When you add a rule, put one line here and the detail in `rules-detail.md`.

## Stack

- **Google Sheet** is the database; **Apps Script** (bound to the Sheet, source `apps-script/`) builds tabs, converts submissions, runs ErgBot/Logbook writes. The Google Form is no longer used by athletes (`/logworkout` still redirects).
- **Netlify site** `whitmanrowingcentral.netlify.app` (`site/`, see `site/README.md`). Functions read the Sheet through a private Apps Script web app feed (`apps-script/Feed.gs`, POST with `FEED_KEY`). A scheduled function copies the feed into Netlify Blobs every 5 minutes, so pages never wait on Apps Script.
- Secrets (FEED_KEY, Concept2, Slack) live in Netlify env vars only. Never commit them. No Claude artifacts for athlete-facing views (claude.ai is 18+). Athletes never get the Sheet.
- Sign-in: athletes name + password (birthday works once, then they set a 6+ character password; `lib/coachpw.mjs`). Coaches are added by the admin (`ADMIN_COACH` env, David) from Settings > Coaches, temp password forced to change. `liveSession()` in `lib/auth.mjs` re-checks every request. Sessions last 365 days.

## Rules that must never break

1. **Times are stored as seconds** (2:13.5 -> 133.5). Format only for display (`parseTime`/`formatTime`, `apps-script/Time.gs`).
2. **Store raw data, apply rules at display** (multipliers, GMS constants, OYO goals, star bands, validity checks), so retuning Settings recalculates history.
3. **Weight is coach-only.** Weights tab (hidden) only; never on a page athletes see, never in the feed, never phrased as a way to earn stars. A test fails if any athlete-facing text mentions weight. Birthday is coach-only too.
4. **Speed, not weight. Consistency and improvement, not just the fastest.**
5. Column headers in `apps-script/Config.gs` are the contract with the site: add at the end, never rename or reorder without updating every reader. Form question titles in `Q` are how answers are found.
6. The feed sends no weight, birthday, coach notes, Slack IDs, Roster notes or HR (tests check).
7. Neutral wording in site/ErgBot/Slack text (see `REVIEW.md`). The club is unaffiliated, not a school.
8. Dummy data only in tests (IDs A901+, clearly fake). No athlete data in the repo.


## Rules in brief (full text: `docs/rules-detail.md`)

- **Sheet tabs**: Roster, Entries, Intervals, Benchmarks, Weights (hidden), Practices, Settings, Change log, Workouts, Schedule, Squad history, Races, Logbook raw (hidden). Settings are edited on the site (`apps-script/SettingsPage.gs`). Roster: stable Athlete ID, `Active = No` keeps history, Alum only on All Time boards, Coxswain is not a rower. School year rolls July 1. Entries: one row per session; Status `Full`/`Modified`/`Missed`/`Out`, shown Completed/Modified/Missed. Every manual edit and automatic marking goes in Change log. -> "Sheet tabs"
- **Scoring**: training minutes = work + warm/cool (only on erg, split faster than 3:00); activity weights and heart-rate weighting in Settings; steady state = Aerobic; OYO Standard in Settings (Elite x2, Overreaching 150%+); benchmarks 100m, 500m, 2000m, 20', 1', 30r20; a test always has "test" in its title; GMS in `Gms.gs`; stars 1-5 from Settings, only 2k and 20' earn them; team GMS averages only; targets are % of the athlete's own season-best watts (`Plan.gs`), Threshold is two zones. -> "Scoring and weighting"
- **Attendance and plan check** (`PlanFlags.gs`): no published workout, no absence; any log in the practice window is Completed by default; the check never changes Status itself, it flags "Auto Modified" and posts one #ergbot-coaches message per athlete and day with buttons, rewritten in place when the day changes (`/api/coach-alert`); different-shape flags wait for the practice window to end; no alert once a coach decided the day; unanswered flags close as Completed after 7 days; only a coach marks Modified/Missed; whole-day judging with a settle wait; Open workouts judged once after the day ends; extras over 15:00 become OYO. -> "Attendance and plan check"
- **Logging paths**: Concept2 Logbook sync (3-day window, `logbook-sync.mjs`), Strava pilot for runs and other non-erg workouts (Roster Strava column = Yes, max 10, `strava-sync.mjs`; counts at once, never erg), ErgBot photos in Slack DMs (one-tap saves, "Save this photo for X?", busy-Sheet retries, resend guard via `photoSameReading_`), site Log activity is non-erg only. Duplicates across sources (Logbook, Strava, screenshots, later Garmin/Coros) are matched in `CrossSource.gs`, most direct source wins (Logbook > Garmin/Coros > Strava > screenshot). Athlete ErgBot messages: Saved confirmations only (`athlete.incomplete_msgs` off). -> "Logging paths"
- **Team site**: side nav, dark default, athletes never see another's GMS %, stars, insights or weight, no sideways scrolling on athlete pages (coach-only wide tables in `site/tests/browser/known-scroll.json`; new ones need David's go), new public files go in `sw.js` SHELL and bump `CACHE`. Alerts and backups in `Ops.gs`. -> "Team site"
- **Out of scope**: wellness check-ins, menstrual tracking, visible weight, XBoat, excused/unexcused attendance, RPE questions, Apple Health sync, a multi-row Log activity form.

## Working in this repo

- **Verify before every commit**: `node erg-tracker/tests/run.js && node erg-tracker/site/tests/run.mjs` (run `npm install` once). If you changed `site/public/` pages or CSS also `node erg-tracker/site/tests/browser/run.mjs`. Keep new Apps Script logic in pure functions with a test in `tests/run.js` (Sheet/Form/Slack calls have no automated check).
- **One open PR**: if any PR is unmerged, new fixes go on its branch. Merge only on David's go. Batch a session's work into one PR (every merge is a Netlify build; deploy previews are off; `netlify.toml` skips builds when nothing under `erg-tracker/site/` changed).
- **Apps Script pushes**: Apps Script deploys automatically on merge to main via a GitHub Action. **Never `clasp deploy`** (new deployment); only `update-deployment` of the "Team site feed" version, and only after David's clear go in any thread (applies to Apps Script only, not the Netlify deploy). Before any manual push check the branch contains main (`git merge-base --is-ancestor origin/main HEAD`). After changing `Feed.gs` or anything it calls the web app needs a new version.
- Changes that add Sheet columns or dropdown values need **Erg Tracker > Set up Sheet and Form** after the merge; say so in the PR. If the site calls a new Sheet action, Apps Script must be pushed before the site PR merges.
- Local preview tool: `plans/local-preview-how-to.md`. Dummy data: `apps-script/Dummy.gs` (menu Load/Clear dummy data; IDs A901+, `DUMMY` marks).
- Three failed attempts at the same failure: stop and ask David. Never skip or loosen a test to get green.
