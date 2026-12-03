# Sheet schema

Source of truth is `HEADERS` in `apps-script/Config.gs`. Times are seconds (`… s`), distances are meters (`… m`).

## Roster
| Column | Notes |
|---|---|
| Athlete ID | A001… auto-assigned, never reused |
| Name | Must be unique; this is what the Form shows |
| Slack member ID | For phase 2 group DMs |
| Squad | Varsity / Novice / Alum. Alum (explicit, set by hand) appears only on the All Time boards: no plan, averages, team GMS, cards or season boards |
| Role | Rower / Coxswain (coxswains only in "Entered by") |
| Active | Yes / No |
| Notes | |
| Birthday | Typed by coaches. Coach-only, never on the team site |
| Grad year | Typed by coaches, e.g. 2029 |
| Age group | Calculated: U15 / U16 / U17 / U19 by age on Jan 1 of this year. Don't type here |
| School year | Calculated: 7th-12th or Graduated, rolls over July 1. Don't type here |
| Strava | Type Yes to put the athlete in the Strava pilot (added 2026-12-03). Only these athletes see Connect Strava; at most 10 at a time (Strava's limit before its review) |

## Entries (one row per session)
Entry ID, Submitted at, Date, Athlete ID, Athlete, Entered by, Session type (Practice / OYO / Make-up), Make-up for date, Status (Full / Modified / Out; practice and make-up only), Activity, Warmup s, Work s, Rest s, Cooldown s, Work m, Rest m, Main set, Zone (Aerobic / Threshold / Anaerobic), RPE (1-10), Avg HR, Drag factor, Intervals (count), Coach note, Source (Form / Slack / Logbook / Site / Strava), Review status (blank, Rejected, or Pending... for a Logbook session waiting for the athlete; Pending rows are left out of the site feed), Response ID ("logbook:<result id>" for Logbook rows, "strava:<activity id>" for Strava rows; the dedupe key), Benchmark ID (set when the session was a benchmark test), Warmup m, Cooldown m (optional meters; blank if not known; added 2026-10-25), Photo link (Drive link to the ~150 KB copy of the erg-screen photo behind the entry; blank when none; added 2026-10-28; coach-only, the feed says only whether one exists). Then, from the Concept2 Logbook API (added 2026-11-11, blank for Form and Slack rows): Calories, Stroke count, HR min, HR max, HR ending, HR rest, HR recovery (the average goes in Avg HR), Logbook type (workout_type), Logbook source, Verified, Ranked, Timezone, Date UTC, Privacy, Logbook comments, Rest s total, Rest m total, Splits JSON (splits of a non-interval workout), Targets JSON. Logbook's weight class is NOT a column (rule 3); it stays only in the hidden Logbook raw tab.

Work s / Rest s / Work m / Rest m are sums of the Intervals rows, stored for convenience. Weighted minutes are never stored. Rest is stored but never counts toward minutes or total meters.

## Intervals
Entry ID, Interval #, Work s, Work m, Avg rate, Rest s, Rest m, then from Logbook (2026-11-11): Calories, Watt-min, Avg HR, HR min, HR max, HR ending, HR rest, HR recovery, Target pace s, Target watts, Target rate, Target HR zone, Target calories, Piece type, Machine.

## Logbook raw (hidden, coach-only)
Result ID, Athlete ID, Received at, Kind (Result / Strokes), Part, JSON. The full Logbook result as JSON and its stroke data (t, d, p, spm, hr per stroke), one row per chunk of up to 40,000 characters (a cell holds 50,000). Written with every Logbook result and replaced when it updates. Nothing reads it yet; it keeps every field, including ones with no column. Weight class is in it, so the tab stays hidden.

## Benchmarks
Benchmark ID, Submitted at, Date, Athlete ID, Athlete, Entered by, Test (100m / 500m / 2000m / 20min / 1min / 30r20), Time s (timed tests), Meters (distance tests), Avg rate, Drag factor, Splits s (comma separated seconds), Coach note, Source, Review status, Response ID, Entry ID (the matching session in Entries), Drag check (coach flag: "FLAG: no drag factor" when a test has no drag factor).

30r20 validity (avg rate <= 20) and GMS are computed at display, not stored.

## Weights (hidden, coach-only)
Date, Athlete ID, Athlete, Weight lb, Entered by, Note.

## Practices
Date, Squad, Shift (Early / Late), Start, End, Window start, Window end (text HH:MM), Status (Scheduled / Canceled), Planned workout, Notes.

## Workouts (coach-typed library, one row per piece)
| Column | Notes |
|---|---|
| Workout ID | Rows sharing an ID are one workout |
| Name | Shown to athletes; first piece's name is used |
| Piece # | Order within the workout |
| Reps | Blank = 1 |
| Work type | Time / Distance |
| Work | m:ss for Time (20:00), meters for Distance (500 or 500m) |
| Rest | m:ss, blank, or Undefined |
| Start every | m:ss send-off for common starts (8 x 500m every 3:30). Rest is then treated as undefined |
| Activity | Defaults to Erg (RowErg); only RowErg gets watts targets. Run is also built from the site |
| Zone | Aerobic / 2k Threshold / 20' Threshold / Anaerobic (old rows may say Threshold; read as 2k or 20' Threshold) |
| Base | 2k / 20'. Blank = Settings `target.default_base` |
| Target low %, Target high % | % of season-best watts on the base. Blank = zone default from Settings. Equal or one blank = single target |
| Rate | Optional rate cap or target, shown as text |
| Notes | |
| Unit | `mi` or `km` for a Run by distance (Work is still meters). Blank otherwise |
| Pace target | Optional custom goal pace typed m:ss: per 500m, or per mile/km for a Run. Replaces the % target on that piece and is the same for every athlete |
| Saved | Yes = in the saved-workout list; No = a one-off made for one day. Blank (older rows) counts as saved |

Work, Rest and Start every are text typed like Settings values and parsed with `parseTime` when read; they are plan config, not logged data.

## Schedule
Date, Squad (All / Varsity / Novice), Session (Practice / OYO), Workout ID, Published (checkbox; unticked rows never reach athletes), Notes, Order (position within the day, 1, 2, 3; blank on older rows, which read warm up, the work, cool down by workout name).

Targets, plan matches and hits are computed when read (`Plan.gs`), never stored. Practices' "Planned workout" column is free text; the Schedule tab is what targets and plan checks use.

## Settings
Key, Value, Notes. Values are text. See `SETTINGS_DEFAULTS` in Config.gs for every key.

## Squad history
School year (text, e.g. 2025-26), Athlete ID, Athlete, Squad. Filled by "Save squads for this school year"; used so past years compare against the squads as they were.

## Races (coach-only)
Date, Regatta, Championship (checkbox), Event, Boat (8+ / 4+), Round, Time, Place, 1st time, 2nd time, 3rd time, Seat 1 … Seat 8, Cox, Notes. Times are typed as m:ss.0 text and parsed when read. Seat 1 = bow, Seat 8 = stroke; a 4+ uses Seats 1-4. Seats are Roster names.

## Change log
Timestamp, Who, Tab, Cell, Row ID, Field, Old value, New value, Note.
