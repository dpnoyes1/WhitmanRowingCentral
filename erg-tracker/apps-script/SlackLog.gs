/**
 * /log in Slack (David, 2026-10-28): the athlete fills a modal, the Slack
 * function (site/functions/slack-background.mjs) sends the values here, and
 * they go through the same parseSubmission as the Form. Source = Slack.
 * Coaches (David, Greta and Forrest, the Slack member IDs in Settings
 * slack.coach_ids) type the athlete's name; Entered by is the coach. Athletes
 * (David, 2026-10-28) are found by the Slack member ID on their active Roster
 * row and can log only for themselves; Entered by is the athlete. Slack has
 * already proved who is pressing, so no birthday is asked. A Test (2k / 20')
 * (David, 2026-11-07) goes the Form's Benchmark test path, so it writes the
 * linked Benchmarks and Entries rows; 30r20, 500m and 100m stay on the Form.
 */

var SLACK_LOG_ACTION = 'slack-log';
var SLACK_LOG_TYPES = { practice: LOG_TYPES.PRACTICE, oyo: LOG_TYPES.OYO, makeup: LOG_TYPES.MAKEUP, test: LOG_TYPES.BENCHMARK };
var SLACK_LOG_STATUSES = { full: STATUSES.FULL, modified: STATUSES.MODIFIED, out: STATUSES.OUT };

// ---- Pure parts (tested in Node) ----

/**
 * Who may log and for whom. A Slack ID in coachIds may log for any active
 * Roster athlete, found by the typed name (case and extra spaces ignored). Any
 * other Slack ID that is the Slack member ID of an active Roster row is that
 * athlete and logs for herself: the name is optional, and a different name is
 * refused unless forTeammate is true (she confirmed a named teammate, David
 * 2026-12-02), which then needs an active Roster name and answers by = her name. Returns { status: 'not_allowed' |
 * 'unknown_name' | 'not_yourself' | 'ok', role: 'coach' | 'athlete', athlete }.
 */
function slackLogAccess_(roster, coachIds, slackUserId, athleteName, forTeammate) {
  var id = String(slackUserId || '').trim();
  if (!id) return { status: 'not_allowed' };
  var norm = function (v) { return String(v || '').replace(/\s+/g, ' ').trim().toLowerCase(); };
  var want = norm(athleteName);
  if (coachIds.indexOf(id) >= 0) {
    if (!want) return { status: 'unknown_name', role: 'coach' };
    for (var i = 0; i < roster.length; i++) {
      var r = roster[i];
      if (r.Name && isActive_(r.Active) && norm(r.Name) === want) return { status: 'ok', role: 'coach', athlete: r };
    }
    return { status: 'unknown_name', role: 'coach' };
  }
  var self = slackAthleteFor_(roster, id);
  if (!self) return { status: 'not_allowed' };
  if (want && norm(self.Name) !== want) {
    // A named teammate (David, 2026-12-02): ErgBot asked the sender "Save this for X?" and she tapped yes (the Slack function sets forTeammate).
    // Only an active Roster athlete can be named; Entered by stays the sender so coaches can see who logged it.
    if (forTeammate !== true) return { status: 'not_yourself', role: 'athlete' };
    for (var j = 0; j < roster.length; j++) {
      var t = roster[j];
      if (t.Name && isActive_(t.Active) && norm(t.Name) === want) return { status: 'ok', role: 'athlete', athlete: t, by: String(self.Name).trim() };
    }
    return { status: 'unknown_name', role: 'athlete' };
  }
  return { status: 'ok', role: 'athlete', athlete: self };
}

/**
 * The pieces box: one line per interval, "work time, work meters, rate, rest
 * time, rest meters". Rate, rest time and rest meters can be left off or
 * blank. Returns [{WORK_TIME, WORK_M, RATE, REST_TIME, REST_M}] as text, or
 * throws "Piece N: ..." naming the line to fix.
 */
function parsePiecesText(text) {
  var lines = String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(function (l) { return l !== ''; });
  if (!lines.length) throw new Error('Enter at least one piece');
  if (lines.length > MAX_INTERVALS) throw new Error('At most ' + MAX_INTERVALS + ' pieces (you have ' + lines.length + ')');
  return lines.map(function (line, i) {
    var f = line.split(',').map(function (x) { return x.trim(); });
    var where = 'Piece ' + (i + 1) + ': ';
    if (f.length > 5) throw new Error(where + 'too many commas (work time, meters, rate, rest time, rest meters)');
    var time = function (v, what) {
      if (v === '') return;
      if (!new RegExp(TIME_PATTERN).test(v)) throw new Error(where + what + ' "' + v + '" should look like 2:00.0 or 1:01:52.0');
    };
    var number = function (v, what, max) {
      if (v === '') return;
      if (!/^\d+(\.\d+)?$/.test(v) || Number(v) > max) throw new Error(where + what + ' "' + v + '" is not a number I can use');
    };
    if (f[0] === undefined || f[0] === '') throw new Error(where + 'work time is missing');
    time(f[0], 'work time');
    if (f[1] === undefined || f[1] === '') throw new Error(where + 'work meters are missing');
    number(f[1], 'work meters', 100000);
    number(f[2] || '', 'stroke rate', 80);
    time(f[3] || '', 'rest time');
    number(f[4] || '', 'rest meters', 100000);
    return { WORK_TIME: f[0], WORK_M: f[1], RATE: f[2] || '', REST_TIME: f[3] || '', REST_M: f[4] || '' };
  });
}

/**
 * Modal values -> the Form answers parseSubmission reads, keyed by question
 * title. form: { athlete, date, type, status, makeup_for, activity, warmup, warmup_m,
 * cooldown, cooldown_m, main_set, zone, rpe, drag, hr, note, pieces }.
 */
function slackLogAnswers(form, athleteName, enteredBy) {
  var logType = SLACK_LOG_TYPES[form.type];
  if (!logType) throw new Error('Pick Practice, OYO, Make-up or Test');
  if (form.type === 'test') return slackLogTestAnswers_(form, athleteName, enteredBy);
  var answers = {};
  answers[Q.ATHLETE] = athleteName;
  answers[Q.ENTERED_BY] = enteredBy || athleteName;
  answers[Q.DATE] = form.date;
  answers[Q.LOG_TYPE] = logType;
  if (form.type === 'practice') {
    var status = SLACK_LOG_STATUSES[form.status || 'full'];
    if (!status) throw new Error('Unknown status');
    answers[Q.STATUS] = status;
    if (form.status === 'out') {
      answers[Q.OUT_NOTE] = form.note || '';
      return answers;
    }
  }
  if (form.type === 'makeup') answers[Q.MAKEUP_FOR] = form.makeup_for;
  answers[Q.ACTIVITY] = form.activity;
  answers[Q.WARMUP] = form.warmup;
  answers[Q.WARMUP_M] = form.warmup_m;
  answers[Q.MAIN_SET] = form.main_set;
  answers[Q.ZONE] = form.zone;
  answers[Q.COOLDOWN] = form.cooldown;
  answers[Q.COOLDOWN_M] = form.cooldown_m;
  answers[Q.RPE] = form.rpe;
  answers[Q.HR] = form.hr;
  answers[Q.DRAG] = form.drag;
  answers[Q.NOTE] = form.note;
  parsePiecesText(form.pieces).forEach(function (p, i) {
    var t = qInterval(i + 1);
    answers[t.WORK_TIME] = p.WORK_TIME;
    answers[t.WORK_M] = p.WORK_M;
    answers[t.RATE] = p.RATE;
    answers[t.REST_TIME] = p.REST_TIME;
    answers[t.REST_M] = p.REST_M;
  });
  return answers;
}

/**
 * A Test (2k / 20' / 1') typed into /log -> the Form's Benchmark test answers
 * (David, 2026-11-07). One RowErg piece: exactly 2000 m is the 2k (its time is
 * the score), exactly 20:00 is the 20', exactly 1:00 is the 1' (their meters are the score). Anything
 * else is refused with a sentence. Drag factor is required on /log, so no
 * drag flag. Where is "At practice" unless form.test_where is 'oyo'.
 */
function slackLogTestAnswers_(form, athleteName, enteredBy) {
  if (form.activity && form.activity !== 'Erg (RowErg)') throw new Error('A 2k or 20\' test is on the RowErg');
  var pieces = parsePiecesText(form.pieces);
  if (pieces.length !== 1) throw new Error('A test is one piece: put the whole 2000 m or 20:00 on one line');
  var p = pieces[0];
  var timed = Number(p.WORK_M) === 2000 && parseTime(p.WORK_TIME) !== 1200 && parseTime(p.WORK_TIME) !== 60;
  var oneMin = parseTime(p.WORK_TIME) === 60;
  if (!timed && !oneMin && parseTime(p.WORK_TIME) !== 1200) throw new Error('Only a 2000 m, a 20:00 or a 1:00 piece can be a test here (use the Form for other tests)');
  var answers = {};
  answers[Q.ATHLETE] = athleteName;
  answers[Q.ENTERED_BY] = enteredBy || athleteName;
  answers[Q.DATE] = form.date;
  answers[Q.LOG_TYPE] = LOG_TYPES.BENCHMARK;
  answers[Q.B_WHERE] = form.test_where === 'oyo' ? TEST_WHERE.OYO : TEST_WHERE.PRACTICE;
  answers[Q.TEST] = timed ? '2000m' : oneMin ? "1' (1 min)" : "20' (20 min)";
  answers[Q.B_WARMUP] = form.warmup;
  answers[Q.B_COOLDOWN] = form.cooldown;
  answers[Q.B_RPE] = form.rpe;
  if (timed) {
    answers[Q.T_TIME] = p.WORK_TIME;
    answers[Q.T_RATE] = p.RATE;
    answers[Q.T_DRAG] = form.drag;
    answers[Q.T_NOTE] = form.note;
  } else {
    answers[Q.D_METERS] = p.WORK_M;
    answers[Q.D_RATE] = p.RATE;
    answers[Q.D_DRAG] = form.drag;
    answers[Q.D_NOTE] = form.note;
  }
  return answers;
}

// ---- Sheet side ----

/**
 * doPost action from the Slack function: body { slackUserId, slackName, viewId, form }.
 * Answers { status: 'ok' | 'not_allowed' | 'unknown_name' | 'not_yourself' | 'duplicate' | 'error', ... }.
 */
function processSlackLog_(body) {
  var form = body.form || {};
  return slackSave_(body, 'slack:' + (body.viewId || ''), !!body.viewId, form.athlete, function (name, by) {
    return slackLogAnswers(form, name, by);
  });
}

/**
 * doPost action 'slack-access': may this Slack user log, and for whom? Body
 * { slackUserId, athleteName }. A coach with no name is 'ok' (role coach); an
 * athlete is always 'ok' with her own name (role athlete).
 */
function processSlackAccess_(body) {
  var roster = readObjects_(TABS.ROSTER);
  var coaches = slackCoachIds_(getSettings());
  var id = String(body.slackUserId || '').trim();
  if (!body.athleteName && coaches.indexOf(id) >= 0) return { status: 'ok', role: 'coach' };
  var access = slackLogAccess_(roster, coaches, id, body.athleteName, body.forTeammate === true);
  return access.status === 'ok' ? { status: 'ok', role: access.role, athlete: String(access.athlete.Name).trim() } : { status: access.status };
}

/**
/**
 * Who gets the FYI DM when a coach logs for an athlete (David, 2026-10-28):
 * her Roster Slack member ID, only when a coach did the logging, the ID looks
 * like one and it isn't the coach's own. Otherwise ''.
 */
function slackFyiTarget_(role, athleteRow, coachSlackId) {
  if (role !== 'coach' && role !== 'teammate') return '';
  var id = String(athleteRow['Slack member ID'] || '').trim();
  return /^[UW][A-Z0-9]{2,}$/.test(id) && id !== String(coachSlackId || '').trim() ? id : '';
}

/**
 * Access check (coach or herself), one write under the script lock. makeAnswers(athleteName, enteredBy) gives the Form answers.
 * hooks.beforeWrite(result, athlete) may return a response to stop before anything is written.
 * The lock is held only for the write and flush (David, 2026-12-01: ~40 photos in 20 minutes timed out): the plan
 * check and hooks.afterRelease (the Drive photo copy) run after it is let go. A wait longer than 30 s answers
 * { status: 'busy' } and the Netlify function tries again (same save id, so nothing is saved twice).
 */
function slackSave_(body, rid, dedupe, typedName, makeAnswers, hooks) {
  var lock = lockTry_('slackSave_', SLACK_SAVE_LOCK_MS);
  if (!lock) return { status: 'busy' };
  var done;
  try {
    done = slackSaveWrite_(body, rid, dedupe, typedName, makeAnswers, hooks);
  } finally {
    lock.releaseLock();
  }
  if (!done.saved) return done.out;
  var out = done.out, result = done.saved.result;
  if (hooks && hooks.afterRelease) hooks.afterRelease(result);
  var flagged = planFlagsAfterSaveLocked_(result.entry, done.saved.squads);
  if (!out.athleteWarnings) flagged = false;   // athlete reply stays quiet; coaches were still told (David, 2026-11-30)
  out.flagged = flagged;
  return out;
}

var SLACK_SAVE_LOCK_MS = 30000;

/** The part of slackSave_ that needs the lock. Returns { out } to answer as is, or { out, saved: { result, squads } } when a row was written. */
function slackSaveWrite_(body, rid, dedupe, typedName, makeAnswers, hooks) {
  try {
    var roster = readObjectsFast_(TABS.ROSTER), settings = getSettingsFast_();   // one read of each while the lock is held (a practice logs all at once)
    var access = slackLogAccess_(roster, slackCoachIds_(settings), body.slackUserId, typedName, body.forTeammate === true);
    if (access.status !== 'ok') return { out: { status: access.status } };
    var athlete = access.athlete;
    if (dedupe && alreadyProcessed_(rid)) return { out: { status: 'duplicate' } };
    if (hooks && hooks.beforeParse) {
      var asked = hooks.beforeParse(athlete);   // e.g. a photo asks "Make-up or OYO?" before anything is saved
      if (asked) return { out: asked };
    }
    var result = parseSubmission(makeAnswers(String(athlete.Name).trim(), access.role === 'coach' ? 'Coach ' + (body.slackName || 'via Slack') : (access.by || String(athlete.Name).trim())), {
      submittedAt: new Date(), responseId: rid, athleteIds: athleteIdByName_(roster), newId: newId_, parseDate: parseFormDate_
    });
    result.entry.Source = 'Slack';
    if (result.benchmark) result.benchmark.Source = 'Slack';
    if (hooks && hooks.beforeWrite) {
      var early = hooks.beforeWrite(result, athlete);
      if (early) return { out: early };
    }
    writeResult_(result);
    if (result.benchmark && result.benchmark['Drag check']) {
      logChange_({ Who: 'slack', Tab: TABS.BENCHMARKS, 'Row ID': result.benchmark['Benchmark ID'],
        Note: result.benchmark['Drag check'] + ' (' + result.benchmark.Test + ', ' + result.benchmark.Athlete + ')' });
    }
    SpreadsheetApp.flush();
    var squads = {};
    roster.forEach(function (r) { squads[r['Athlete ID']] = r.Squad; });   // the Roster read above; it cannot change while the lock is held
    var e = result.entry;
    return {
      out: { status: 'ok', entryId: e['Entry ID'], athlete: String(athlete.Name).trim(), sessionType: e['Session type'], entryStatus: e.Status,
        activity: e.Activity || '', pieces: result.intervals.length, flagged: false, athleteWarnings: athleteIncompleteMsgsOn_(settings), test: result.benchmark ? result.benchmark.Test : '',
        notifySlackId: slackFyiTarget_(access.by ? 'teammate' : access.role, athlete, body.slackUserId), by: e['Entered by'] },
      saved: { result: result, squads: squads }
    };
  } catch (err) {
    logChange_({ Who: 'slack', Tab: '(slack)', 'Row ID': rid, Note: 'SLACK LOG ERROR: ' + err.message });
    return { out: { status: 'error', error: err.message } };
  }
}

/**
 * doPost action 'ergbot-weights' (David, 2026-11-07: coaches can ask ErgBot
 * about weights). Body { slackUserId }. Only a coach's Slack ID gets rows; the
 * site asks only for a coach's written answer and never stores them. Weights
 * stay out of the feed.
 */
var ERGBOT_WEIGHTS_ACTION = 'ergbot-weights';
function processErgbotWeights_(body) {
  var id = String(body.slackUserId || '').trim();
  if (!id || slackCoachIds_(getSettings()).indexOf(id) < 0) return { status: 'not_allowed' };
  return { status: 'ok', weights: ergbotWeightRows_(readObjects_(TABS.WEIGHTS)) };
}

/** Weights tab rows -> [{ date: 'YYYY-MM-DD', athlete, lb }], skipping blank or dateless rows. Pure, tested in Node. */
function ergbotWeightRows_(rows) {
  var out = [];
  rows.forEach(function (w) {
    var lb = Number(w['Weight lb']);
    var day = feedDay_(w.Date);
    if (!lb || !day || !String(w.Athlete || '').trim()) return;
    out.push({ date: day, athlete: String(w.Athlete).trim(), lb: lb });
  });
  return out;
}
