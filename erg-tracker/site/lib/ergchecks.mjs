// Checks on a read erg screen (step 2 of the photo plan, plans/erg-photo-build-plan.md).
// Pure functions over the shape normalizeRead() returns in ergscreen.mjs: seconds and meters.
// Rules come from erg-slack-map/slack-alerts-and-logging-map.md ("Photo checks that don't add up").
//
// A check never fixes a number silently. It returns issues, each with a level:
//   hold - total row itself is inconsistent: held as "Check photo", athlete and coaches both told
//   ask  - the athlete must answer or resend before it can be saved
//   flag - saves, but coaches see it
//   note - saves, shown on the athlete's Confirm card ("calculated, please check")

export const DATE_OK_DAYS = 14;
const tenths = (n) => Math.round(n * 10) / 10;

/** Seconds -> m:ss.0, for messages only (data stays in seconds). */
export function formatClock(s) {
  const t = Math.round(s * 10) / 10;
  const m = Math.floor(t / 60);
  const rest = tenths(t - m * 60).toFixed(1).padStart(4, '0');
  return `${m}:${rest}`;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const toUTC = (day) => { const [y, m, d] = day.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const pad = (n) => String(n).padStart(2, '0');

/**
 * The date printed on a screen as YYYY-MM-DD, or null when it can't be trusted
 * ("Mar 15 2105" is a misread time of day). A missing year means the year of `today`.
 */
export function parseScreenDate(text, today) {
  const t = String(text || '').trim().toLowerCase().replace(/,/g, '');
  if (!t) return null;
  const thisYear = Number(today.slice(0, 4));
  let y, m, d;
  let x;
  if ((x = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))) [m, d, y] = [+x[1], +x[2], +x[3] < 100 ? 2000 + +x[3] : +x[3]];
  else if ((x = t.match(/^([a-z]{3})[a-z]*\.? (\d{1,2})(?: (\d{4}))?$/))) {
    m = MONTHS.indexOf(x[1]) + 1;
    d = +x[2];
    y = x[3] ? +x[3] : thisYear;
  } else return null;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  if (y < thisYear - 15 || y > thisYear + 1) return null;
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  return new Date(toUTC(iso)).toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * The workout title on a PM screen. Returns null when it isn't a plain workout title.
 *   "2000m" / "6:30"      -> { kind: 'single', by: 'distance'|'time', value }
 *   "6x500m/2:00r"        -> { kind: 'intervals', reps, by: 'distance', value: 500, restS: 120 }
 *   "10x3:00/1:15r"       -> { kind: 'intervals', reps, by: 'time', value: 180, restS: 75 }
 */
export function parseTitle(title) {
  const t = String(title || '').trim().toLowerCase().replace(/\s/g, '');
  // The PM5 can print a short time without its minutes digit (":30" for 0:30), so minutes are optional.
  const clock = '(\\d{0,2}:\\d{2}(?:\\.\\d)?)';
  const sec = (s) => { const [m, r] = s.split(':'); return Number(m || 0) * 60 + Number(r); };
  let x;
  if ((x = t.match(new RegExp(`^(\\d+)x(\\d+)m/${clock}r$`)))) return { kind: 'intervals', reps: +x[1], by: 'distance', value: +x[2], restS: sec(x[3]) };
  if ((x = t.match(new RegExp(`^(\\d+)x${clock}/${clock}r$`)))) return { kind: 'intervals', reps: +x[1], by: 'time', value: sec(x[2]), restS: sec(x[3]) };
  if ((x = t.match(/^(\d+)m$/))) return { kind: 'single', by: 'distance', value: +x[1] };
  if ((x = t.match(new RegExp(`^${clock}$`)))) return { kind: 'single', by: 'time', value: sec(x[1]) };
  return null;
}

/**
 * How a screen's rows are saved (David, 2026-11-21). The title decides when it can be read:
 * { kind: 'intervals', reps, by, value, restS, from: 'title' } or { kind: 'single', from: 'title' }.
 * When it can't be read (on Nov 20 "6x:30/3:30r" was missed and six intervals were saved as one 3:00 piece),
 * an interval screen is still known by its rest: rest meters ("r1957") or a Total Time longer than the work,
 * with two or more rows whose times add up to the total row (and meters too, when the rows show them).
 * Those rows are intervals ({ ..., from: 'rows' }; rest per piece = the extra Total Time over the rows, a rest
 * after each piece). A single piece shows no rest, so its split rows are never taken for intervals. Else
 * { kind: 'single', from: '' }.
 */
export function screenShape(read) {
  const title = parseTitle(read.title);
  if (title) return title.kind === 'intervals' ? { ...title, from: 'title' } : { kind: 'single', from: 'title' };
  const pieces = read.pieces || [];
  const n = pieces.length;
  const single = { kind: 'single', from: '' };
  if (n < 2 || read.totalTimeS == null || pieces.some((p) => p.timeS == null)) return single;
  const extra = read.totalTimeInclRestS != null ? read.totalTimeInclRestS - read.totalTimeS : null;
  if (read.restMeters == null && !(extra > 1)) return single;
  const sum = tenths(pieces.reduce((a, p) => a + p.timeS, 0));
  if (Math.abs(sum - read.totalTimeS) > 0.1 * n + 0.3) return single;
  const perPiece = read.metersColumn !== 'none' && read.metersColumn !== 'unclear' && pieces.every((p) => p.meters != null);
  if (perPiece && read.totalMeters != null && Math.abs(pieces.reduce((a, p) => a + p.meters, 0) - read.totalMeters) > 2) return single;
  return { kind: 'intervals', reps: n, by: 'time', value: null, restS: extra > 1 ? tenths(extra / n) : 0, from: 'rows' };
}

/** A workout title worth a coach note when it can't be read: anything printed except Just Row. */
export function titleNotUnderstood(title) {
  const t = String(title || '').trim();
  return !!t && !parseTitle(t) && !/^just\s*row$/i.test(t);
}

/** Meters per split unit: the RowErg split is per 500 m, the BikeErg split per 1000 m. */
const splitUnit = (machine) => (machine === 'BikeErg' ? 1000 : 500);

/** Work out whichever of time, meters and average split is missing from the other two (marked "calculated"). */
export function fillMissing(read) {
  const r = { ...read, calculated: [...(read.calculated || [])] };
  if (!r.machine) return r;
  const d = splitUnit(r.machine);
  if (r.totalMeters == null && r.totalTimeS != null && r.avgSplitS) {
    r.totalMeters = Math.round((r.totalTimeS / r.avgSplitS) * d);
    r.calculated.push('meters');
  } else if (r.totalTimeS == null && r.totalMeters != null && r.avgSplitS) {
    r.totalTimeS = tenths((r.totalMeters / d) * r.avgSplitS);
    r.calculated.push('time');
  } else if (r.avgSplitS == null && r.totalTimeS != null && r.totalMeters) {
    r.avgSplitS = tenths((r.totalTimeS / r.totalMeters) * d);
    r.calculated.push('average split');
  }
  return r;
}

/**
 * A row above the line that equals the sum of the rows under it is the workout's subtotal
 * (the summary row), not a piece. Taken out of `pieces` so nothing counts twice (David, 2026-10-28).
 */
export function dropSubtotal(read) {
  const pieces = read.pieces || [];
  if (pieces.length < 3) return { read, dropped: null };
  const sameTime = (a, b, n) => a != null && b != null && Math.abs(a - b) <= 0.1 * n + 0.3;
  for (let i = 0; i < pieces.length; i++) {
    const others = pieces.filter((_, j) => j !== i);
    const p = pieces[i];
    const timeOk = others.every((o) => o.timeS != null) && sameTime(p.timeS, others.reduce((a, o) => a + o.timeS, 0), others.length);
    const metersKnown = p.meters != null && others.every((o) => o.meters != null);
    const metersOk = !metersKnown || Math.abs(p.meters - others.reduce((a, o) => a + o.meters, 0)) <= 2;
    if (timeOk && metersOk) return { read: { ...read, pieces: others }, dropped: p };
  }
  return { read, dropped: null };
}

const issue = (code, level, athlete, coach, coaches = true) => ({ code, level, coaches, athlete, coach });

const resend = 'Please send a clearer photo, or ask your coach.';

/**
 * A BikeErg screen misread as a rower (its "/1000m" taken for "/500m", bug 2026-12-02).
 * The clue David named (2026-12-03): the screen prints "rpm" instead of "s/m" next to the cadence.
 * When the reader saw "rpm" on a read that says RowErg, it is a BikeErg, unless the time fits only a
 * /500m split. When the reader did not see the cadence label, the time being exactly twice what the
 * /500m split gives (it fits only a /1000m split) is enough (David, 2026-12-03). "s/m" keeps a rower. Pure.
 */
export function bikeByPace(read) {
  const fits = (d) => {
    const gap = read.totalTimeS - (read.totalMeters / d) * read.avgSplitS;
    return gap <= 0.1 * (read.totalMeters / d) + 0.3 && gap >= -0.3;
  };
  if (read.machine !== 'RowErg' || read.totalTimeS == null || !read.totalMeters || !read.avgSplitS) return { read, switched: false };
  const label = read.rateUnit === 'rpm';
  if (read.rateUnit === 's/m') return { read, switched: false };
  const only500 = fits(500) && !fits(1000), only1000 = fits(1000) && !fits(500);
  if (label ? only500 : !only1000) return { read, switched: false };
  return { read: { ...read, machine: 'BikeErg' }, switched: true, from: read.machine, byLabel: label };
}

/**
 * Run every check. ctx: { today: 'YYYY-MM-DD', priorTotals: [{ timeS, meters }] }.
 * Returns { read (with missing numbers filled), issues, status } where status is the
 * worst level: 'hold' | 'ask' | 'clean' (flag and note still save).
 */
export function runChecks(input, ctx) {
  const bike = bikeByPace(input);
  let read = fillMissing(bike.read);
  const issues = [];
  if (bike.switched) issues.push(issue('machine_by_pace', 'note', '', bike.byLabel ? `Read as ${bike.from}, but the cadence column says rpm (a BikeErg): saved as BikeErg` : `Read as ${bike.from}, but the time is exactly twice what that split gives, so the split is /1000m (a BikeErg): saved as BikeErg`, true));
  const sub = dropSubtotal(read);
  read = sub.read;
  if (sub.dropped) issues.push(issue('subtotal_dropped', 'note', '', `The summary row (${sub.dropped.meters != null ? sub.dropped.meters + ' m, ' : ''}${formatClock(sub.dropped.timeS)}) was not counted as a piece`, true));
  const title = parseTitle(read.title);
  const pieces = read.pieces || [];

  if (!read.machine) {
    issues.push(issue('machine_unknown', 'ask', 'Is this a rower or a BikeErg? I could not see /500m or /1000m on the screen.', 'Split unit not visible', false));
  }
  if (read.totalTimeS == null || read.totalMeters == null) {
    issues.push(issue('totals_missing', 'ask', `I could not read the total time and meters. ${resend}`, 'Totals unreadable', false));
    return finish(read, issues);
  }
  for (const what of read.calculated) {
    issues.push(issue('calculated', 'note', `The ${what} was calculated from the other numbers, please check it.`, '', false));
  }

  // Working time, not Total Time (David, 2026-10-28): an interval screen's header Total Time includes
  // rest. When the time we have is longer than the pace allows, it is that header, so use the working time.
  if (read.machine && read.avgSplitS && !read.calculated.length) {
    const d = splitUnit(read.machine);
    const expect = (read.totalMeters / d) * read.avgSplitS;
    const tol = 0.1 * (read.totalMeters / d) + 0.3;   // the same allowance as the pace check below: a time that check accepts is never swapped (a 20:00 screen read as 19:59.0, 2026-11-07)
    const interval = (title && title.kind === 'intervals') || read.restMeters != null ||
      (!title && pieces.length > 1 && read.metersColumn === 'per_piece');
    if (interval && read.totalTimeS - expect > tol) {
      const times = pieces.map((p) => p.timeS);
      const sum = times.length && times.every((t) => t != null) ? tenths(times.reduce((a, b) => a + b, 0)) : null;
      const working = sum != null && Math.abs(sum - expect) <= tol + 0.1 * pieces.length ? sum : tenths(expect);
      issues.push(issue('working_time', 'note', '', `Total Time on the screen (${formatClock(read.totalTimeS)}) includes rest; used working time ${formatClock(working)}`, true));
      read = { ...read, totalTimeInclRestS: read.totalTimeInclRestS ?? read.totalTimeS, totalTimeS: working };
    }
  }

  if (read.live) {
    issues.push(issue('live_screen', 'flag', '', `Photo of a workout in progress: saved the elapsed time and meters shown (${formatClock(read.totalTimeS)}, ${read.totalMeters} m), not the finished workout`, true));
  }

  // Pace: time must match meters at the average split.
  if (read.machine && read.avgSplitS) {
    const d = splitUnit(read.machine);
    const expect = (read.totalMeters / d) * read.avgSplitS;
    // The PM5 cuts its average split to the tenth rather than rounding it, so the shown split is never
    // slower than the true one: the screen's time can be up to 0.1 s per 500 m LONGER than the split predicts
    // (a 20:00 piece can be 0.9 s off), never noticeably shorter. Meters are whole numbers, hence the 0.3 s
    // cushion. Time and meters are the truth; the split only catches a misread digit (David, 2026-11-07).
    const gap = read.totalTimeS - expect;
    // A live clock shows whole seconds and the distance moves while the photo is taken: 1.5 s either way.
    const [hi, lo] = read.live ? [1.5, -1.5] : [0.1 * (read.totalMeters / d) + 0.3, -0.3];
    if (!read.calculated.length && (gap > hi || gap < lo)) {
      issues.push(issue('pace_mismatch', 'hold',
        `The numbers on this photo don't add up (${read.totalMeters} m at ${formatClock(read.avgSplitS)} should take ${formatClock(expect)} but the screen says ${formatClock(read.totalTimeS)}). ${resend} A coach has been told.`,
        `Time ${formatClock(read.totalTimeS)} vs ${formatClock(expect)} from ${read.totalMeters} m at ${formatClock(read.avgSplitS)}`));
    }
    if (read.avgSplitS < 60 || read.avgSplitS > 400) {
      issues.push(issue('split_implausible', 'flag', '', `Average split ${formatClock(read.avgSplitS)} looks off for ${read.machine}`, true));
    }
  }

  // Pieces: how many are on the screen, and do they add up.
  const reps = title && title.kind === 'intervals' ? title.reps : null;
  const partial = reps != null && pieces.length < reps;
  if (partial) {
    // Fewer pieces than the title (David, 2026-11-17: log incomplete workouts, flagged). When the visible pieces
    // add up to the total row, the workout stopped early: save them as they are (the plan check marks it
    // Modified). When they don't, rows are scrolled off: save from the total row, like split rows that don't add up.
    const times = pieces.map((p) => p.timeS);
    const sum = times.every((t) => t != null) ? tenths(times.reduce((a, b) => a + b, 0)) : null;
    const msum = pieces.every((p) => p.meters != null) ? pieces.reduce((a, p) => a + p.meters, 0) : null;
    const timeOk = sum != null && Math.abs(sum - read.totalTimeS) <= 0.1 * pieces.length + 0.3;
    const metersOk = msum == null || read.metersColumn === 'none' || read.metersColumn === 'unclear' || Math.abs(msum - read.totalMeters) <= 2;
    if (timeOk && metersOk) {
      issues.push(issue('pieces_short', 'flag', '', `The screen shows ${pieces.length} of ${reps} pieces; saved as ${pieces.length}`, true));
    } else {
      issues.push(issue('pieces_missing', 'flag', '',
        `Check this one: only ${pieces.length} of ${reps} pieces are on the screen (rows may be scrolled off). Saved from the total row.`, true));
    }
  } else if (pieces.length) {
    const times = pieces.map((p) => p.timeS);
    if (times.every((t) => t != null)) {
      const sum = tenths(times.reduce((a, b) => a + b, 0));
      if (Math.abs(sum - read.totalTimeS) > 0.1 * pieces.length + 0.3) {
        issues.push(issue('splits_sum', 'flag',
          '',
          `Check this one: the split rows total ${formatClock(sum)} but the total row says ${formatClock(read.totalTimeS)} (rows may be scrolled off). Saved from the total row.`));
      }
    }
    if (read.metersColumn !== 'none' && read.metersColumn !== 'unclear' && pieces.every((p) => p.meters != null)) {
      const sum = pieces.reduce((a, p) => a + p.meters, 0);
      if (Math.abs(sum - read.totalMeters) > 2) {
        issues.push(issue('meters_sum', 'flag',
          '',
          `Check this one: the piece rows total ${sum} m but the total row says ${read.totalMeters} m (rows may be scrolled off). Saved from the total row.`));
      }
    }
    if (reps != null) {
      const off = pieces.some((p) => (title.by === 'distance' ? p.meters != null && Math.abs(p.meters - title.value) > 2
        : p.timeS != null && Math.abs(p.timeS - title.value) > 0.3));
      if (off) issues.push(issue('pieces_vs_title', 'flag', '', `A piece differs from the workout title ${read.title}`, true));
      // Total Time on the screen includes a rest after the last piece (N rests for N pieces).
      if (read.totalTimeInclRestS != null) {
        const expect = read.totalTimeS + title.restS * reps;
        if (Math.abs(read.totalTimeInclRestS - expect) > 1.5) {
          issues.push(issue('rest_total', 'flag', '', `Total Time ${formatClock(read.totalTimeInclRestS)} vs ${formatClock(expect)} from work plus ${reps} rests`, true));
        }
      }
    }
  }

  // Date (David, 2026-11-07): the entry takes the date on the screen. One more than 2 weeks from today is
  // asked about (monitor clocks reset when batteries change), so the athlete confirms or types the right one.
  const shown = parseScreenDate(read.date, ctx.today);
  if (shown) {
    const days = Math.round((toUTC(ctx.today) - toUTC(shown)) / 86400000);
    if (Math.abs(days) > DATE_OK_DAYS) {
      issues.push(issue('date_off', 'flag', '', `Screen date ${shown} is ${Math.abs(days)} days ${days > 0 ? 'before' : 'after'} today; the athlete was asked to confirm the date`, true));
    }
  }

  // The same totals logged before.
  if ((ctx.priorTotals || []).some((p) => p.meters === read.totalMeters && Math.abs(p.timeS - read.totalTimeS) < 0.05)) {
    issues.push(issue('repeat_totals', 'flag', '', `Same totals already logged: ${read.totalMeters} m in ${formatClock(read.totalTimeS)}`, true));
  }

  return finish(read, issues);
}

function finish(read, issues) {
  const status = issues.some((i) => i.level === 'hold') ? 'hold' : issues.some((i) => i.level === 'ask') ? 'ask' : 'clean';
  return { read, issues, status };
}
