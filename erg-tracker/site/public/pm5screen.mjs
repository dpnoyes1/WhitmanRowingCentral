// Erg-screen box (David, 2026-12-03): a PM5 "View Detail" screen drawn live from a RowErg workout's intervals.
// Pure functions, no DOM; app.js puts the HTML on the page. Drawn from data, so it carries a "Drawn from Logbook" note.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Seconds to the monitor's clock: 40:00.0, 7:55.1, 1:20:00.0. Tenths are cut at the tenth like the PM5. */
export function clock(sec) {
  const t = Math.floor(Number(sec) * 10 + 1e-6);
  const tenths = t % 10, s = Math.floor(t / 10) % 60, m = Math.floor(t / 600) % 60, h = Math.floor(t / 36000);
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}.${tenths}` : `${m}:${ss}.${tenths}`;
}

/** Split text per 500 m, rounded to the tenth: 2:01.5. */
function splitText(workS, workM) {
  if (!(workS > 0) || !(workM > 0)) return '';
  const tenths = Math.round((workS * 5000) / workM);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-03" to the monitor's "Dec 03 2026". */
function monitorDate(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day || ''));
  return m ? `${MON[Number(m[2]) - 1]} ${m[3]} ${m[1]}` : '';
}

/** Header like the monitor's: 2x40:00/4:00r, 4x2000m/3:00r, or 6 pieces when the pieces differ. */
function titleOf(ivs) {
  const n = ivs.length;
  if (n === 1) return ivs[0].workM ? `${ivs[0].workM}m` : clock(ivs[0].workS).replace(/\.\d$/, '') ;
  const same = (k) => ivs.every((x) => x[k] > 0 && x[k] === ivs[0][k]);
  const rest = ivs.slice(0, -1).map((x) => x.restS || 0);
  const restTxt = rest.length && rest.every((r) => r > 0 && r === rest[0]) ? `/${clock(rest[0]).replace(/\.0$/, '')}r` : '';
  if (same('workM')) return `${n}x${ivs[0].workM}m${restTxt}`;
  if (same('workS')) return `${n}x${clock(ivs[0].workS).replace(/\.0$/, '')}${restTxt}`;
  return `${n} pieces`;
}

/**
 * The screen as data, or null when it cannot be drawn (not a RowErg workout, or no interval has time and meters).
 * detail: a feed.logged row ({ rowErg, intervals: [{ workS, workM, restS, rate }], restM }); day: 'YYYY-MM-DD'.
 */
export function screenModel(detail, day) {
  if (!detail || !detail.rowErg) return null;
  const ivs = (detail.intervals || []).filter((x) => x.workS > 0 && x.workM > 0);
  if (!ivs.length) return null;
  const workS = ivs.reduce((a, x) => a + x.workS, 0);
  const workM = ivs.reduce((a, x) => a + x.workM, 0);
  const restS = (detail.intervals || []).reduce((a, x) => a + (x.restS || 0), 0);
  const rated = ivs.filter((x) => x.rate > 0);
  const rateSecs = rated.reduce((a, x) => a + x.workS, 0);
  const avgRate = rateSecs ? Math.round(rated.reduce((a, x) => a + x.rate * x.workS, 0) / rateSecs) : null;
  const row = (x) => ({ time: clock(x.workS), meter: String(Math.round(x.workM)), split: splitText(x.workS, x.workM), rate: x.rate > 0 ? String(Math.round(x.rate)) : '' });
  return {
    title: titleOf(ivs), date: monitorDate(day), total: clock(workS + restS),
    summary: row({ workS, workM, rate: avgRate }),
    rows: ivs.length > 1 ? ivs.map(row) : [],
    restM: detail.restM > 0 ? Math.round(detail.restM) : 0
  };
}

/** The box's HTML: a card-free block (the page puts it in its own card or row). Empty string when nothing can be drawn. */
export function screenHtml(detail, day) {
  const m = screenModel(detail, day);
  if (!m) return '';
  const line = (r, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}><td>${esc(r.time)}</td><td>${esc(r.meter)}</td><td>${esc(r.split)}</td><td>${esc(r.rate)}</td></tr>`;
  return `<div class="pm5">
    <div class="pm5-brand"><span>CONCEPT2</span><span>PM5</span></div>
    <table class="pm5-lcd" aria-label="Erg screen drawn from the logged intervals">
      <thead>
        <tr class="pm5-vd"><th colspan="4" scope="colgroup">View Detail</th></tr>
        <tr class="pm5-head"><th colspan="2" scope="colgroup">${esc(m.title)}<br><span>${esc(m.date)}</span></th><th colspan="2" scope="colgroup">Total Time:<br>${esc(m.total)}</th></tr>
        <tr class="pm5-cols"><th scope="col">time</th><th scope="col">meter</th><th scope="col">/500m</th><th scope="col">s/m</th></tr>
      </thead>
      <tbody>
        ${line(m.summary, 'pm5-sum')}
        ${m.rows.map((r) => line(r)).join('')}
        ${m.restM ? `<tr class="pm5-rest"><td colspan="4">r${m.restM}</td></tr>` : ''}
      </tbody>
    </table>
  </div>`;
}
