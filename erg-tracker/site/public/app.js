// Whitman Rowing team site. Plain JS, hash routes:
// #/team, #/week, #/boards, #/stars, #/insights, #/completion, #/balance, #/settings, #/oyo, #/athletes, #/athlete/A001, #/me, #/workout/E-ID
// Data comes from /api/* behind a sign-in (an HttpOnly cookie). Athletes sign
// in as themselves (name + birthday); coaches with their own password.

import { loadPractice } from './practice.mjs';
import { openPlan } from './plan.mjs';
import { openLogMine, fmtMin } from './logmine.mjs';
import { shrinkPhoto } from './photo.mjs';
import { screenHtml } from './pm5screen.mjs';
import { openLineups } from './lineups.mjs';
import { KEY as BACK_KEY, navStep, snapshot, backTarget, clampScroll } from './backstack.mjs';

const app = document.getElementById('app');
const practiceBox = document.getElementById('practice');
const tip = document.getElementById('tip');
const OLD_ME_KEY = 'wrc.me';   // the old "pick your name" choice, cleared on sign-in
const SQUAD_KEY = 'wrc.squad';
const RESULTS_SORT_KEY = 'wrc.resultsSort';
const SESSION_KEY = 'wrc.session';   // who is signed in, so pages open without waiting on /api/session
const TEST_LABELS = { '2000m': '2k', '20min': "20'", '500m': '500m', '100m': '100m', '1min': "1'", '30r20': '30r20' };
const TEST_SECONDS = { '20min': 1200, '1min': 60, '30r20': 1800 };   // tests scored in meters; the 1' has no GMS or stars

// ---- small helpers -------------------------------------------------------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } }
};
const fmtNum = (n) => (n === null || n === undefined ? '–' : Math.round(n).toLocaleString('en-US'));
const fmtTime = (s) => {
  if (s === null || s === undefined || s === '') return '';
  const t = Math.round(s * 10) / 10, m = Math.floor(t / 60), sec = t - m * 60;
  return `${m}:${sec.toFixed(1).padStart(4, '0')}`;
};
const fmtDate = (d, opts = { month: 'short', day: 'numeric', year: 'numeric' }) =>
  new Date(d + 'T12:00:00').toLocaleDateString('en-US', opts);
const fmtDay = (d) => fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const fmtResult = (r) => (r.test in TEST_SECONDS ? `${fmtNum(r.meters)} m` : fmtTime(r.timeS));
const split = (r) => {
  const sec = TEST_SECONDS[r.test] || r.timeS;
  const meters = r.test in TEST_SECONDS ? r.meters : Number(r.test.replace('m', ''));
  return sec && meters ? fmtTime((sec * 500) / meters) : '';
};

let SESSION = null;   // { kind: 'athlete' | 'team', athlete: { id, name, squad } | null }

function setSession(s) {
  SESSION = s && { kind: s.kind, athlete: s.athlete, coachName: s.coachName || null };
  store.set(SESSION_KEY, SESSION ? JSON.stringify(SESSION) : null);
}

/** The remembered session, or null. The cookie still decides: any 401 clears it. */
function savedSession() {
  try { return JSON.parse(store.get(SESSION_KEY)) || null; } catch { return null; }
}

/** The signed-in athlete, or null for a coach. */
function me() {
  return SESSION && SESSION.athlete;
}

async function signOut() {
  await fetch('/api/logout', { method: 'POST' });
  setSession(null);
  showLogin();
}

const API_TIMEOUT_MS = 15000;
let returnTo = '';   // the page to go back to after signing in again
async function api(path) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), API_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(path, { credentials: 'same-origin', headers: { accept: 'application/json' }, signal: ctl.signal });
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('This is taking too long. Check your connection and try again.');
    throw new Error(navigator.onLine === false ? 'You are offline. Reconnect and try again.' : 'Could not reach the site. Check your connection and try again.');
  } finally { clearTimeout(timer); }
  if (res.status === 401) {
    const was = !!SESSION;
    setSession(null);
    if (location.hash && location.hash !== '#/') returnTo = location.hash;
    showLogin(was ? 'You were signed out. Please sign in again.' : '');
    throw new Error('signin');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || (res.status >= 500 ? 'The site had a problem. Try again in a minute.' : 'Something went wrong.'));
  return body;
}

const isCoach = () => !!SESSION && SESSION.kind === 'team';
/** A coxswain signs in like an athlete and sees everyone's targets on Week (David, 2026-11-19). */
const isCox = () => !!SESSION && SESSION.kind === 'athlete' && !!SESSION.athlete && SESSION.athlete.role === 'Coxswain';

function setNav(active) {
  // Today's practice shows only on the page each person lands on after signing in: Team for coaches, Me for athletes.
  if (active === (isCoach() ? 'team' : 'me')) showPractice(); else practiceBox.hidden = true;
  document.getElementById('nav').hidden = false;
  document.getElementById('menu').hidden = false;
  document.body.classList.add('authed');
  document.documentElement.classList.remove('out');
  document.getElementById('tabbar').hidden = false;
  closeMenu();
  const m = me();
  const link = document.getElementById('nav-me');
  link.hidden = !m;
  document.getElementById('tab-me').hidden = !m;
  if (m) link.querySelector('.t').textContent = m.name.split(' ')[0];
  const coachName = isCoach() && SESSION.coachName ? SESSION.coachName : '';
  const who = m ? m.name : (isCoach() ? 'Coach' : '');
  const card = document.getElementById('usercard');
  card.hidden = !who;
  if (who) {
    // Coaches: "Coach" on the first line and the full name under it (David, 2026-11-03).
    document.getElementById('user-name').textContent = isCoach() ? 'Coach' : who;
    document.getElementById('user-role').textContent = isCoach() ? coachName : 'Athlete';
    document.getElementById('user-av').textContent = (coachName || who).trim().charAt(0).toUpperCase();
    document.getElementById('um-password').hidden = !isCoach();
  }
  document.getElementById('nav-stars').hidden = !isCoach();
  document.getElementById('nav-insights').hidden = !isCoach();
  document.getElementById('nav-balance').hidden = !isCoach();
  document.getElementById('nav-completion').hidden = false;
  document.getElementById('nav-lineups').hidden = !isCoach();
  document.getElementById('nav-weights').hidden = !isCoach();
  document.getElementById('nav-plan').hidden = !isCoach();
  document.getElementById('sec-coach').hidden = !isCoach();
  document.getElementById('nav-log-for').hidden = !isCoach();
  document.getElementById('nav-log-mine').hidden = isCoach() || !SESSION;
  document.getElementById('nav-settings').hidden = !isCoach();
  document.querySelectorAll('#side a[data-nav], #tabbar a[data-nav]').forEach((a) => {
    const on = a.dataset.nav === active;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

/** Side navigation (David, 2026-11-02): a panel on the left on wide screens; on phones it slides in over the page from the menu button or the More tab. */
function setMenu(open) {
  document.body.classList.toggle('menu-open', open);
  for (const id of ['menu', 'menu-tab']) document.getElementById(id).setAttribute('aria-expanded', String(open));
}
function closeMenu() { setMenu(false); }
for (const id of ['menu', 'menu-tab']) {
  document.getElementById(id).onclick = () => setMenu(!document.body.classList.contains('menu-open'));
}
document.getElementById('scrim').onclick = closeMenu;
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closeMenu(); });
document.getElementById('side').addEventListener('click', (ev) => { if (ev.target.closest('a')) closeMenu(); });

/** Icon-only sidebar on wide screens, remembered on this device only. */
const SIDE_KEY = 'wrc.side';
function setCollapsed(on) {
  document.body.classList.toggle('collapsed', on);
  const b = document.getElementById('collapse');
  b.setAttribute('aria-pressed', String(on));
  const label = on ? 'Expand sidebar' : 'Collapse sidebar';
  b.title = label; b.setAttribute('aria-label', label);
}
try { setCollapsed(localStorage.getItem(SIDE_KEY) === '1'); } catch { /* private mode */ }
document.getElementById('collapse').onclick = () => {
  const on = !document.body.classList.contains('collapsed');
  setCollapsed(on);
  try { localStorage.setItem(SIDE_KEY, on ? '1' : '0'); } catch { /* private mode */ }
};

/**
 * Today's practice status above every signed-in page (David, 2026-11-02), read live from the
 * "Is Whitman Rowing Today" Sheet so the girls check one site. Today only, visitor's local date.
 * Refreshed when older than 5 minutes; a failed load shows one quiet line and never blocks the page.
 */
let practiceAt = 0, practiceLoading = false, practiceFailedAt = 0;
function showPractice() {
  if (practiceLoading || (practiceFailedAt && Date.now() - practiceFailedAt < 60 * 1000)) return;
  practiceBox.hidden = false;
  if (practiceLoading || (practiceBox.innerHTML && Date.now() - practiceAt < 5 * 60 * 1000)) return;
  practiceLoading = true;
  if (!practiceBox.innerHTML) practiceBox.innerHTML = '<p class="muted small">Checking today’s practice…</p>';
  loadPractice().then((p) => {
    // Girls only (David, 2026-11-02): "Monday 11/2" then "Early Shift: 3:30–5:30 PM". No big Yes; No and Partial still say so.
    const d = new Date(p.iso + 'T12:00:00');
    const when = `${d.toLocaleDateString('en-US', { weekday: 'long' })} ${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    const head = p.status === 'YES' ? '' : `<p class="status">${p.status === 'NO' ? 'No practice' : p.status === 'PARTIAL' ? 'Partial practice' : esc(p.label)}</p>`;
    const line = p.shifts ? `${p.shifts.girlsEarly ? 'Early' : 'Late'} Shift: ${esc(p.shifts.girls)}` : esc(p.note);
    practiceBox.innerHTML = `<div class="card practice st-${p.status.toLowerCase()}">
      <h2>${esc(when)}</h2>${head}<p class="note">${line}</p>${p.cachedAt ? `<p class="muted small">Saved copy · ${esc(new Date(p.cachedAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))}</p>` : ''}</div>`;
    practiceAt = Date.now();
  }).catch(() => {
    // Quiet failure: no error line above a page that loaded fine; try again in a minute, not on every tab.
    if (!practiceAt) { practiceBox.innerHTML = ''; practiceBox.hidden = true; }
    practiceFailedAt = Date.now();
  }).finally(() => { practiceLoading = false; });
}

function staleNote(meta) {
  if (!meta || !meta.stale) return '';
  return `<p class="notice">Showing data from ${new Date(meta.generatedAt).toLocaleString()}. The Sheet did not answer just now.</p>`;
}

function footer(meta) {
  if (!meta) return '';
  return `<p class="foot">Updated ${new Date(meta.generatedAt).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}${isCoach() ? ' · <button type="button" class="linkish small" id="refresh-now">Refresh now</button><span class="muted small" id="refresh-msg" role="status"></span>' : ''}
</p>`;
}

// Coaches: pull the Sheet's latest right now (a few seconds), then redraw the page.
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest && ev.target.closest('#refresh-now');
  if (!b || b.disabled) return;
  const msg = document.getElementById('refresh-msg');
  b.disabled = true; if (msg) msg.textContent = ' Checking the Sheet…';
  try {
    const r = await fetch('/api/refresh-now', { method: 'POST', credentials: 'same-origin' });
    if (!r.ok) throw new Error('no');
    await route();
  } catch {
    b.disabled = false; if (msg) msg.textContent = ' The Sheet did not answer. Try again in a minute.';
  }
});

// Click the name card for the menu: Log out, and for coaches Change password.
const userMenu = document.getElementById('user-menu'), userBtn = document.getElementById('usercard-btn');
function setUserMenu(open) { userMenu.hidden = !open; userBtn.setAttribute('aria-expanded', String(open)); }
userBtn.onclick = (ev) => { ev.stopPropagation(); setUserMenu(userMenu.hidden); };
document.addEventListener('click', (ev) => { if (!userMenu.hidden && !ev.target.closest('#user-menu')) setUserMenu(false); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !userMenu.hidden) { setUserMenu(false); userBtn.focus(); } });
document.getElementById('um-logout').onclick = () => { setUserMenu(false); signOut(); };
const pwDialog = document.getElementById('pw-dialog'), pwMsg = document.getElementById('pw-msg');
document.getElementById('um-password').onclick = () => {
  setUserMenu(false); closeMenu();
  document.getElementById('pw-form').reset(); pwMsg.textContent = ''; pwMsg.className = 'error small';
  pwDialog.showModal ? pwDialog.showModal() : pwDialog.setAttribute('open', '');
  document.getElementById('pw-current').focus();
};
document.getElementById('pw-cancel').onclick = () => pwDialog.close();
document.getElementById('pw-form').onsubmit = async (ev) => {
  ev.preventDefault();
  const cur = document.getElementById('pw-current').value, nx = document.getElementById('pw-new').value, again = document.getElementById('pw-again').value;
  pwMsg.className = 'error small';
  if (nx !== again) { pwMsg.textContent = 'The two new passwords do not match.'; return; }
  const btn = document.getElementById('pw-save'); btn.disabled = true; pwMsg.textContent = '';
  try {
    const res = await fetch('/api/password', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ current: cur, next: nx }) });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) { pwDialog.close(); setSession(null); showLogin('You were signed out. Please sign in again.'); return; }
    if (!res.ok) { pwMsg.textContent = body.error || 'Could not save the password.'; return; }
    pwMsg.className = 'good-text small'; pwMsg.textContent = 'Saved. Use it the next time you sign in.';
    document.getElementById('pw-form').reset();
    setTimeout(() => { if (pwDialog.open) pwDialog.close(); }, 1500);
  } catch { pwMsg.textContent = 'Could not reach the site. Check your connection and try again.'; }
  finally { btn.disabled = false; }
};

function wireFooter() {
  const b = document.getElementById('signout');
  if (b) b.onclick = signOut;
}

function showError(err) {
  if (err.message === 'signin') return;
    app.innerHTML = `<div class="card"><p class="error">${esc(err.message)}</p><button class="btn ghost" id="retry">Try again</button></div>`;
  document.getElementById('retry').onclick = () => { app.innerHTML = SKELETON; route(); };
}

// ---- tooltips --------------------------------------------------------------

function wireTips(root) {
  root.querySelectorAll('[data-tip]').forEach((el) => {
    const show = (ev) => {
      tip.innerHTML = el.dataset.tip;
      tip.hidden = false;
      const x = ev.clientX ?? el.getBoundingClientRect().left, y = ev.clientY ?? el.getBoundingClientRect().top;
      const w = tip.offsetWidth;
      tip.style.left = Math.min(Math.max(8, x - w / 2), window.innerWidth - w - 8) + 'px';
      tip.style.top = Math.max(8, y - tip.offsetHeight - 12) + 'px';
    };
    el.addEventListener('pointermove', show);
    el.addEventListener('pointerdown', show);
    el.addEventListener('pointerleave', (ev) => { if (ev.pointerType !== 'touch') tip.hidden = true; });   // touch: stays until the next tap elsewhere
  });
}

// A tooltip opened by touch never gets pointerleave, so the next tap anywhere else (or a scroll) closes it.
document.addEventListener('pointerdown', (ev) => { if (!ev.target.closest('[data-tip]')) tip.hidden = true; });
window.addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });

// ---- charts --------------------------------------------------------------

/**
 * Stacked weekly bars: practice + OYO minutes. rows: [{ weekStart, practice, oyo }].
 * load (optional, same weeks): [{ rpe, trailing, changePct, flag }]; trailing and
 * flag only reach coaches, who see the 3-week average as a tick and jumps marked.
 */
function weeklyChart(rows, caption, load = null, tall = false) {
  const narrow = window.innerWidth < 600;
  const W = narrow ? 380 : 640, H = narrow ? 200 : tall ? 460 : 220, padL = 34, padB = 26, padT = 10;
  const max = Math.max(60, ...rows.map((r, i) => Math.max(r.practice + r.oyo, (load && load[i].trailing) || 0)));
  const step = max > 600 ? 240 : max > 240 ? 120 : 60;
  const top = Math.ceil(max / step) * step;
  const y = (v) => padT + (H - padT - padB) * (1 - v / top);
  const bw = (W - padL) / rows.length;
  const barW = Math.min(44, bw * 0.6);
  let grid = '';
  for (let v = 0; v <= top; v += step) {
    grid += `<line class="grid-line" x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/>` +
      `<text class="axis" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${v / 60}h</text>`;
  }
  const bars = rows.map((r, i) => {
    const x = padL + i * bw + (bw - barW) / 2;
    const p = r.practice, o = r.oyo;
    const yp = y(p), yo = y(p + o);
    const l = load && load[i];
    const label = `<b>Week of ${fmtDate(r.weekStart)}</b><br>Practice ${fmtMin(p)}<br>OYO ${fmtMin(o)}<br>Total ${fmtMin(p + o)}` +
      (l && l.trailing !== null && l.trailing !== undefined ? `<br>${l.trailingWeeks}-week average before: ${fmtMin(l.trailing)}${l.changePct === null ? '' : ` (${l.changePct > 0 ? '+' : ''}${l.changePct}%)`}` : '');
    const gap = o > 0 && p > 0 ? 2 : 0;
    const cx = padL + i * bw + bw / 2;
    const tick = l && l.trailing ? `<line class="avg-tick" x1="${cx - barW / 2 - 4}" x2="${cx + barW / 2 + 4}" y1="${y(l.trailing)}" y2="${y(l.trailing)}"/>` : '';
    const flag = l && l.flag ? `<text class="flag-label" x="${cx}" y="${Math.max(padT + 10, Math.min(y(p + o), l.trailing ? y(l.trailing) : H) - 5)}" text-anchor="middle">▲${l.changePct}%</text>` : '';
    return `<g data-tip="${esc(label)}">
      <rect x="${padL + i * bw}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"/>
      ${p > 0 ? `<rect x="${x}" y="${yp}" width="${barW}" height="${Math.max(0, y(0) - yp)}" fill="var(--series-1)" rx="${o > 0 ? 0 : 4}"/>` : ''}
      ${o > 0 ? `<rect x="${x}" y="${yo}" width="${barW}" height="${Math.max(0, yp - yo - gap)}" fill="var(--series-2)" rx="4"/>` : ''}
      ${tick}${flag}
      <text class="axis" x="${cx}" y="${H - 8}" text-anchor="middle">${fmtDate(r.weekStart, { month: 'numeric', day: 'numeric' })}</text>
    </g>`;
  }).join('');
  const coachLoad = load && load.some((l) => l.trailing !== undefined);
  const table = `<details class="small"><summary class="muted">Show as a table</summary><div class="table-wrap"><table class="chart-table">
    <tr><th>Week of</th><th class="r">Practice</th><th class="r">OYO</th><th class="r">Total</th>${coachLoad ? '<th class="r">vs average</th>' : ''}</tr>
    ${rows.map((r, i) => `<tr><td>${fmtDate(r.weekStart, { month: 'short', day: 'numeric' })}</td><td class="r">${fmtMin(r.practice)}</td><td class="r">${fmtMin(r.oyo)}</td><td class="r">${fmtMin(r.practice + r.oyo)}</td>
      ${coachLoad ? `<td class="r">${load[i].changePct === null ? '' : `${load[i].flag ? '▲ ' : ''}${load[i].changePct > 0 ? '+' : ''}${load[i].changePct}%`}</td>` : ''}</tr>`).join('')}
  </table></div></details>`;
  return `<div class="chart">
    <div class="legend"><span><i style="background:var(--series-1)"></i>Practice</span><span><i style="background:var(--series-2)"></i>OYO</span>${coachLoad ? '<span><i class="tick-key"></i>Average of the 3 weeks before</span><span class="flag-label">▲ jump</span>' : ''}</div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(caption)}">${grid}${bars}</svg>${table}</div>`;
}

/** One 100% bar of minutes by zone, easy (Aerobic) to hard (Anaerobic). */
function zoneBar(z) {
  const zones = ['Aerobic', '2k Threshold', "20' Threshold", 'Anaerobic'];
  const total = zones.reduce((s, k) => s + (z[k] || 0), 0);
  if (!total) return '<p class="empty">No sessions logged yet.</p>';
  const seg = zones.map((k, i) => {
    const share = (100 * (z[k] || 0)) / total;
    return share > 0 ? `<div style="flex:${share};background:var(--seq-${i + 1})" data-tip="${k}: ${fmtMin(z[k])} (${Math.round(share)}%)"></div>` : '';
  }).join('');
  const key = zones.map((k, i) => `<div><span class="legend"><span><i style="background:var(--seq-${i + 1})"></i>${k}</span></span>
    <b>${Math.round((100 * (z[k] || 0)) / total)}%</b><span class="muted">${fmtMin(z[k] || 0)}</span></div>`).join('');
  return `<div class="stack" role="img" aria-label="Minutes by training zone">${seg}</div><div class="zones-key">${key}</div>`;
}

/**
 * One series by week as a line with dots; weeks with no value leave a gap.
 * points: [{ weekStart, value }]. invert puts lower values on top (faster splits).
 */
function lineChart(points, { caption, fmt, invert = false, pad = 1, tipLabel, min = null, max = null }) {
  const have = points.filter((p) => p.value !== null && p.value !== undefined);
  if (!have.length) return '<p class="empty">Nothing logged yet.</p>';
  const narrow = window.innerWidth < 600;
  const W = narrow ? 380 : 640, H = 150, padL = 44, padB = 24, padT = 12, padR = 8;
  const lo = min ?? Math.min(...have.map((p) => p.value)) - pad, hi = max ?? Math.max(...have.map((p) => p.value)) + pad;
  const y = (v) => padT + (H - padT - padB) * (invert ? (v - lo) / (hi - lo) : 1 - (v - lo) / (hi - lo));
  const bw = (W - padL - padR) / points.length;
  const x = (i) => padL + i * bw + bw / 2;
  const grid = [lo, (lo + hi) / 2, hi].map((v) => `<line class="grid-line" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/>` +
    `<text class="axis" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`).join('');
  let path = '', pen = false;
  points.forEach((p, i) => {
    if (p.value === null || p.value === undefined) { pen = false; return; }
    path += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`;
    pen = true;
  });
  const dots = points.map((p, i) => `<g data-tip="${esc(`<b>Week of ${fmtDate(p.weekStart)}</b><br>${tipLabel}: ${p.value === null || p.value === undefined ? 'none' : fmt(p.value)}`)}">
      <rect x="${padL + i * bw}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"/>
      ${p.value === null || p.value === undefined ? '' : `<circle cx="${x(i)}" cy="${y(p.value)}" r="4.5" class="dot-mark"/>`}
      <text class="axis" x="${x(i)}" y="${H - 6}" text-anchor="middle">${fmtDate(p.weekStart, { month: 'numeric', day: 'numeric' })}</text></g>`).join('');
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(caption)}">${grid}<path d="${path}" class="line-mark"/>${dots}</svg></div>`;
}

function tile(label, value, sub = '') {
  return `<div class="tile"><div class="label">${label}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
}

// ---- pages ---------------------------------------------------------------

function showLogin(note = '') {
  practiceBox.hidden = true;
  document.getElementById('nav').hidden = true;
  document.getElementById('menu').hidden = true;
  document.body.classList.remove('authed');
  document.documentElement.classList.add('out');
  document.getElementById('tabbar').hidden = true;
  closeMenu();
  app.innerHTML = `<div class="login card">
    <h1>Whitman Girls Rowing</h1>
    ${note ? `<p class="notice" role="status">${esc(note)}</p>` : ''}
    <form id="login">
      <label for="name" class="small">Name</label>
      <input id="name" autocomplete="username" autocapitalize="words" spellcheck="false">
      <label for="pw" class="small">Password</label>
      <input id="pw" type="password" autocomplete="current-password" required>
      <button class="btn" type="submit" id="signin"><span class="spinner" aria-hidden="true"></span><span class="label">Sign in</span></button>
      <p id="login-err" class="error small" role="alert"></p>
    </form>
    <p class="small login-links"><a href="/guide" target="_blank" rel="noopener">How logging works</a></p></div>`;
  document.getElementById('login').onsubmit = async (ev) => {
    ev.preventDefault();
    const err = document.getElementById('login-err');
    err.textContent = '';
    const btn = document.getElementById('signin');
    if (btn.disabled) return;
    btn.disabled = true; btn.classList.add('busy'); btn.querySelector('.label').textContent = 'Signing in…';
    const done = (msg) => { btn.disabled = false; btn.classList.remove('busy'); btn.querySelector('.label').textContent = 'Sign in'; err.textContent = msg; };
    let res, body;
    try {
      res = await fetch('/api/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: document.getElementById('name').value, password: document.getElementById('pw').value })
      });
      body = await res.json().catch(() => ({}));
    } catch { return done('Could not reach the site. Check your connection and try again.'); }
    if (res.status === 429) return done('Too many sign-ins from this network right now. Wait a minute and try again.');
    if (body.mustChange && res.status === 200) { done(''); return chooseLoginPassword(document.getElementById('name').value, document.getElementById('pw').value); }
    if (!res.ok) return done(body.error || 'Could not sign in.');
    store.set(OLD_ME_KEY, null);
    setSession(null);
    const back = returnTo; returnTo = '';
    if (back && back !== '#/') { if (location.hash === back) route(); else location.hash = back; } else { location.hash = '#/'; route(); }
  };
}

/** Athlete first sign-in or after a coach reset (David, 2026-11-12): choose a password of 6 or more characters before the session starts. */
function chooseLoginPassword(name, current) {
  const card = app.querySelector('.login');
  card.innerHTML = `<h1>Choose Your Password</h1>
    <form id="choosepw">
      <label for="npw" class="small">New password</label>
      <input id="npw" type="password" autocomplete="new-password" required minlength="6">
      <label for="npw2" class="small">Type it again</label>
      <input id="npw2" type="password" autocomplete="new-password" required minlength="6">
      <button class="btn" type="submit" id="savepw"><span class="spinner" aria-hidden="true"></span><span class="label">Save and sign in</span></button>
      <p id="choose-err" class="error small" role="alert"></p>
    </form>`;
  document.getElementById('npw').focus();
  document.getElementById('choosepw').onsubmit = async (ev) => {
    ev.preventDefault();
    const err = document.getElementById('choose-err'), btn = document.getElementById('savepw');
    const a = document.getElementById('npw').value, b = document.getElementById('npw2').value;
    err.textContent = '';
    if (a.trim().length < 6) { err.textContent = 'Your password needs at least 6 characters.'; return; }
    if (a !== b) { err.textContent = 'The two passwords do not match.'; return; }
    if (btn.disabled) return;
    btn.disabled = true; btn.classList.add('busy');
    const fail = (msg) => { btn.disabled = false; btn.classList.remove('busy'); err.textContent = msg; };
    let res, out;
    try {
      res = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password: current, newPassword: a }) });
      out = await res.json().catch(() => ({}));
    } catch { return fail('Could not reach the site. Check your connection and try again.'); }
    if (res.status === 401) return showLogin('That did not work. Please sign in again.');
    if (!res.ok) return fail(out.error || 'Could not save your password.');
    store.set(OLD_ME_KEY, null);
    setSession(null);
    const back = returnTo; returnTo = '';
    if (back && back !== '#/') { if (location.hash === back) route(); else location.hash = back; } else { location.hash = '#/'; route(); }
  };
}

async function showTeam() {
  const [t, wk] = await Promise.all([api('/api/team'), api('/api/week').catch(() => null)]);
  setNav('team');
  let squad = store.get(SQUAD_KEY) || 'all';
  let nlTab = 'today';
  const render = () => {
    const g = t.groups[squad];
    const w = g.week;
    app.innerHTML = `${staleNote(t.meta)}
      <div class="head"><div><div class="eyebrow">Week of ${fmtDate(t.weekStart)} · ${g.rowers} rowers</div><h1>Team</h1></div>
        <div class="seg" role="group" aria-label="Squad">${['all', 'varsity', 'novice'].map((k) =>
          `<button data-sq="${k}" aria-pressed="${k === squad}">${k === 'all' ? 'All' : k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div></div>
      ${teamTodayCard(wk, squad)}
      <div class="grid">
        ${tile('Practice Completion', w.completionPct === null ? '–' : w.completionPct + '%', `${w.practicesDone} of ${w.practicesExpected} this week`)}
        ${tile('Season Completion', g.season.completionPct === null ? '–' : g.season.completionPct + '%', 'since Jul 1')}
        ${tile('Training This Week', fmtMin(w.avgPerRower), 'average per rower')}
        ${tile('OYO Goal Met', `${w.oyoMetRequired}/${g.rowers}`, `${w.oyoElite} at Elite · ${w.oyoLogged} logged OYO`)}
      </div>
      ${(() => {
        const weekly = `<div class="card"><h2>Weekly Training</h2><p class="muted small">Average per rower, weighted minutes</p>
        ${weeklyChart(g.weekly.map((r) => ({ weekStart: r.weekStart, practice: r.practiceAvg, oyo: r.oyoAvg })), 'Weekly training minutes per rower', null, !!t.splits)}</div>`;
        const intensity = `<div class="card"><h2>Intensity, Last 4 Weeks</h2>${zoneBar(g.zones)}</div>`;
        const logs = `<div class="card"><h2>Latest Logs</h2>${recentList(t)}</div>`;
        // Athletes have no split averages, so Weekly training and Intensity sit side by side and Latest logs spans the row (David, 2026-11-16).
        // Beside Weekly training the zones list one per row, so the box fills its height (layout review, 2026-11-16).
        if (!t.splits) return `<div class="two">${weekly}${intensity.replace('<div class="card">', '<div class="card zone-card">')}</div>${t.notLogged ? notLoggedCard(t.notLogged, squad, nlTab) : ''}${logs}`;
        // Coaches: Intensity is short, so it and Latest logs each take the full width (David, 2026-11-16).
        return `<div class="two">${splitsCard(t.splits)}${weekly}</div>${t.notLogged ? notLoggedCard(t.notLogged, squad, nlTab) : ''}${intensity}${logs}`;
      })()}${footer(t.meta)}`;
    app.querySelectorAll('[data-nl]').forEach((b) => { b.onclick = () => { nlTab = b.dataset.nl; render(); }; });
    app.querySelectorAll('[data-sq]').forEach((b) => { b.onclick = () => { squad = b.dataset.sq; store.set(SQUAD_KEY, squad); render(); }; });
    wireTips(app);
    wireFooter();
  };
  render();
}

/** Coaches only: average season-best split for each group, 2k and 20' together (David, 2026-10-25). */
function splitsCard(s) {
  // Split sits under the time or meters, so the table fits a phone and the half-width box without side scrolling (David, 2026-11-16).
  const two = (main, split) => (main === null ? '–' : `${main}${split === null ? '' : `<div class="muted small">${fmtTime(split)}</div>`}`);
  return `<div class="card"><h2>Average Season-Best Results</h2>
    <div class="table-wrap"><table class="avg-results"><tr><th>Group</th><th class="r">2k<div class="small">time / split</div></th><th class="r">20'<div class="small">meters / split</div></th><th class="r">Avg stars</th></tr>
    ${s.groups.map((g) => `<tr><td>${esc(g.label)}</td>
      <td class="r">${two(g.twoK.avgTime === null ? null : fmtTime(g.twoK.avgTime), g.twoK.avgSplit)}</td>
      <td class="r">${two(g.twenty.avgMeters === null ? null : fmtNum(g.twenty.avgMeters), g.twenty.avgSplit)}</td>
      <td class="r">${g.avgStars === null ? '–' : g.avgStars.toFixed(1)}</td></tr>`).join('')}
    </table></div></div>`;
}

/**
 * Team page: today's workout for the chosen squad (an athlete always sees
 * her own, with her targets). Nothing today: the next scheduled day this week.
 */
/** Coaches: who has not logged, by Today, Yesterday or Week, for the chosen squad (David, 2026-12-02). */
function notLoggedCard(nl, squad, tab = 'today') {
  const inSq = (r) => squad === 'all' || r.squad.toLowerCase() === squad;
  const tabs = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Week']];
  const dayBody = (d) => {
    if (!d.planned) return { n: 0, html: '<p class="muted">No workout assigned.</p>' };
    const none = d.none.filter(inSq), part = d.partial.filter(inSq);
    const names = (l) => l.map((r) => `<a href="#/athlete/${esc(r.id)}">${esc(r.name)}</a>`).join(' · ');
    const html = none.length || part.length
      ? `${part.length ? `<h3 class="nl-h">Partial <span class="pill">${part.length}</span></h3><ul class="nl-list">${part.map((r) => `<li><a href="#/athlete/${esc(r.id)}">${esc(r.name)}</a> <span class="muted small">missing ${r.missing.map(esc).join(', ')}</span></li>`).join('')}</ul>` : ''}${none.length ? `<h3 class="nl-h">None <span class="pill warn">${none.length}</span></h3><p class="small">${names(none)}</p>` : ''}`
      : '<p class="muted">Everyone has logged.</p>';
    return { n: none.length + part.length, html };
  };
  let n, body;
  if (tab === 'week') {
    const list = nl.rowers.filter(inSq);
    n = list.length;
    body = list.length ? `<p class="small">${list.map((r) => `<a href="#/athlete/${esc(r.id)}">${esc(r.name)}</a>`).join(' · ')}</p><p class="muted small">Nothing logged since Monday ${fmtDate(nl.weekStart)}.</p>` : '<p class="muted">Everyone has logged this week.</p>';
  } else {
    const d = nl[tab] ? dayBody(nl[tab]) : { n: 0, html: '' };
    n = d.n; body = d.html;
  }
  return `<div class="card nl-card"><div class="ins-head"><h2>Not Logged Yet <span class="pill ${n ? 'warn' : 'good'}">${n}</span></h2>
    <div class="seg" role="group" aria-label="Period">${tabs.map(([k, l]) => `<button type="button" data-nl="${k}" aria-pressed="${k === tab}">${l}</button>`).join('')}</div></div>${body}</div>`;
}

function teamTodayCard(wk, squad) {
  if (!wk) return '';
  // An athlete's week is already her squad only; coaches follow the squad switch.
  const noviceOwn = (d, x) => squad === 'novice' && /^varsity$/i.test(x.squad) && !wk.days.some((dd) => dd.day === d && dd.sessions.some((y) => y.session === x.session && /^novice$/i.test(y.squad)));
  const forSquad = (x, d) => !!wk.athlete || squad === 'all' || !/^(varsity|novice)$/i.test(x.squad) || x.squad.toLowerCase() === squad || noviceOwn(d, x);
  const days = wk.days.filter((d) => d.day >= wk.today).map((d) => ({ ...d, sessions: d.sessions.filter((x) => forSquad(x, d.day)) })).filter((d) => d.sessions.length);
  const d = days[0];
  const title = !d ? 'Today' : d.day === wk.today ? 'Today' : `Next: ${fmtDay(d.day)}`;
  const body = d ? d.sessions.map((x) => sessionBlock({ ...x, results: undefined }, !!wk.athlete)).join('')
    : '<p class="muted small">Nothing scheduled for the rest of this week.</p>';
  return `<div class="card today"><h2>${d ? `<a class="title-link" href="#/week" aria-label="Open ${esc(title)} in Week">${title}<span class="go" aria-hidden="true"> ›</span></a>` : title}</h2>${body}<p class="small"><a href="#/week">The whole week</a></p></div>`;
}

function recentList(t) {
  const names = Object.fromEntries(t.athletes.map((a) => [a.id, a.name]));
  if (!t.recent.length) return '<p class="empty">Nothing logged yet.</p>';
  // Activity sits under the name so the table fits a phone (David, 2026-10-28).
  // Full width on desktop: two columns of logs, so date, name and time stay close together (layout review, 2026-11-16).
  return `<div class="recent-list">${t.recent.map((r) => `<div class="recent-row">
    <span class="muted">${fmtDate(r.date)}</span><span><a href="#/athlete/${esc(r.athleteId)}">${esc(names[r.athleteId] || '')}</a>
    <span class="muted small" style="display:block">${esc(r.test ? r.mainSet : r.type)}${r.activity && r.activity !== 'Erg (RowErg)' ? ' · ' + esc(r.activity) : ''}${r.drag ? ' · drag ' + r.drag : ''}</span></span>
    <span class="r num">${fmtMin(r.minutes)}</span></div>`).join('')}</div>`;
}

async function showAthletes() {
  // Coaches see a Concept2 icon next to each athlete connected to Logbook (David, 2026-11-12). A failed lookup just hides the icons.
  const [t, c2] = await Promise.all([api('/api/team'), isCoach() ? api('/api/concept2/status').catch(() => null) : null]);
  const linked = new Set(c2 && Array.isArray(c2.connected) ? c2.connected.map((c) => c.id) : []);
  setNav('athletes');
  const mine = me();
  app.innerHTML = `<div class="head"><div><div class="eyebrow">${t.athletes.length} rowers</div><h1>Athletes</h1></div>
    <div class="hrow"><div class="seg" role="group" aria-label="Squad">${['all', 'varsity', 'novice'].map((k) => `<button type="button" data-asq="${k}" aria-pressed="${k === 'all'}">${k === 'all' ? 'All' : k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
    <div style="min-width:200px"><input type="search" id="q" placeholder="Find a name" aria-label="Find a name"></div></div></div>
    ${['Varsity', 'Novice'].map((sq) => `<div class="card" data-squad="${sq.toLowerCase()}"><h2>${sq}</h2><div class="athletes">
      ${t.athletes.filter((a) => a.squad === sq).map((a) => `<a href="#/athlete/${esc(a.id)}" data-name="${esc(a.name.toLowerCase())}">
        <span>${esc(a.name)}${mine && mine.id === a.id ? ' (you)' : ''}${a.stars === null ? '' : `<span class="stars small" role="img" aria-label="${starWord(a.stars)}">${starText(a.stars)}</span>`}${linked.has(a.id) ? '<img class="c2" src="/icons/concept2.png" alt="Connected to Concept2 Logbook" title="Connected to Concept2 Logbook" width="18" height="18">' : ''}</span><span class="pill">${esc(a.grade)}</span></a>`).join('')}
    </div></div>`).join('')}${footer(t.meta)}`;
  let asq = 'all';
  pageUi = () => ({ page: 'athletes', asq, q: document.getElementById('q').value });
  const filter = () => {
    const q = document.getElementById('q').value.trim().toLowerCase();
    app.querySelectorAll('.athletes a').forEach((a) => { a.hidden = !!q && !a.dataset.name.includes(q); });
    app.querySelectorAll('[data-squad]').forEach((c) => { c.hidden = asq !== 'all' && c.dataset.squad !== asq; });
  };
  document.getElementById('q').oninput = filter;
  app.querySelectorAll('[data-asq]').forEach((b) => { b.onclick = () => { asq = b.dataset.asq; app.querySelectorAll('[data-asq]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); filter(); }; });
  const back = restoreUi && restoreUi.ui && restoreUi.ui.page === 'athletes' ? restoreUi.ui : null;
  if (back) {
    if (['all', 'varsity', 'novice'].includes(back.asq)) asq = back.asq;
    document.getElementById('q').value = String(back.q || '');
    app.querySelectorAll('[data-asq]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.asq === asq)));
    filter();
  }
  wireFooter();
}

async function showAthlete(id) {
  const v = await api('/api/athlete/' + encodeURIComponent(id));
  const a = v.athlete, w = v.week, s = v.season;
  const mine = me();
  setNav(mine && mine.id === id ? 'me' : 'athletes');
  // Fixed 3 h scale (Required 1 h, Elite 2 h); a bar stops at the end (David, 2026-10-28). Other goals (break weeks) scale to 1.5 x Elite.
  const oyoMax = Math.max(180, a.oyoElite * 1.5);
  const oyoText = { elite: 'Elite reached', required: 'Required met', short: `${fmtMin(Math.max(0, a.oyoRequired - w.oyoMin))} to Required` }[w.oyoStatus];
  const toElite = w.oyoStatus === 'elite' ? '' : ` · ${fmtMin(Math.max(0, a.oyoElite - w.oyoMin))} to Elite`;
  const makeups = v.openMakeups.length ? `<div class="card" data-fold="makeups"><h2>Make-Ups Open</h2>
      ${v.openMakeups.map((m) => `<p><b>Missed ${fmtDay(m.date)}</b>: make it up by <b>${fmtDay(m.makeUpBy)}</b> <span class="pill warn">${daysLeft(m.makeUpBy, v.today)}</span></p>
        ${m.sessions.length ? m.sessions.map((s) => sessionBlock(s, true)).join('') : '<p class="muted small">No workout was published for this day.</p>'}`).join('')}</div>` : '';
  const madeUp = v.madeUp && v.madeUp.length ? `<div class="card"><h2>Made Up</h2>
      ${v.madeUp.map((m) => `<p>${fmtDay(m.date)} practice <span class="pill good">Made up ${fmtDate(m.makeupDate)} ✓</span></p>`).join('')}</div>` : '';
  app.innerHTML = `${staleNote(v.meta)}
    <div class="head"><div><div class="eyebrow">${esc(a.squad)} · ${esc(a.grade)}${a.active ? '' : ' · inactive'}${v.coach && !v.own ? ' · coach view' : ''}</div><h1>${esc(v.fullName || a.name)}</h1>${s.completionPct === null ? '' : `<p class="muted">Completion ${s.completionPct}% this season</p>`}</div>
      ${v.own ? '<button class="linkish small" id="not-you">Not you? Sign out</button>' : ''}</div>
    ${v.own || v.coach ? gmsCard(v.gms, v.coach, v.gmsSummary, v.bests, v.starKey) : starsLine(v.gms)}
    ${v.own || v.coach ? todayCard(v.todayPlan, v.own ? null : id) : ''}
    ${v.own || v.coach ? '<div id="logbook-card"></div><div id="strava-card"></div>' : ''}
    <div class="card"><h2>OYO This Week: ${fmtMin(w.oyoMin)} <span class="pill ${w.oyoStatus === 'short' ? '' : 'good'}">${oyoText}${toElite}</span>${a.breakWeek ? ' <span class="pill">Break week</span>' : ''}</h2>
      <div class="meter" role="img" aria-label="OYO ${Math.round(w.oyoMin)} of ${a.oyoRequired} required, ${a.oyoElite} elite">
        <div class="fill" style="width:${Math.min(100, (100 * w.oyoMin) / oyoMax)}%"></div>
        <div class="mark" style="left:${(100 * a.oyoRequired) / oyoMax}%"><span>Required ${a.oyoRequired}m</span></div>
        <div class="mark" style="left:${(100 * a.oyoElite) / oyoMax}%"><span>Elite ${a.oyoElite}m</span></div>
      </div></div>
    <div class="grid">
      ${tile('Practices This Week', `${w.practicesDone}/${w.practicesExpected}`, fmtMin(w.practiceMin) + ' weighted')}
      ${tile('Season Completion', s.completionPct === null ? '–' : s.completionPct + '%', `${s.practicesDone} of ${s.practicesExpected}${s.makeupsDone ? ` · ${s.makeupsDone} make-up${s.makeupsDone > 1 ? 's' : ''}` : ''}${s.partials === undefined ? '' : `<br>${s.partials} partial${s.partials === 1 ? '' : 's'}`}`)}
      ${tile('Practice Streak', v.streaks.practices, 'in a row')}
      ${tile('OYO Goal Streak', v.streaks.oyoWeeks, v.streaks.oyoWeeks === 1 ? 'week' : 'weeks in a row')}
      ${tile('Season Training', fmtMin(s.trainingMin).replace(/m$/, ' min'), fmtNum(s.meters) + ' meters')}
      ${v.insights ? monthTile(v.insights.month, v.today) : ''}
    </div>
    ${makeups}${madeUp}
    <div class="card" data-fold="best"><h2>Best Results</h2>${bestsTable(v)}</div>
    ${v.own || v.coach ? pacingCard(v.pacing) : ''}
    <div class="card" data-fold="weekly"><h2>Weekly Training (weighted minutes)</h2>${weeklyChart(v.weekly, 'Weekly training minutes', v.insights && v.insights.load)}
      ${v.insights ? loadNote(v.insights, v.coach) : ''}</div>
    ${v.insights ? progressCard(v.insights, v.coach) : ''}
    <div class="two">
      <div class="card"><h2>Intensity, Last 4 Weeks</h2>${zoneBar(v.zones)}</div>
      <div class="card"><h2>Last 10 Practices</h2><div class="dots">
        ${v.recentPractices.slice().reverse().map((r) => `<span class="dot ${r.how === 'Make-up' ? 'mu' : r.how === 'Modified' ? 'mod' : r.done ? 'done' : ''}"
          data-tip="${esc(fmtDay(r.date) + ': ' + (r.how === 'Make-up' ? 'made up ' + fmtDate(r.makeupDate) : r.how === 'Full' ? 'Completed' : r.how))}">${r.how === 'Modified' ? '<b>' : ''}${new Date(r.date + 'T12:00:00').getDate()}${r.how === 'Modified' ? '</b>' : ''}</span>`).join('')}
      </div></div>
    </div>
    <div class="card" data-fold="tests"><h2>Tests</h2>${testsTable(v.tests)}</div>
    ${v.own || v.coach ? workoutsCard(v.workouts, v.yearStart) : `<div class="card"><h2>Recent Sessions</h2>${sessionsTable(v.sessions)}</div>`}${footer(v.meta)}`;
  const notYou = document.getElementById('not-you');
  if (notYou) notYou.onclick = signOut;
  if (v.own || v.coach) { loadLogbookCard(id, !!v.own); loadStravaCard(id, !!v.own); }
  app.querySelectorAll('tr.session-row').forEach((tr) => { tr.onclick = () => { tr.nextElementSibling.hidden = !tr.nextElementSibling.hidden; }; });
  app.querySelectorAll('button.more-toggle').forEach((b) => {
    b.onclick = () => { const d = b.nextElementSibling; d.hidden = !d.hidden; b.textContent = d.hidden ? 'Show more' : 'Show less'; };
  });
  wireTips(app);
  wireFooter();
  wireWorkouts(v.workouts, v.yearStart);
  wirePacing(v.pacing);
  makeFoldable(app);
}

// ---- collapsible boxes on the athlete page (David, 2026-11-30) ----
// Tap a box title to open or close it. The choice is remembered on this device.
// To change which boxes start open, edit FOLD_OPEN_BY_DEFAULT. GMS and the other top cards never fold.
const FOLD_OPEN_BY_DEFAULT = ['makeups'];
const FOLD_TARGETS = '[data-fold], #pacing, #my-workouts';
const foldKey = (el) => el.dataset.fold || el.id;

function foldGet(key) {
  try { const x = localStorage.getItem('fold:' + key); if (x === '1' || x === '0') return x === '1'; } catch { /* storage blocked */ }
  return FOLD_OPEN_BY_DEFAULT.includes(key);
}
function foldSet(key, open) { try { localStorage.setItem('fold:' + key, open ? '1' : '0'); } catch { /* storage blocked */ } }

function makeFoldable(root) {
  root.querySelectorAll(FOLD_TARGETS).forEach((card) => {
    const h = card.querySelector(':scope > h2');
    if (!h || card.classList.contains('fold')) return;
    const key = foldKey(card);
    const body = document.createElement('div');
    body.className = 'fold-body';
    while (h.nextSibling) body.appendChild(h.nextSibling);
    card.appendChild(body);
    card.classList.add('fold');
    h.classList.add('fold-head');
    h.tabIndex = 0;
    h.setAttribute('role', 'button');
    h.insertAdjacentHTML('beforeend', '<span class="chev" aria-hidden="true"></span>');
    const set = (open) => { body.hidden = !open; card.classList.toggle('is-open', open); h.setAttribute('aria-expanded', String(open)); };
    set(foldGet(key));
    const toggle = () => { const open = body.hidden; set(open); foldSet(key, open); };
    h.onclick = toggle;
    h.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
  });
}

// ---- my workouts: filter by zone and school year, click in for splits -----

const WORKOUT_ZONES = ['Aerobic', '2k Threshold', "20' Threshold", 'Anaerobic'];
const workoutFilter = { year: 'current', zone: '' };   // remembered while the page is open

function workoutsCard(rows, yearStart) {
  return `<div class="card" id="my-workouts"><h2>My Workouts</h2>
    <div class="workout-tools">
      <div class="seg" role="group" aria-label="School year">
        <button type="button" data-year="current" aria-pressed="true">This school year</button>
        <button type="button" data-year="all" aria-pressed="false">All</button></div>
      <div class="seg" role="group" aria-label="Zone">
        ${['', ...WORKOUT_ZONES].map((z) => `<button type="button" data-zone="${z}" aria-pressed="${z === '' ? 'true' : 'false'}">${z || 'All zones'}</button>`).join('')}</div>
    </div>
    <div id="workout-list">${workoutList(rows, yearStart)}</div></div>`;
}

/** Rows for the current filter. Zone filter is on the Zone tag (Aerobic, 2k Threshold, 20' Threshold, Anaerobic). */
function workoutList(rows, yearStart) {
  const shown = rows.filter((r) => (workoutFilter.year === 'all' || r.date >= yearStart) && (!workoutFilter.zone || r.zone === workoutFilter.zone));
  if (!shown.length) return '<p class="muted">No workouts match these filters.</p>';
  // Activity, zone and drag sit under the type so the table fits a phone (David, 2026-10-28).
  return `<div class="table-wrap"><table><tr><th>Date</th><th>Workout</th><th class="r">Min</th><th class="r wtd" data-tip="Weighted minutes: your minutes times the activity weight. Hard work counts in full; easier or lower-intensity work counts for less." tabindex="0">Wtd min</th><th class="r">Meters</th></tr>
    ${shown.map((r) => `<tr><td class="nowrap"><a href="#/workout/${encodeURIComponent(r.id)}">${shortDay(r.date)}</a></td>
      <td><a href="#/workout/${encodeURIComponent(r.id)}">${esc(r.type)}</a>${r.status && r.status !== 'Full' ? ` <span class="pill">${esc(r.status)}</span>` : ''}${r.makeupFor ? ` <span class="muted small">for ${fmtDate(r.makeupFor)}</span>` : ''}
        <div class="muted small">${[r.activity, r.zone, r.drag && `drag ${r.drag}`].filter(Boolean).map((x) => esc(x)).join(' · ')}</div></td>
      <td class="r">${fmtMin(r.minutes)}</td><td class="r">${fmtMin(r.weighted)}</td><td class="r">${r.meters ? fmtNum(r.meters) : ''}</td></tr>
      ${r.screen && r.date >= yearStart ? `<tr class="screen-row"><td colspan="5"><button type="button" class="screen-toggle" data-screen="${esc(r.id)}" aria-expanded="false">Show erg screen</button><div class="screen-box" hidden></div></td></tr>` : ''}`).join('')}
  </table></div>`;
}

/** Short date for list rows: "Oct 23", with "'25" added for another year, so it stays on one line on a phone. */
function shortDay(d) {
  const sameYear = String(d).slice(0, 4) === new Date().toISOString().slice(0, 4);
  return fmtDate(d, { month: 'short', day: 'numeric' }) + (sameYear ? '' : ` '${String(d).slice(2, 4)}`);
}

function wireWorkouts(rows, yearStart) {
  const card = document.getElementById('my-workouts');
  if (!card) return;
  card.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.screen) { toggleScreen(b); return; }
    if (b.dataset.year) workoutFilter.year = b.dataset.year;
    if (b.dataset.zone !== undefined) workoutFilter.zone = b.dataset.zone;
    card.querySelectorAll('[data-year]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.year === workoutFilter.year)));
    card.querySelectorAll('[data-zone]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.zone === workoutFilter.zone)));
    document.getElementById('workout-list').innerHTML = workoutList(rows, yearStart);
    wireTips(card);
  });
}

/** "Show erg screen" under a workout row: loads the workout once, draws the screen, no sideways scroll. */
async function toggleScreen(btn) {
  const box = btn.nextElementSibling;
  const open = btn.getAttribute('aria-expanded') !== 'true';
  btn.setAttribute('aria-expanded', String(open));
  btn.textContent = open ? 'Hide erg screen' : 'Show erg screen';
  box.hidden = !open;
  if (!open || box.dataset.done) return;
  box.innerHTML = '<p class="muted small">Loading…</p>';
  try {
    const v = await api('/api/workout/' + encodeURIComponent(btn.dataset.screen));
    box.innerHTML = (v.detail && screenHtml(v.detail, v.workout.date)) || '<p class="muted small">No screen to show for this workout.</p>';
    box.dataset.done = '1';
  } catch { box.innerHTML = '<p class="muted small">Could not load the screen. Try again.</p>'; }
}

/** One logged workout: totals, and when it is in this school year, each interval against its target. */
async function showWorkout(id) {
  const v = await api('/api/workout/' + encodeURIComponent(id));
  const w = v.workout, d = v.detail;
  const mine = me();
  const own = mine && mine.id === v.athlete.id;
  setNav(own ? 'me' : 'athletes');
  const pills = `${resultPills({ test: w.test || (d && d.test), status: w.status, type: w.type, date: w.date, activity: w.activity, hit: d ? d.hit : null })}`;
  let body;
  if (!d) {
    body = '<p class="muted">Older workout: totals only.</p>';
  } else {
    const rowsHtml = d.pieces.length ? d.pieces.map((p, pi) => {
      const ivs = d.intervals.filter((x) => x.piece === pi);
      return `<tr><td>${esc(p.label)}</td><td class="r target">${p.target ? fmtTarget(p.target) : '<span class="muted">–</span>'}</td>
        <td class="r splits">${workSplits(ivs, d.rowErg, isBike(w))}</td></tr>`;
    }).join('') : '';
    const extra = d.intervals.filter((x) => x.piece === null);
    body = `${d.matches === false ? `<p class="muted small">${esc(d.reason)}</p>` : ''}
      ${d.pieces.length ? `<table class="pieces"><tr><th></th><th class="r">Target</th><th class="r">Logged</th></tr>${rowsHtml}
        ${extra.length ? `<tr><td class="muted">Extra</td><td></td><td class="r splits">${workSplits(extra, d.rowErg, isBike(w))}</td></tr>` : ''}</table>`
        : `<table class="pieces"><tr><th>Interval</th><th class="r">Logged</th></tr>${d.intervals.map((x) => `<tr><td>${x.n}</td><td class="r splits">${workSplits([x], d.rowErg, isBike(w))}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">No intervals logged.</td></tr>'}</table>`}
      <p class="muted small">✓ in range · ↓ under · ↑ over (also on target) · * BikeErg per 1000m</p>`;
  }
  pageParent = { hash: own ? '#/me' : '#/athlete/' + encodeURIComponent(v.athlete.id), label: own ? 'my page' : v.athlete.name };
  app.innerHTML = `${staleNote(v.meta)}
    <div class="head"><div><div class="eyebrow">${fmtDay(w.date)}</div><h1>${esc(v.athlete.name)}</h1></div>
      <a class="btn ghost sm" data-back href="#/athlete/${encodeURIComponent(v.athlete.id)}">‹ Back to ${own ? 'my page' : esc(v.athlete.name)}</a></div>
    <div class="card"><h2>${esc(d && d.workout ? d.workout : w.type)}</h2>
      <div class="result-line">${pills}</div>
      <div class="grid">
        ${tile('Minutes', fmtMin(w.minutes), `${fmtMin(w.weighted)} weighted`)}
        ${tile('Meters', w.meters ? fmtNum(w.meters) : '–', w.zone ? `Zone ${w.zone}` : 'No zone')}
        ${w.drag ? tile('Drag Factor', w.drag, 'from Logbook') : ''}
      </div>
      ${body}</div>
    ${d ? (() => { const h = screenHtml(d, w.date); return h ? `<div class="card"><h2>Logbook Screen</h2>${h}<p class="muted small">Drawn from the logged intervals, not a photo.</p></div>` : ''; })() : ''}
    ${w.photo ? `<div class="card"><h2>Erg Screen</h2>
      <a href="/api/photo/${encodeURIComponent(id)}" target="_blank" rel="noopener"><img class="erg-photo" loading="lazy" alt="Photo of the erg screen for this workout" src="/api/photo/${encodeURIComponent(id)}"></a>
      <p class="muted small">Tap photo to enlarge.</p></div>` : ''}${footer(v.meta)}`;
  wireFooter();
}

/** Each interval's split (or its time and meters for machines without a split), marked against the target. */
function workSplits(list, rowErg, bike = false) {
  if (!list.length) return '<span class="muted">–</span>';
  return list.map((x) => {
    if (!rowErg) return `${fmtTime(x.workS)} · ${x.workM ? fmtNum(x.workM) + ' m' : ''}`;
    return splitsCell([x], bike);
  }).join(' ');
}

// ---- load, effort, progress, consistency (own page and coaches only) ------

function monthTile(m, today) {
  const name = fmtDate(today, { month: 'long' });
  return tile(`${name} So Far`, m.pct === null ? '–' : m.pct + '%', `${m.done} of ${m.expected} practices logged`);
}

function loadNote(ins, coach) {
  if (!coach) return '<p class="muted small">Visible to you and coaches only.</p>';
  return '';
}

function changeText(d, lowerBetter, r) {
  if (d === null || d === undefined) return '';
  if (d === 0) return '<span class="muted">same</span>';
  const better = lowerBetter ? d < 0 : d > 0;
  const amt = lowerBetter ? `${Math.abs(d).toFixed(1)}s` : `${fmtNum(Math.abs(d))} m`;
  // Split difference (David, 2026-11-17): a 2k's split moves by a quarter of the time; a 20' compares the two splits.
  // The arrow and green/red say better or worse, so no "faster" or "more" words.
  let sd = null;
  if (lowerBetter) sd = Math.abs(d) / 4;
  else if (r && r.meters && r.meters - d > 0) sd = Math.abs(600000 / (r.meters - d) - 600000 / r.meters);
  const splitTxt = sd !== null && sd >= 0.05 ? `<div class="small">${sd.toFixed(1)} splits</div>` : '';
  return `<span class="${better ? 'good-text' : 'bad-text'}">${better ? '▲' : '▼'} ${amt}${splitTxt}</span>`;
}

function progressCard(ins, coach) {
  const t = ins.splitTrend;
  const trend = !t ? '<p class="muted">No trend yet.</p>'
    : `<p>${Math.abs(t.changeS) < 0.5 ? 'About the same as' : `<b>${Math.abs(t.changeS).toFixed(1)}s/500m ${t.changeS < 0 ? 'faster' : 'slower'}</b> than`} ${t.weeksEach > 1 ? `the ${t.weeksEach} weeks before` : 'the week before'}
      <span class="muted">(${fmtTime(t.earlierS)} → ${fmtTime(t.recentS)})</span></p>`;
  const rows = (test) => ins.progress[test].slice().reverse().map((r) => `<tr><td>${fmtDate(r.date)}</td><td class="r">${fmtResult(r)}<div class="muted small">${split(r)}</div></td>
      <td class="r">${changeText(r.change, test === '2000m', r)}</td></tr>`).join('');
  const table = (test) => ins.progress[test].length ? `<div><h3>${TEST_LABELS[test]}</h3><div class="table-wrap"><table>
      <tr><th>Date</th><th class="r">Result / split</th><th class="r">Change</th></tr>${rows(test)}</table></div></div>`
    : `<div><h3>${TEST_LABELS[test]}</h3><p class="muted">None this school year.</p></div>`;
  const p = ins.projected2k;
  const proj = p ? `<p><b>Estimated 2k: ${fmtTime(p.timeS)}</b> (${fmtTime(p.timeS / 4)})</p>` : '';
  return `<div class="card" data-fold="progress"><h2>Progress</h2>
    <h3>Steady-State Split (Aerobic on the Erg)</h3>${trend}
    ${lineChart(ins.steady.map((w) => ({ weekStart: w.weekStart, value: w.splitS })), { caption: 'Steady-state split by week, faster is higher', fmt: fmtTime, invert: true, pad: 1, tipLabel: 'Average split' })}
    <h3>Tests This School Year</h3>${proj}<div class="two">${table('2000m')}${table('20min')}</div></div>`;
}

const MAX_STARS = 5;
/** Filled, half and empty stars; n can end in .5. */
function starText(n) {
  const full = Math.floor(n), half = n - full >= 0.5 ? 1 : 0;
  return '★'.repeat(full) + (half ? '<span class="star-half">★</span>' : '') + '<span class="star-off">' + '★'.repeat(MAX_STARS - full - half) + '</span>';
}
const starWord = (n) => `${n} of ${MAX_STARS} stars`;
/** Average of the 2k and 20' stars, matching seasonStars on the server. */
const avgStars = (list) => (list.length ? Math.round((2 * list.reduce((x, y) => x + y, 0)) / list.length) / 2 : null);

/** Stars only, for anyone viewing someone else's page. */
function starsLine(gms) {
  const s = gms.filter((g) => g.stars !== null);
  if (!s.length) return '';
  const avg = avgStars(s.map((g) => g.stars));
  return `<div class="card"><h2>Stars <span class="stars" role="img" aria-label="${starWord(avg)}">${starText(avg)}</span></h2>
    <p class="muted small">${s.map((g) => `${TEST_LABELS[g.test]} ${g.stars} of 5`).join(' · ')}${s.length > 1 ? '' : ''}</p></div>`;
}

function nextStarText(g) {
  const n = g.nextStar;
  if (g.stars === MAX_STARS) return 'Top band reached.';
  if (!n) return '';
  if (g.test === '2000m') {
    return `Next star: <b>${n.secondsFaster.toFixed(1)}s faster</b> on your 2k (${fmtTime(n.targetS)}${n.splitFaster >= 0.1 ? `, about ${n.splitFaster.toFixed(1)}s/500m` : ''}).`;
  }
  return `Next star: <b>${fmtNum(n.metersMore)} m more</b> on your 20' (${fmtNum(n.targetM)} m${n.splitFaster >= 0.1 ? `, about ${n.splitFaster.toFixed(1)}s/500m faster` : ''}).`;
}

/** Her own page and coaches: GMS % per test and how far to the next star, in time or meters. */
function gmsCard(gms, coach = false, summary = null, bests = [], key = null) {
  if (!gms.length) {
    // A 2k or 20' this season but no GMS means no weight on file: the result stands, unadjusted (David, 2026-11-11).
    const tested = bests.some((b) => b.season && (b.test === '2000m' || b.test === '20min'));
    const her = coach ? 'their' : 'your', herObj = coach ? 'them' : 'you';
    return `<div class="card"><h2>Stotesbury Cup GMS</h2><p class="empty">${tested
      ? `A test is recorded this season, and it is shown unadjusted below. The GMS % and stars appear once a coach adds ${her} weight.`
      : `No 2k or 20' test this season yet. A test gives ${herObj} a GMS % and stars.`}</p></div>`;
  }
  // Next star per test, visible (David, 2026-11-16): time for the 2k, meters for the 20', with the split it works out to.
  const more = gms.filter((g) => g.stars !== null && nextStarText(g)).map((g) => `<p>${TEST_LABELS[g.test]}: ${nextStarText(g)}</p>`).join('');
  const keyRows = key ? key.map((k) => `<div class="gms-key"><span class="stars" role="img" aria-label="${starWord(k.stars)}">${starText(k.stars)}</span><span>${Number(k.pct).toFixed(1).replace(/\.0$/, '')}% or better${k.label ? ` · ${esc(k.label)}` : ''}</span></div>`).join('') : '';
  return `<div class="card"><h2>Stotesbury Cup GMS <span class="pill">${coach ? 'coach view' : 'only you see this'}</span></h2>
    <div class="table-wrap"><table><tr><th>Test</th><th class="r">Best GMS this season</th><th class="r">GMS</th><th>Stars</th></tr>
    ${gms.map((g) => `<tr><td>${TEST_LABELS[g.test]}</td><td class="r">${fmtResult(g)}<div class="muted small">${split(g)} /500m</div></td><td class="r">${g.gmsPct.toFixed(1)}%</td>
      <td class="stars">${g.stars === null ? '' : starText(g.stars)}</td></tr>`).join('')}
    </table></div>
    ${more ? `<div class="small gms-next"><b>To the next star</b>${more}</div>` : ''}
    <p class="muted small">100% = 1v8 standard. Stars: avg of 2k, 20'.</p>
    ${keyRows ? `<div class="gms-keys">${keyRows}</div>` : ''}</div>`;
}

// ---- week ahead ----

const NO_TARGET = "No target yet: do a 2k or 20' to get one.";

const MARK = { in: ['✓', 'in range'], below: ['↓', 'under target'], above: ['↑', 'over target, counts as met'] };

/** Logged splits for one piece, each marked against her target range. */
function splitsCell(list, bike = false) {
  if (!list || !list.length) return '<span class="muted">–</span>';
  return list.map((x) => {
    const m = MARK[x.status];
    return `<span class="sp ${x.status || ''}"${m ? ` title="${m[1]}"` : ''}>${x.splitS === null ? '✓' : fmtTime(x.splitS) + (bike ? '*' : '')}${m ? ` <span aria-label="${m[1]}">${m[0]}</span>` : ''}</span>`;
  }).join(' ');
}

const isBike = (r) => /bikeerg/i.test(r.activity || '');

/** The Sheet's Status as shown: Full is "Completed", so Modified reads as not completed (David, 2026-11-17). The Sheet keeps Full. */
const statusLabel = (st) => (!st || st === 'Full' ? 'Completed' : st);

/** Pills for one logged result: status, machine, make-up, and the range verdict. */
function resultPills(r) {
  const verdict = r.hit === true ? '<span class="pill good">Target met</span>' : r.hit === false ? '<span class="pill warn">Some under target</span>' : '';
  return `<span class="pill">${r.test ? 'Test done' : esc(statusLabel(r.status))}</span>${r.type === 'Make-up' ? ` <span class="pill">Make-up ${fmtDate(r.date)}</span>` : ''}${r.activity && !/rowerg/i.test(r.activity) ? ` <span class="pill">${esc(r.activity)}</span>` : ''} ${verdict}`;
}

/**
 * One session: workout name, then each piece with her target (when she has
 * one) and, once she's logged it, her splits against it. Coaches viewing the
 * whole team get everyone's results in a fold-out.
 */
/** "Target: 95-100% of 2k" under the workout title: the percent and the test the splits come from (David, 2026-12-10). Distinct values joined. */
function pctLine(s) {
  const u = [...new Set(s.pieces.map((p) => p.pct).filter(Boolean))];
  return u.length ? `<p class="muted small pct-line">Target: ${esc(u.join(' · '))}</p>` : '';
}

function sessionBlock(s, withTargets, today = '') {
  const r = s.result;
  const status = r ? `<div class="result-line">${resultPills(r)}${r.matches ? '' : ` <span class="muted small">${esc(r.reason)}</span>`}</div>`
    : s.missed ? `<div class="result-line"><span class="pill${s.notDone ? ' warn' : ''}">${s.notDone ? 'Not done' : 'Not logged'}</span></div>` : '';
  return `<div class="session"><div class="session-head"><b>${esc(s.workout)}</b>
      ${/^(varsity|novice)$/i.test(s.squad) ? `<span class="pill">${esc(s.squad)}</span>` : ''}${s.session !== 'Practice' ? ` <span class="pill">${esc(s.session)}</span>` : ''}</div>
    ${s.notes ? `<p class="muted small">${esc(s.notes)}</p>` : ''}${pctLine(s)}${status}
    <table class="pieces">${r ? '<tr><th></th>' + (withTargets ? '<th class="r">Target</th>' : '') + '<th class="r">Logged</th></tr>' : ''}
      ${s.pieces.map((p, i) => `<tr><td>${esc(p.label)}${p.notes ? `<div class="muted small">${esc(p.notes)}</div>` : ''}</td>
      ${withTargets ? `<td class="r target">${p.target ? fmtTarget(p.target) : '<span class="muted">–</span>'}</td>` : ''}
      ${r ? `<td class="r splits">${splitsCell(r.pieces[i], isBike(r))}</td>` : ''}</tr>`).join('')}
      ${r && r.extra.length ? `<tr><td class="muted">Extra</td>${withTargets ? '<td></td>' : ''}<td class="r splits">${splitsCell(r.extra, isBike(r))}</td></tr>` : ''}</table>
    ${s.results ? (isCox() ? teamTargets(s) : teamResults(s, today)) : ''}</div>`;
}

/** Coxswains: everyone in the session's squad with their target for each piece, by name. No results (David, 2026-11-19). */
function teamTargets(s) {
  return `<div class="targets-list"><div class="eyebrow">Targets: ${s.results.length} athletes</div>
    <div class="table-wrap"><table><thead><tr><th>Name</th>${s.pieces.map((p, i) => `<th class="r" title="${esc(p.label)}">Target${s.pieces.length > 1 ? ' ' + (i + 1) : ''}</th>`).join('')}</tr></thead><tbody>
    ${s.results.map((x) => `<tr><td>${esc(x.name)}</td>${s.pieces.map((p, i) => `<td class="r splits">${x.targets[i] ? esc(shortPace(x.targets[i].replace(/\s*\([^)]*\)$/, ''))) : '<span class="muted">–</span>'}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div></div>`;
}

/** Target pace in seconds per 500m (a range uses its middle; several pieces average), or null when there is none. */
function targetPace(targets) {
  const per = (targets || []).filter(Boolean).map((t) => {
    const times = (t.replace(/\s*\([^)]*\)$/, '').match(/\d+:\d+(?:\.\d+)?/g) || []).map((x) => { const [m, sec] = x.split(':'); return Number(m) * 60 + Number(sec); });
    return times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
  }).filter((x) => x !== null);
  return per.length ? per.reduce((a, b) => a + b, 0) / per.length : null;
}

/** Average logged split (RowErg-equivalent /500m) across every piece, or null. */
function avgSplit(r) {
  const all = [...r.pieces.flat(), ...r.extra].map((x) => x.splitS).filter((x) => x !== null);
  return all.length ? all.reduce((x, y) => x + y, 0) / all.length : null;
}

/**
 * Coaches: everyone in the session's squad, logged or not, with splits against
 * their targets. Sortable by name, by speed (average split, fastest first;
 * no split last) or by target (average target pace, fastest first, none last;
 * works before anyone has logged). The choice sticks across fold-outs.
 */
/** Seconds as m:ss ("30:00"). */
const fmtClock = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

function teamResults(s, today) {
  const logged = s.results.filter((x) => x.result);
  const inRange = logged.filter((x) => x.result.hit === true).length;
  const ahead = today && s.day > today;
  const sort = store.get(RESULTS_SORT_KEY) || 'name';
  return `<details class="team-results"><summary>Results: ${logged.length} of ${s.results.length} logged${logged.length && !logged.every((x) => x.result.test) ? ` · ${inRange} met target` : ''}</summary>
    <div class="seg results-sort" role="group" aria-label="Sort results">
      <button data-sort="name" aria-pressed="${sort === 'name'}">Name</button><button data-sort="speed" aria-pressed="${sort === 'speed'}">Speed</button><button data-sort="target" aria-pressed="${sort === 'target'}">Target</button></div>
    <div class="table-wrap"><table><thead><tr><th class="r rank">#</th><th>Name</th><th class="st-col">Status</th><th class="r">Avg</th>${s.pieces.map((p, i) => `<th class="r" title="${esc(p.label)}">Target${s.pieces.length > 1 ? ' ' + (i + 1) : ''}</th>`).join('')}</tr></thead><tbody>
    ${s.results.map((x) => {
      const avg = x.result ? avgSplit(x.result) : null;
      // On a phone the status sits under the name (st-inline) and its own column hides, so nothing scrolls sideways.
      const mins = x.result && x.doneS ? `<span class="pill ${s.plannedS ? (x.doneS + 1 >= s.plannedS ? 'good' : 'warn') : ''}" title="Minutes done for this workout, all pieces and machines">${fmtClock(x.doneS)}${s.plannedS ? ' of ' + fmtClock(s.plannedS) : ''}${s.plannedS && x.doneS > s.plannedS + 59 ? ' (+' + fmtClock(x.doneS - s.plannedS) + ')' : ''}</span> ` : '';
      const st = x.result ? mins + resultPills(x.result) : x.notDone ? '<span class="pill warn">Not done</span>' : `<span class="muted small">${ahead ? '' : 'Not logged'}</span>`;
      return `<tr data-name="${esc(x.name.toLowerCase())}" data-speed="${avg === null ? '' : avg}" data-target="${(() => { const t = targetPace(x.targets); return t === null ? '' : t; })()}"><td class="r rank muted"></td><td><a href="#/athlete/${esc(x.id)}">${esc(x.name)}</a><div class="st-inline">${st}</div></td>
      <td class="st-col">${st}</td>
      <td class="r">${avg === null ? '' : fmtTime(avg) + (isBike(x.result) ? '*' : '')}</td>
      ${s.pieces.map((p, i) => `<td class="r splits">${x.result ? splitsCell(x.result.pieces[i], isBike(x.result)) : ''}${x.targets[i] ? `<div class="muted small">${esc(shortPace(x.targets[i].replace(/\s*\([^)]*\)$/, '')))}</div>` : ''}</td>`).join('')}</tr>`;
    }).join('')}
    </tbody></table></div></details>`;
}

/** Orders every results table on the page by name or speed and numbers the speed ranks. */
function sortResults(root, sort) {
  root.querySelectorAll('details.team-results').forEach((d) => {
    d.querySelectorAll('.results-sort button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sort === sort)));
    const body = d.querySelector('tbody');
    const rows = [...body.rows];
    const key = sort === 'target' ? 'target' : 'speed';
    const val = (r) => (r.dataset[key] === '' ? Infinity : Number(r.dataset[key]));
    const ranked = sort === 'speed' || sort === 'target';
    rows.sort((a, b) => (ranked && val(a) !== val(b) ? (val(a) < val(b) ? -1 : 1) : 0) || a.dataset.name.localeCompare(b.dataset.name));
    let n = 0;
    rows.forEach((r) => { r.cells[0].textContent = ranked && r.dataset[key] !== '' ? ++n : ''; body.appendChild(r); });
    d.classList.toggle('by-speed', ranked);
  });
}

function wireResultsSort(root) {
  sortResults(root, store.get(RESULTS_SORT_KEY) || 'name');
  root.querySelectorAll('.results-sort button').forEach((b) => {
    b.onclick = () => { store.set(RESULTS_SORT_KEY, b.dataset.sort); sortResults(root, b.dataset.sort); };
  });
}

/** Concept2 Logbook connection. Her own page connects; coaches see who is connected and can disconnect. */
const LOGBOOK_NOTES = {
  connected: 'Connected. Your Logbook sessions will show up here once syncing is switched on.',
  denied: 'Not connected: you chose Deny on the Concept2 page.',
  taken: 'That Concept2 account is already connected to another athlete. Sign in to your own Concept2 account and try again.',
  error: 'Something went wrong connecting. Try again, and tell a coach if it keeps happening.'
};
async function loadLogbookCard(id, own) {
  const box = document.getElementById('logbook-card');
  if (!box) return;
  const flash = own ? new URLSearchParams(location.search).get('logbook') : null;
  let connected = false, username = '';
  try {
    const st = await api('/api/concept2/status');
    if (own) { connected = !!st.connected; username = st.username || ''; }
    else {
      const row = st.connected.find((c) => c.id === id);
      connected = !!row; username = row ? row.username : '';
    }
  } catch (e) {
    return;   // not set up yet, or signed out: show nothing
  }
  const who = connected ? `Connected${username ? ' as <b>' + esc(username) + '</b>' : ''}.` : '';
  box.innerHTML = `<div class="card"><h2>Concept2 Logbook</h2>
    ${LOGBOOK_NOTES[flash] ? `<p>${esc(LOGBOOK_NOTES[flash])}</p>` : ''}
    ${connected
      ? `<p>${who} <button class="linkish small" id="logbook-off">Disconnect</button></p>`
      : own
        ? '<p><a class="btn" href="/api/concept2/connect">Connect Logbook</a></p>'
        : '<p class="muted small">Not connected.</p>'}
  </div>`;
  if (own && connected) loadLogbookPending(box);
  const off = document.getElementById('logbook-off');
  if (off) {
    off.onclick = async () => {
      off.disabled = true;
      await fetch('/api/concept2/disconnect' + (own ? '' : '?athlete=' + encodeURIComponent(id)), { method: 'POST', credentials: 'same-origin' });
      history.replaceState(history.state, '', location.pathname + location.hash);
      loadLogbookCard(id, own);
    };
  }
}

/** Strava connection (pilot, David 2026-12-03). Shown only to athletes a coach marked Yes in the Roster Strava column; coaches see the state. */
const STRAVA_NOTES = {
  connected: 'Connected. Your runs and other workouts from the last few days will show up on their own.',
  denied: 'Not connected: you chose Cancel on the Strava page.',
  scope: 'Not connected: Strava needs permission to read your activities. Connect again and leave "View data about your activities" ticked.',
  taken: 'That Strava account is already connected to another athlete. Sign in to your own Strava account and try again.',
  notpilot: 'Strava is not turned on for you yet. Ask a coach.',
  full: 'The Strava pilot is full right now. Ask a coach.',
  error: 'Something went wrong connecting. Try again, and tell a coach if it keeps happening.'
};
async function loadStravaCard(id, own) {
  const box = document.getElementById('strava-card');
  if (!box) return;
  const flash = own ? new URLSearchParams(location.search).get('strava') : null;
  let connected = false, username = '', pilot = false;
  try {
    const st = await api('/api/strava/status');
    if (own) { pilot = !!st.pilot; connected = !!st.connected; username = st.username || ''; }
    else {
      pilot = st.pilot.includes(id);
      const row = st.connected.find((c) => c.id === id);
      connected = !!row; username = row ? row.username : '';
    }
  } catch (e) {
    return;   // not set up yet, or signed out: show nothing
  }
  if (!pilot && !connected) return;
  const who = connected ? `Connected${username ? ' as <b>' + esc(username) + '</b>' : ''}.` : '';
  box.innerHTML = `<div class="card"><h2>Strava</h2>
    ${STRAVA_NOTES[flash] ? `<p>${esc(STRAVA_NOTES[flash])}</p>` : ''}
    ${connected
      ? `<p>${who} <button class="linkish small" id="strava-off">Disconnect</button></p>`
      : own
        ? '<p><a class="strava-btn" href="/api/strava/connect"><img src="/icons/strava-connect.svg" alt="Connect with Strava" width="237" height="48"></a></p>'
        : '<p class="muted small">In the pilot, not connected.</p>'}
    <p class="strava-credit"><img src="/icons/strava-powered-by.svg" alt="Powered by Strava" width="160" height="16"></p>
  </div>`;
  const off = document.getElementById('strava-off');
  if (off) {
    off.onclick = async () => {
      off.disabled = true;
      await fetch('/api/strava/disconnect' + (own ? '' : '?athlete=' + encodeURIComponent(id)), { method: 'POST', credentials: 'same-origin' });
      history.replaceState(history.state, '', location.pathname + location.hash);
      loadStravaCard(id, own);
    };
  }
}

/**
 * "Found on Logbook": sessions waiting for her tap. Confirm counts it as shown; she can change the type first.
 * The list is read fresh each time (no cached copy), every card that is waiting appears together, and the
 * page checks again every minute while it stays open; cards already on screen are never redrawn under her.
 */
function logbookCard(p) {
  const pieces = p.pieces.length > 1
    ? `<p class="muted small">${p.pieces.map((x) => `${fmtTime(x.workS)}${x.workM ? ' · ' + fmtNum(x.workM) + ' m' : ''}${x.rate ? ' · ' + x.rate + ' spm' : ''}`).map(esc).join('<br>')}</p>` : '';
  const types = ['Practice', 'OYO', 'Make-up'].map((t) => `<option${t === p.sessionType ? ' selected' : ''}>${t}</option>`).join('');
  return `<div class="card lb-pending" data-id="${esc(p.id)}"><h2>Found on Logbook</h2>
    <p><b>${esc(fmtDay(p.date))}</b> · ${esc(p.activity)}${p.mainSet ? ' · ' + esc(p.mainSet) : ''}<br>${fmtTime(p.workS)} work · ${fmtNum(p.workM)} m${p.dragFactor ? ' · drag ' + p.dragFactor : ''}</p>${pieces}
    ${p.possibleMakeup ? `<p class="small">Looks like a make-up for ${esc(p.makeupFor ? fmtDay(p.makeupFor) : 'a missed practice')}.</p>` : ''}
    <p class="small"><label>Counts as <select class="lb-type">${types}</select></label>
      <label class="lb-mk"${p.sessionType === 'Make-up' ? '' : ' hidden'}> for the practice on <input type="date" class="lb-mkdate" value="${esc(p.makeupFor || '')}"></label>
      ${p.benchmark ? `<label><input type="checkbox" class="lb-bench"> This was my ${p.benchmark === '2000m' ? '2k' : "20'"} test</label>` : ''}</p>
    <p><button class="btn lb-confirm">Confirm</button> <span class="muted small lb-msg">If you do nothing, it counts after a day${p.possibleMakeup ? ' (make-ups wait for you)' : ''}.</span></p></div>`;
}

function wireLogbookCard(card, p) {
  const type = card.querySelector('.lb-type');
  type.onchange = () => { card.querySelector('.lb-mk').hidden = type.value !== 'Make-up'; };
  card.querySelector('.lb-confirm').onclick = async (ev) => {
    const btn = ev.currentTarget, msg = card.querySelector('.lb-msg');
    btn.disabled = true;
    const bench = card.querySelector('.lb-bench');
    const res = await fetch('/api/concept2/confirm', {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        entryId: p.id, sessionType: type.value, makeupFor: card.querySelector('.lb-mkdate').value,
        rpe: '', benchmark: bench && bench.checked ? p.benchmark : ''
      })
    });
    const out = await res.json().catch(() => ({}));
    if (res.ok) { card.innerHTML = '<h2>Found on Logbook</h2><p>Counted. Thanks!</p>'; setTimeout(() => card.remove(), 2500); }
    else { msg.textContent = out.error || 'Something went wrong.'; btn.disabled = false; }
  };
}

const LOGBOOK_RECHECK_MS = 60 * 1000;
async function loadLogbookPending(box) {
  const list = document.createElement('div');
  list.className = 'lb-list';
  box.prepend(list);
  const seen = new Set();
  const refresh = async () => {
    let pending;
    try { pending = (await api('/api/concept2/pending')).pending; } catch (e) { pending = null; }
    if (!list.isConnected) return;
    list.querySelectorAll('.lb-checking').forEach((n) => n.remove());
    if (!pending) return;
    const fresh = pending.filter((p) => !seen.has(p.id));
    fresh.forEach((p) => seen.add(p.id));
    if (fresh.length) {   // every waiting card at once
      const wrap = document.createElement('div');
      wrap.innerHTML = fresh.map(logbookCard).join('');
      wrap.querySelectorAll('.lb-pending').forEach((card) => wireLogbookCard(card, fresh.find((p) => p.id === card.dataset.id)));
      list.append(...wrap.children);
    }
  };
  list.innerHTML = '<p class="muted small lb-checking">Checking your Logbook…</p>';
  await refresh();
  const timer = setInterval(() => { if (!list.isConnected) clearInterval(timer); else refresh(); }, LOGBOOK_RECHECK_MS);
}

/** "2:27.1 to 2:19.8 /500m" as "2:20 - 2:27" (whole seconds, fast to slow); other text is returned as is. */
function shortPace(main) {
  const secs = (x) => { const [mm, ss] = x.split(':'); return Number(mm) * 60 + Number(ss); };
  const clock = (s) => { const n = Math.round(s); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
  const r = main.match(/^(\d+:\d+(?:\.\d+)?) to (\d+:\d+(?:\.\d+)?)\s*\/500m$/);
  const one = main.match(/^(\d+:\d+(?:\.\d+)?)\s*\/500m$/);
  return r ? `${clock(secs(r[2]))} - ${clock(secs(r[1]))}` : one ? clock(secs(one[1])) : main;
}

/** "2:27.1 to 2:19.8 /500m (101-118 W)" as "2:20 - 2:27", watts underneath. */
function fmtTarget(t) {
  const m = t.match(/^(.*?)\s*\(([^)]*)\)$/);
  return m ? `${esc(shortPace(m[1]))}<div class="muted small">${esc(m[2])}</div>` : esc(shortPace(t));
}

/** Today's plan with targets. Coaches viewing an athlete pass her id so the week link opens her week. */
function todayCard(sessions, id = null) {
  if (!sessions || !sessions.length) return '';
  const none = sessions.every((s) => s.pieces.every((p) => !p.target));
  const runDay = sessions.some((s) => s.pieces.some((p) => /^Run /.test(p.label)));   // the Log Run/Other button shows only when a run is scheduled today (David, 2026-11-25)
  return `<div class="card today"><h2>Today</h2>${sessions.map((s) => sessionBlock(s, true)).join('')}
    ${none ? `<p class="muted small">${NO_TARGET}</p>` : ''}<p class="small today-links">${runDay ? `<a class="btn log-btn" href="${isCoach() ? '#/log' : '#/logrun'}">Log Run/Other</a>` : ''}
    <a href="#/week${id ? '/' + encodeURIComponent(id) : ''}">The rest of the week</a><a href="/guide" target="_blank" rel="noopener">How logging works</a></p></div>`;
}

/**
 * Week ahead. Athletes get their own targets and their own results vs goal;
 * coaches see everyone's results, can open any athlete's week (#/week/ID)
 * and can look back a week (#/week/prev, #/week/ID/prev).
 */
async function showWeek(id = null, prev = false) {
  const coach = isCoach();
  const q = coach && prev ? '?week=prev' : '';
  const v = await api((id ? '/api/week/' + encodeURIComponent(id) : '/api/week') + q);
  setNav('week');
  const range = `${fmtDate(v.weekStart)} to ${fmtDate(v.weekEnd)}`;
  const any = v.days.some((d) => d.sessions.length);
  const hash = (who, back) => '#/week' + (who ? '/' + encodeURIComponent(who) : '') + (back ? '/prev' : '');
  // Coaches pick any athlete to see her targets, and switch between last week and this one.
  const team = coach ? (await api('/api/team')).athletes : null;
  const tools = team ? `<div class="week-tools"><div class="seg" role="group">
        <a href="${hash(id, true)}" aria-current="${prev ? 'page' : 'false'}">Last week</a>
        <a href="${hash(id, false)}" aria-current="${prev ? 'false' : 'page'}">This week</a></div>
      <select id="pick" aria-label="Show targets for">
      <option value="">Whole team</option>
      ${team.map((a) => `<option value="${esc(a.id)}"${id === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>` : '';
  const firstWith = v.days.find((d) => d.day >= v.today && d.sessions.length) || v.days.find((d) => d.sessions.length);
  let sel = (v.days.find((d) => d.day === v.today && d.sessions.length) || firstWith || {}).day;
  const tab = {};
  const back = restoreUi && restoreUi.ui && restoreUi.ui.page === 'week' ? restoreUi.ui : null;
  if (back) {
    if (v.days.some((d) => d.day === back.sel && d.sessions.length)) sel = back.sel;
    Object.assign(tab, back.tab || {});
  }
  pageUi = () => ({ page: 'week', sel, tab: { ...tab } });
  const stat = (d) => {
    if (!d.sessions.length) return '<span class="muted small">nothing scheduled</span>';
    if (d.day > v.today) return '<span class="muted small">upcoming</span>';
    if (isCox()) return '';
    if (coach && !v.athlete) {
      const rs = d.sessions.flatMap((s) => s.results || []);
      return rs.length ? `<span class="pill">${rs.filter((x) => x.result).length} of ${rs.length} logged</span>` : '';
    }
    const done = d.sessions.filter((s) => s.result);
    if (!done.length) return '<span class="pill">Not logged</span>';
    return done.some((s) => s.result.status === 'Modified') || d.sessions.some((s) => s.notDone) ? '<span class="pill warn">Modified</span>' : '<span class="pill good">Completed</span>';
  };
  const drawDays = () => {
    const d = v.days.find((x) => x.day === sel);
    document.getElementById('wk-days').innerHTML = `<p class="note">Tap a workout for targets.</p>${v.days.map((x) => `<button type="button" class="wkrow${x.day === sel ? ' sel' : ''}${x.day < v.today ? ' past' : ''}" data-d="${x.day}" ${x.sessions.length ? '' : 'disabled'}>
      <span class="wkday"><b>${fmtDate(x.day, { weekday: 'short' })}</b><small>${fmtDate(x.day, { month: 'short', day: 'numeric' })}</small></span>
      <span class="wkwhat">${x.sessions.length ? x.sessions.map((s) => `<span class="wkname">${esc(s.workout)}${/^(varsity|novice)$/i.test(s.squad) ? ` <span class="pill">${esc(s.squad)}</span>` : ''}</span>`).join('') : '<span class="muted">Nothing scheduled</span>'}</span>
      <span class="wkstat">${stat(x)}${x.sessions.length ? '<span class="go" aria-hidden="true">›</span>' : ''}</span></button>`).join('')}`;
    // Several workouts in one day (warm up, the work, cool down) sit on tabs (David, 2026-11-16); the main one opens first.
    const many = d && d.sessions.length > 1;
    if (many && !(tab[d.day] >= 0 && tab[d.day] < d.sessions.length)) {
      const main = d.sessions.findIndex((s) => !/warm|cool/i.test(s.workout));
      tab[d.day] = main >= 0 ? main : 0;
    }
    const shown = d && d.sessions.length ? (many ? [d.sessions[tab[d.day]]] : d.sessions) : [];
    document.getElementById('wk-detail').innerHTML = d && d.sessions.length ? `<div class="card"><div class="eyebrow">${fmtDay(d.day)}${d.day === v.today ? ' · today' : ''}</div>
      ${many ? `<div class="seg day-tabs" role="tablist" aria-label="Workouts this day">${d.sessions.map((s, i) => `<button type="button" role="tab" data-tab="${i}" aria-selected="${i === tab[d.day]}" aria-pressed="${i === tab[d.day]}">${esc(s.workout)}</button>`).join('')}</div>` : ''}
      ${shown.map((s) => sessionBlock({ ...s, day: d.day }, !!v.athlete, v.today).replace('<details class="team-results">', '<details class="team-results" open>')).join('')}</div>` : '';
    document.querySelectorAll('#wk-detail [data-tab]').forEach((b) => { b.onclick = () => { tab[d.day] = Number(b.dataset.tab); drawDays(); }; });
    document.querySelectorAll('#wk-days [data-d]').forEach((b) => { b.onclick = () => { sel = b.dataset.d; drawDays(); }; });
    wireResultsSort(app);
  };
  app.innerHTML = `${staleNote(v.meta)}<div class="head"><div><div class="eyebrow">${range}${v.athlete ? ` · ${esc(v.athlete.squad)} · targets for ${esc(v.athlete.name)}` : ''}</div><h1>Week</h1></div>
      ${tools}</div>
    ${v.noTargets ? `<div class="card"><p>${NO_TARGET}</p></div>` : ''}
    ${any ? '<div class="card" id="wk-days"></div><div id="wk-detail"></div>' : '<div class="card"><p class="muted">The plan for this week hasn\'t been published yet.</p></div>'}
    ${footer(v.meta)}`;
  if (any) drawDays();
  const pick = document.getElementById('pick');
  if (pick) pick.onchange = () => { location.hash = hash(pick.value, prev); };
  wireFooter();
}

async function showBoards() {
  const v = await api('/api/leaderboards');
  setNav('boards');
  const state = { test: store.get('wrc.board') || '2000m', window: store.get('wrc.window') || 'season', group: store.get('wrc.boardGroup') || 'all' };
  const mine = me();
  const render = () => {
    const t = v.tests.find((x) => x.test === state.test) || v.tests[0];
    const rows = state.group === 'all' ? t[state.window] : t[state.group][state.window];
    const seg = (key, opts) => `<div class="seg" role="group">${opts.map(([k, label]) =>
      `<button data-k="${key}" data-v="${k}" aria-pressed="${state[key] === k}">${label}</button>`).join('')}</div>`;
    const isMeters = state.test in TEST_SECONDS, gmsCol = isCoach() && state.test !== '30r20' && state.test !== '1min';
    const yr = Number(String(v.yearStart).slice(0, 4));
    app.innerHTML = `${staleNote(v.meta)}<div class="head"><div><div class="eyebrow">School year ${yr}-${String((yr + 1) % 100).padStart(2, '0')}</div><h1>Benchmarks</h1>
      <p class="muted small">Raw erg scores.<span class="age-note"> Varsity 10-12 · Fr/Nov 7-9</span></p></div></div>
      <div class="board-filters">
        <div class="filters tests">${seg('test', [...v.tests].sort((x, y) => (x.test === '20min' ? -1 : y.test === '20min' ? 1 : 0)).map((x) => [x.test, TEST_LABELS[x.test]]))}</div>
        <div class="filters chips">${seg('window', [['season', 'This school year'], ['allTime', 'All time']])}
          ${seg('group', [['all', 'All'], ['varsity', 'Varsity <span class="age">(10th-12th)</span>'], ['freshman', 'Fr/Nov <span class="age">(7th-9th)</span>']])}</div></div>
      <div class="card board">${rows.length ? `<div class="table-wrap"><table>
        <tr><th class="r">#</th><th>Athlete</th><th class="r">${isMeters ? 'Distance' : 'Time'}</th><th class="r">Split</th><th class="r rate">Rate</th>${gmsCol ? '<th class="r gms">GMS %</th>' : ''}<th class="date">Date</th></tr>
        ${rows.map((r, i) => `<tr${mine && mine.id === r.id ? ' class="me"' : ''}><td class="r rk">${i + 1}</td>
          <td><a class="nm" href="#/athlete/${esc(r.id)}">${esc(r.name)}</a>${r.alum ? ' <span class="pill">alum</span>' : ''}
            <div class="sub">${r.stars === null ? '' : `<span class="stars" role="img" aria-label="${r.stars} stars">${starText(r.stars)}</span>`}${state.group === 'all' && r.group ? ` <span class="muted">${r.group === 'freshman' ? 'Fr/Nov' : 'Varsity'} piece</span>` : ''}</div></td>
          <td class="r big-result">${fmtResult(r)}</td><td class="r">${split(r)}</td><td class="r rate">${r.avgRate || '–'}</td>${gmsCol ? `<td class="r gms">${typeof r.gmsPct === 'number' ? r.gmsPct.toFixed(1) + '%' : '–'}</td>` : ''}<td class="date">${r.dateApprox ? esc(r.schoolYear) : fmtDate(r.date)}</td></tr>`).join('')}
      </table></div>` : `<p class="empty">No ${esc(TEST_LABELS[state.test])} results yet${state.group === 'all' ? '' : ' for this group'}${state.window === 'season' ? ' this school year' : ''}.</p>`}</div>${footer(v.meta)}`;
    app.querySelectorAll('[data-k]').forEach((b) => {
      b.onclick = () => {
        state[b.dataset.k] = b.dataset.v;
        store.set({ test: 'wrc.board', window: 'wrc.window', group: 'wrc.boardGroup' }[b.dataset.k], b.dataset.v);
        render();
      };
    });
    wireFooter();
  };
  render();
}

async function showStars() {
  const v = await api('/api/stars');
  setNav('stars');
  const cur = v.teamGms[0], prev = v.teamGms[1];
  const keys = ['team', 'varsity', 'novice', 'rank1_8', 'rank9_16', 'rank17'];
  const avg = (y, k) => (!y ? '–' : y.groups[k].hidden || y.groups[k].avg === null ? '–' : y.groups[k].avg.toFixed(1) + '%');
  const pct = (x) => (x === null ? '–' : x.toFixed(1) + '%');
  // "63m more on the 20' (1.6 splits)": meters touch the number; splits = seconds off the 500m split.
  const splitsTxt = (n) => `${n.toFixed(1)} split${n.toFixed(1) === '1.0' ? '' : 's'}`;
  const nextTxt = (r) => (r.stars === 5 ? 'Top band' : !r.next ? '' : r.next.test === '2000m'
    ? `${r.next.nextStar.secondsFaster.toFixed(1)}s faster on the 2k (${splitsTxt(r.next.nextStar.secondsFaster / 4)})`
    : `${fmtNum(r.next.nextStar.metersMore)}m more on the 20' (${splitsTxt(r.next.nextStar.splitFaster)})`);
  const run = v.testsRun || { has2k: true, has20: true };
  let which = 'season';
  const open = new Set();
  const draw = () => {
    const rowers = which === 'season' ? v.rowers : v.lifeRowers;
    const tested = rowers.filter((r) => r.stars !== null);
    // Flag only a person with none of the tests the team has done (David, 2026-11-14: no team 2k yet, so no 2k flag).
    const done = [run.has2k && 'has2k', run.has20 && 'has20'].filter(Boolean);
    const untested = which === 'season' ? rowers.filter((r) => done.length && done.every((k) => !r.tests[k])) : [];
    const avgStars = tested.length ? tested.reduce((n, r) => n + r.stars, 0) / tested.length : null;
    const star = (n, text) => `<div class="gms-key"><span class="stars" role="img" aria-label="${starWord(n)}">${starText(n)}</span><span>${text}</span></div>`;
    app.innerHTML = `${staleNote(v.meta)}<div class="head"><div><div class="eyebrow">Coaches only</div><h1>GMS Rating</h1></div>
      <div class="seg" role="group" aria-label="Which results"><button type="button" data-w="season" aria-pressed="${which === 'season'}">Season Best</button><button type="button" data-w="life" aria-pressed="${which === 'life'}">Life Time Best</button></div></div>
      <div class="card gms-std"><b>Gold Medal Standard for Stotesbury Cup</b>
        <div class="gms-keys">${[5, 4, 3, 2, 1].map((n) => star(n, esc([v.starLabels[n], v.starPcts ? (n === 1 ? 'Any Test' : v.starPcts[n] + '%+') : ''].filter(Boolean).join(' · ')))).join('')}</div></div>
      <div class="tiles">${tile('Average Stars', avgStars === null ? '–' : avgStars.toFixed(1), `${tested.length} rowers`)}${tile('At 5 Stars', tested.filter((r) => r.stars === 5).length, '100% of GMS or better')}${tile('No Test Yet', untested.length, 'this school year')}</div>
      <div class="card"><div class="table-wrap"><table class="gmsrank"><tr><th class="r">#</th><th>Athlete</th><th>Stars</th><th class="r">Combined</th><th class="r">2k %</th><th class="r">20' %</th><th>To next star</th><th class="r"><button type="button" class="linkish small" id="gms-all">${tested.length && tested.every((r) => open.has(r.id)) ? 'Collapse all' : 'Expand all'}</button></th></tr>
        ${tested.map((r, i) => `<tr class="gms-row"><td class="r rk">${i + 1}</td><td><a class="nm" href="#/athlete/${esc(r.id)}">${esc(r.name)}</a> <span class="muted small">${esc(r.squad)}</span></td>
          <td><span class="stars" role="img" aria-label="${starWord(r.stars)}">${starText(r.stars)}</span></td>
          <td class="r big-result">${pct(r.combined)}</td><td class="r">${pct(r.k2Pct)}</td><td class="r">${pct(r.m20Pct)}</td>
          <td class="muted next-star">${nextTxt(r)}</td>
          <td class="r"><button type="button" class="gms-toggle" data-r="${esc(r.id)}" aria-expanded="${open.has(r.id)}" aria-label="Show results for ${esc(r.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></td></tr>${open.has(r.id) ? `<tr class="gms-detail"><td></td><td colspan="7">${r.used.map((u) => `<div class="gms-used"><b>${TEST_LABELS[u.test]}</b> ${fmtResult(u)} <span class="muted">${split(u)} /500m · ${fmtDate(u.date, { month: 'short', day: 'numeric', year: 'numeric' })} · ${pct(u.gmsPct)} · ${starText(u.stars)}</span></div>`).join('')}</td></tr>` : ''}`).join('')}
      </table></div></div>
      ${untested.length ? `<div class="card"><h2>No 2k or 20' Yet This Season</h2><p class="muted small">${untested.map((r) => esc(r.name)).join(', ')}</p></div>` : ''}
      <div class="card"><h2>Team Gold Medal Standard</h2>
        <p class="muted small">Best GMS %, through ${fmtDate(cur.throughDate)}${prev ? `, vs last year` : ''}.</p>
        <div class="table-wrap"><table><tr><th>Group</th><th class="r">${esc(cur.schoolYear)}</th>${prev ? `<th class="r">${esc(prev.schoolYear)}</th>` : ''}</tr>
        ${keys.map((k) => `<tr><td>${esc(cur.groups[k].label)}</td><td class="r">${avg(cur, k)}</td>${prev ? `<td class="r">${avg(prev, k)}</td>` : ''}</tr>`).join('')}
        </table></div><p class="muted small">Raw erg speed.</p></div>${footer(v.meta)}`;
    app.querySelectorAll('[data-w]').forEach((b) => { b.onclick = () => { which = b.dataset.w; open.clear(); draw(); }; });
    const allBtn = document.getElementById('gms-all');
    if (allBtn) allBtn.onclick = () => { const all = tested.length && tested.every((r) => open.has(r.id)); tested.forEach((r) => (all ? open.delete(r.id) : open.add(r.id))); draw(); };
    app.querySelectorAll('.gms-toggle').forEach((b) => {
      b.onclick = () => { const id = b.dataset.r; open.has(id) ? open.delete(id) : open.add(id); draw(); const n = app.querySelector(`.gms-toggle[data-r="${id}"]`); if (n) n.focus(); };
    });
    wireFooter();
  };
  draw();
}

/** Coaches only: load jumps, effort, trends and consistency for every rower. */
async function showInsights() {
  const v = await api('/api/insights');
  setNav('insights');
  const trend = (t) => (!t ? '<span class="muted">–</span>' : Math.abs(t.changeS) < 0.5 ? 'same'
    : `<span class="${t.changeS < 0 ? 'good-text' : ''}">${t.changeS < 0 ? '▲' : '▼'} ${Math.abs(t.changeS).toFixed(1)}s</span>`);
  // Missed practices lead (David, 2026-11-03); load jumps stay, quieter: a ▲ with no pill.
  const jump = (w) => (w.changePct === null ? '<span class="muted">–</span>'
    : w.flag ? `<span class="jump" title="More than ${v.jumpPct}% above their 3-week average">▲ ${w.changePct > 0 ? '+' : ''}${w.changePct}%</span>`
      : `<span class="muted">${w.changePct > 0 ? '+' : ''}${w.changePct}%</span>`);
  const loadCell = (w, c = '') => `<td class="r${c}">${fmtMin(w.total)}</td><td class="r${c}">${jump(w)}</td>`;
  let which = 'season';
  const draw = () => {
  const over = v.rowers.filter((r) => r.oyo.pct !== null && r.oyo.pct >= v.overreachPct).sort((x, y) => y.oyo.pct - x.oyo.pct);
  const pc = (r) => (which === 'recent' ? r.attendance.recent : r.attendance.season);
  const low = v.rowers.filter((r) => pc(r) !== null && pc(r) < 80).sort((x, y) => pc(x) - pc(y));
  const run = v.testsRun || { has2k: true, has20: true };   // only a test the team has done can be missing
  const miss2k = (r) => run.has2k && !r.tests.has2k, miss20 = (r) => run.has20 && !r.tests.has20;
  const noTest = v.rowers.filter((r) => miss2k(r) || miss20(r));
  const rowLink = (r, right) => `<div class="ins-row"><a href="#/athlete/${encodeURIComponent(r.id)}">${esc(r.name)}</a> <span class="muted small">${esc(r.squad)}</span><span class="r">${right}</span></div>`;
  const lb = v.logbook && v.logbook.active ? v.logbook : null;
  const lbTile = lb ? tile('Missing Logbook Account', lb.missing ? lb.missing.length : '–', lb.missing ? 'not connected to Concept2' : 'could not check') : '';
  const alerts = `<div class="grid">${tile('Overreaching on OYO', over.length, `${v.overreachPct}% or more of Standard`)}${tile('Attendance Under 80%', low.length, which === 'recent' ? `last ${v.attendanceRecent} practices` : 'this season')}${tile("Missing a Test", noTest.length, "2k or 20' this school year")}${lbTile}</div>
    <!-- Layout review (David, 2026-11-16): the short lists side by side, sized to their content; the long one full width below. -->
    <div class="cols ins-cols">
      <div class="card"><div class="ins-head"><h2>Attendance Under 80%</h2><div class="seg" role="group" aria-label="Attendance period"><button type="button" data-att="season" aria-pressed="${which === 'season'}">Season</button><button type="button" data-att="recent" aria-pressed="${which === 'recent'}">Past 2 weeks</button></div></div>
        <p class="muted small">${which === 'recent' ? `Last ${v.attendanceRecent} practices.` : 'This school year.'} Make-ups count.</p>${low.length ? low.map((r) => rowLink(r, `<b class="num">${pc(r)}%</b>`)).join('') : '<p class="muted">Nobody.</p>'}</div>
      <div class="card"><h2>Missing a Test</h2><p class="muted small">No 2k or 20' this school year${!run.has2k ? " (no team 2k yet)" : ''}.</p>${noTest.length ? noTest.map((r) => rowLink(r, `<span class="muted small">${[miss2k(r) && 'no 2k', miss20(r) && "no 20'"].filter(Boolean).join(', ')}</span>`)).join('') : '<p class="muted">Everyone has both.</p>'}</div>
      ${lb ? `<div class="card"><h2>Missing Logbook Account</h2><p class="muted small">Not connected to Logbook.</p>${!lb.missing ? '<p class="muted">Could not load list. Reload.</p>' : lb.missing.length ? lb.missing.map((r) => rowLink(r, '<img class="c2" src="/icons/concept2.png" alt="" width="18" height="18" style="opacity:.4">')).join('') : '<p class="muted">Everyone is connected.</p>'}</div>` : ''}
    </div>
      <div class="card ins-wide"><h2>Overreaching on OYO</h2><p class="muted small">OYO at ${v.overreachPct}%+ of Standard, this week.</p><div class="ins-list">${over.length ? over.map((r) => rowLink(r, `<b class="num">${fmtMin(r.oyo.minutes)}</b> <span class="pill warn">${r.oyo.pct}% of Standard</span>`)).join('') : '<p class="muted">Nobody this week.</p>'}</div></div>
`;
  app.innerHTML = `${staleNote(v.meta)}<div class="head"><div><div class="eyebrow">Coaches only</div><h1>Insights</h1></div></div>
    ${alerts}
    <div class="card"><div class="table-wrap"><table class="insights">
      <tr><th>Rower</th><th class="r">Missed, 4 wks</th><th class="r" colspan="2">This week so far</th><th class="r c-last" colspan="2">Last week</th>
        <th class="r c-split">Steady split</th><th class="r c-est">Est. 2k</th><th class="r c-month">${fmtDate(v.today, { month: 'long' })}</th><th class="r c-streak">Streak</th></tr>
      ${v.rowers.map((r) => `<tr><td><a href="#/athlete/${encodeURIComponent(r.id)}">${esc(r.name)}</a> <span class="muted small sq">${esc(r.squad)}</span></td>
        <td class="r">${r.missed.count ? `${r.missed.flag ? '<span class="pill warn">' : '<span>'}${r.missed.count}</span><div class="muted small miss-d">${r.missed.open} open · ${r.missed.overdue} overdue</div>` : '<span class="muted">0</span>'}</td>
        ${loadCell(r.thisWeek)}${loadCell(r.lastWeek, ' c-last')}
        <td class="r c-split">${trend(r.splitTrend)}</td><td class="r c-est">${r.projected2k ? fmtTime(r.projected2k) : ''}</td>
        <td class="r c-month">${r.month.pct === null ? '–' : `${r.month.pct}% <span class="muted small">${r.month.done}/${r.month.expected}</span>`}</td>
        <td class="r c-streak">${r.month.streak}</td></tr>`).join('')}
    </table></div>
    <p class="muted small">Missed: last ${v.missedWindowDays} days; ${v.missedFlagAt}+ flagged.</p></div>
    ${footer(v.meta)}`;
  app.querySelectorAll('[data-att]').forEach((b) => { b.onclick = () => { which = b.dataset.att; draw(); }; });
  wireFooter();
  };
  draw();
}

/** Coaches only: log a workout for an athlete. The test question appears only for ONE piece of exactly 2000 m, 500 m, 100 m or 20:00.0. */
/** Athletes only: log her own run, ride or swim from her phone. */
async function showLogMine() {
  setNav('logrun');
  openLogMine({ app, esc, fmtDay, signedOut: () => showLogin('You were signed out. Please sign in again.') });
}

async function showLogFor() {
  const team = await api('/api/team');
  setNav('log');
  const athletes = [...team.athletes].sort((x, y) => x.name.localeCompare(y.name));
  const today = new Date().toLocaleDateString('en-CA');
  const dayOpts = Array.from({ length: 15 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - i); return d.toLocaleDateString('en-CA'); });
  const S = { athlete: '', date: today, type: 'practice', status: 'full', makeup: dayOpts[1], activity: 'Erg (RowErg)', photo: '', photoName: '', mode: 'single', time: '', dist: '', rate: '', pieces: '', rpe: '', drag: '', note: '', test: null, msg: '', err: '', busy: false, rid: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) };
  const onErg = () => S.activity === 'Erg (RowErg)';
  const tenths = (t) => { const m = /^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?:\.(\d))?$/.exec(String(t).trim()); return m ? ((+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3]) * 10 + (m[4] ? +m[4] : 0) : null; };
  const lines = () => String(S.pieces).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const pieceText = () => (S.mode === 'single' ? `${S.time.trim()}, ${S.dist.replace(/[,\s]/g, '')}${onErg() && S.rate.trim() ? ', ' + S.rate.trim() : ''}` : lines().join('\n'));
  /** The test this entry could be, or null: exactly one piece, 2000 m, 500 m or 100 m (any time), or exactly 20:00.0. */
  const testKind = () => {
    if (S.type === 'practice' && S.status === 'out') return null;
    if (!onErg()) return null;   // a test is always on the RowErg
    const one = S.mode === 'single' ? [[S.time, S.dist.replace(/[,\s]/g, '')]] : [];   // intervals never ask (David, 2026-11-11)
    if (one.length !== 1) return null;
    const [t, m] = one[0];
    if (tenths(t) === 12000) return { key: '20min', label: "20:00", what: "20' test" };
    const meters = /^\d{1,5}$/.test(String(m)) ? +m : null;
    return { 2000: { key: '2000m', label: '2000 m', what: '2k test' }, 500: { key: '500m', label: '500 m', what: '500 m power check' }, 100: { key: '100m', label: '100 m', what: '100 m power check' } }[meters] || null;
  };
  const field = (label, k, extra = '') => `<label class="f">${label}<input class="in" data-f="${k}" value="${esc(S[k])}" autocomplete="off" ${extra}></label>`;
  /** Run pace per mile and per km from the typed time and meters, shown under the fields. */
  const paceText = () => {
    const t = tenths(S.time), m = +S.dist.replace(/[,\s]/g, '');
    if (!t || !(m > 0)) return 'Pace shows here once time and distance are typed.';
    const per = (meters) => { const sec = Math.round(t / 10 / m * meters); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); };
    return `Pace ${per(1609.344)} per mile, ${per(1000)} per km.`;
  };
  const paceHint = () => (S.activity === 'Run' ? `<p class="muted small" id="lf-pace">${paceText()}</p>` : '');
  const draw = () => {
    const kind = testKind(), out = S.type === 'practice' && S.status === 'out';
    if (!kind) S.test = null;
    app.innerHTML = `<div class="head"><div><div class="eyebrow">Coach · Log for an Athlete</div><h1>Log Activity</h1><p class="muted">Updates in ~5 min.</p></div></div>
      <form class="card logfor" id="logfor" novalidate>
        <label class="f">Athlete<select class="in" data-f="athlete"><option value="">Choose an athlete</option>${athletes.map((x) => `<option value="${esc(x.id)}"${x.id === S.athlete ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <label class="f">Activity<select class="in" data-f="activity">${['Erg (RowErg)', 'BikeErg', 'Run', 'Bike', 'Stair stepper', 'Swim', 'Elliptical'].map((a) => `<option value="${esc(a)}"${a === S.activity ? ' selected' : ''}>${a === 'Erg (RowErg)' ? 'Erg (RowErg)' : esc(a)}</option>`).join('')}</select></label>
        <div class="lf-row"><label class="f">Date<select class="in" data-f="date">${dayOpts.map((d, i) => `<option value="${d}"${d === S.date ? ' selected' : ''}>${i === 0 ? 'Today' : i === 1 ? 'Yesterday' : fmtDay(d)}</option>`).join('')}</select></label>
          <label class="f">Workout<select class="in" data-f="type"><option value="practice"${S.type === 'practice' ? ' selected' : ''}>Practice</option><option value="oyo"${S.type === 'oyo' ? ' selected' : ''}>OYO</option><option value="makeup"${S.type === 'makeup' ? ' selected' : ''}>Make-up</option></select></label></div>
        ${S.type === 'practice' ? `<div class="seg" role="group" aria-label="Practice status">${[['full', 'Completed'], ['modified', 'Modified'], ['out', 'Out']].map(([v, l]) => `<button type="button" data-status="${v}" aria-pressed="${S.status === v}">${l}</button>`).join('')}</div>` : ''}
        ${S.type === 'makeup' ? `<label class="f">Make-up for<select class="in" data-f="makeup">${dayOpts.slice(1).map((d) => `<option value="${d}"${d === S.makeup ? ' selected' : ''}>${fmtDay(d)}</option>`).join('')}</select></label>` : ''}
        ${out ? field('Note for coaches (optional)', 'note') : `
        <div class="seg" role="group" aria-label="Pieces">${[['single', 'Single piece'], ['intervals', 'Intervals']].map(([v, l]) => `<button type="button" data-mode="${v}" aria-pressed="${S.mode === v}">${l}</button>`).join('')}</div>
        ${S.mode === 'single' ? `<div class="lf-row">${field('Time (min:sec.tenth)', 'time', 'placeholder="20:00.0"')}${field('Distance (meters)', 'dist', `inputmode="numeric" placeholder="${S.activity === 'Run' ? '5000' : '4936'}"`)}${onErg() ? field('Stroke rate (optional)', 'rate', 'inputmode="numeric"') : ''}</div>${paceHint()}`
          : `<label class="f">One line per piece: time, meters, rate (optional), rest time (optional)<textarea class="in" data-f="pieces" rows="5" placeholder="7:44.8, 2000, 31, 4:00">${esc(S.pieces)}</textarea></label>`}
        <div class="lf-row">${S.activity === 'Erg (RowErg)' || S.activity === 'BikeErg' ? field('Drag factor (optional)', 'drag', 'inputmode="numeric"') : ''}</div>
        ${kind ? `<div class="card hl" id="lf-test"><b>This piece is exactly ${kind.label}. Is it a test?</b><div class="seg" role="group" aria-label="Is it a test?"><button type="button" data-test="yes" aria-pressed="${S.test === 'yes'}">Yes, a test</button><button type="button" data-test="no" aria-pressed="${S.test === 'no'}">No</button></div>
          <p class="muted small">${S.test === 'yes' ? `${kind.what}: counts on Benchmarks${kind.key === '500m' || kind.key === '100m' ? ' (no stars or GMS %)' : ' and stars'}.` : S.test === 'no' ? 'Normal workout, not on Benchmarks.' : 'Pick one before saving.'}</p></div>`
          : !onErg() ? ''
          : '<p class="muted small">Test: single 2000, 500, 100 m or 20:00.</p>'}
        ${field('Note for coaches (optional)', 'note')}
        <div class="f"><span>Photo of the screen or watch (optional)</span>${S.photo ? `<div class="lf-row"><span class="pill">${esc(S.photoName || 'Photo added')}</span> <button class="btn ghost sm" type="button" id="lf-photo-x">Remove</button></div>` : '<input class="in" type="file" id="lf-photo" accept="image/*" aria-label="Photo of the screen or watch">'}</div>`}
        ${S.err ? `<p class="error" role="alert">${esc(S.err)}</p>` : ''}${S.msg ? `<p class="notice" role="status">${esc(S.msg)}</p>` : ''}
        <div class="actions"><button class="btn" type="submit"${S.busy ? ' disabled' : ''}>${S.busy ? 'Saving…' : 'Save workout'}</button></div></form>`;
    const f = app.querySelector('#logfor');
    f.querySelectorAll('[data-f]').forEach((el) => { el.oninput = () => { S[el.dataset.f] = el.value; S.msg = ''; S.err = ''; if (['time', 'dist', 'pieces'].includes(el.dataset.f)) refreshTest(); const pc = app.querySelector('#lf-pace'); if (pc) pc.textContent = paceText(); }; el.onchange = () => { S[el.dataset.f] = el.value; if (el.tagName !== 'SELECT' || ['athlete', 'date', 'makeup'].includes(el.dataset.f)) return; draw(); }; });
    f.querySelectorAll('[data-status]').forEach((b) => { b.onclick = () => { S.status = b.dataset.status; draw(); }; });
    f.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { S.mode = b.dataset.mode; S.test = null; draw(); }; });
    f.querySelectorAll('[data-test]').forEach((b) => { b.onclick = () => { S.test = b.dataset.test; draw(); }; });
    const pick = f.querySelector('#lf-photo');
    if (pick) pick.onchange = async () => {
      const file = pick.files && pick.files[0];
      if (!file) return;
      try { S.photo = await shrinkPhoto(file); S.photoName = file.name; S.err = ''; } catch { S.err = 'That photo could not be read. Try another one.'; }
      draw();
    };
    const drop = f.querySelector('#lf-photo-x');
    if (drop) drop.onclick = () => { S.photo = ''; S.photoName = ''; draw(); };
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      if (!S.athlete) { S.err = 'Choose an athlete.'; draw(); return; }
      if (testKind() && !S.test) { S.err = 'Answer the test question first.'; draw(); return; }
      S.busy = true; S.err = ''; S.msg = ''; draw();
      const form = { date: S.date, activity: S.activity, type: S.type, status: S.type === 'practice' ? S.status : '', makeup_for: S.type === 'makeup' ? S.makeup : '', rpe: '', drag: S.activity === 'Erg (RowErg)' || S.activity === 'BikeErg' ? S.drag : '', note: S.note };
      if (!(S.type === 'practice' && S.status === 'out')) { form.pieces = pieceText(); if (testKind()) form.test = S.test; }
      try {
        const res = await fetch('/api/log', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ athleteId: S.athlete, requestId: S.rid, form, ...(S.photo ? { photo: S.photo } : {}) }) });
        const out2 = await res.json().catch(() => ({}));
        if (res.status === 401) { showLogin('You were signed out. Please sign in again.'); return; }
        if (!res.ok) { S.err = out2.error || 'Nothing was saved.'; }
        else {
          S.msg = `Saved${out2.athlete ? ' for ' + out2.athlete : ''}${out2.test ? ' as a test' : ''}${out2.photo === 'failed' ? ', but the photo could not be saved' : out2.photo ? ' with the photo' : ''}.`;
          Object.assign(S, { photo: '', photoName: '', time: '', dist: '', rate: '', pieces: '', rpe: '', drag: '', note: '', test: null, rid: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) });
        }
      } catch { S.err = 'Could not reach the site. Nothing was saved.'; }
      S.busy = false; draw();
    };
  };
  /** Only the test card changes while typing, so the field you are in keeps focus. */
  const refreshTest = () => { const before = !!app.querySelector('#lf-test'), after = !!testKind(); if (before !== after) { const el = document.activeElement, k = el && el.dataset && el.dataset.f, pos = el && el.selectionStart; draw(); const n = k && app.querySelector(`[data-f="${k}"]`); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch { /* not a text field */ } } } };
  draw();
}

/**
 * Coach pages that read the Sheet live (Weights, Settings, Plan) take several seconds when Apps Script is cold.
 * The last answer is kept in memory only (never on disk) so a return visit draws at once and refreshes behind it,
 * and the three are fetched in the background right after a coach opens the site (David, 2026-11-14).
 */
const LIVE = new Map();
const LIVE_PATHS = ['/api/weights', '/api/settings', '/api/workouts'];
function liveGet(path) {
  const hit = LIVE.get(path);
  const fresh = api(path).then((v) => { LIVE.set(path, v); return v; });
  fresh.catch(() => {});
  return hit ? { cached: hit, fresh } : { cached: null, fresh };
}
let warmed = false;
function warmLive() {
  if (warmed || !isCoach()) return;
  warmed = true;
  setTimeout(() => LIVE_PATHS.forEach((p) => { if (!LIVE.has(p)) api(p).then((v) => LIVE.set(p, v)).catch(() => {}); }), 1500);
}

/** Coaches only: current weight per rower, entered here instead of in the hidden tab. Weight never reaches a team or athlete page. */
async function showWeights() {
  const live = liveGet('/api/weights');
  let v = live.cached || await live.fresh;
  setNav('weights');
  let editing = null, msg = '', saving = false;
  const draw = () => {
    const n = (s) => v.rows.filter((r) => r.status === s).length;
    app.innerHTML = `<div class="head"><div><div class="eyebrow">Coach tools · athletes never see this page</div><h1>Weights</h1><p class="muted">Current weight only.</p></div></div>
      <div class="grid">${tile('Current', n('Current'), 'entered this school year')}${tile('Due', n('Due'), `entered before ${fmtDate(v.yearStart)}`)}${tile('Missing', n('Missing'), 'tests score unadjusted')}</div>
      ${msg ? `<p class="notice" role="status">${esc(msg)}</p>` : ''}
      <div class="card"><div class="table-wrap"><table class="wt-table">
        <tr><th>Athlete</th><th class="r">Weight (lb)</th><th class="hide-sm">Entered by</th><th class="hide-sm">Updated</th><th>Status</th><th></th></tr>
        ${v.rows.map((r) => `<tr><td>${esc(r.name)} <span class="muted small">${esc(r.squad)}</span></td>
          <td class="r">${editing === r.id ? `<input class="wt-in" id="wt-in" inputmode="decimal" autocomplete="off" aria-label="Weight in pounds for ${esc(r.name)}" value="${r.lb ?? ''}" placeholder="lb">` : r.lb === null ? '–' : r.lb}</td>
          <td class="hide-sm">${esc(r.by || '–')}</td><td class="hide-sm">${r.day ? fmtDate(r.day, { month: 'short', day: 'numeric', year: 'numeric' }) : '–'}</td>
          <td><span class="pill ${r.status === 'Current' ? '' : 'warn'}">${r.status}</span></td>
          <td class="r">${editing === r.id ? `<button class="btn sm" type="button" data-wsave="${esc(r.id)}">Save</button> <button class="btn ghost sm" type="button" data-wcancel="1">Cancel</button>` : `<button class="btn ghost sm" type="button" data-wedit="${esc(r.id)}">${r.status === 'Missing' ? 'Enter' : 'Edit'}</button>`}</td></tr>`).join('')}
      </table></div></div>`;
    const input = app.querySelector('#wt-in');
    if (input) { input.focus(); input.select(); input.onkeydown = (e) => { if (e.key === 'Enter') app.querySelector('[data-wsave]').click(); if (e.key === 'Escape') { editing = null; draw(); } }; }
    app.querySelectorAll('[data-wedit]').forEach((b) => { b.onclick = () => { editing = b.dataset.wedit; msg = ''; draw(); }; });
    app.querySelectorAll('[data-wcancel]').forEach((b) => { b.onclick = () => { editing = null; draw(); }; });
    app.querySelectorAll('[data-wsave]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        const before = v;
        try {
          // Shows the new weight at once; the Sheet confirms behind it and the old row comes back if it refuses.
          const id = b.dataset.wsave, raw = app.querySelector('#wt-in').value;
          const num = Number(String(raw).trim().replace(/\s*lbs?\.?$/i, ''));
          if (/^\d{2,3}(\.\d)?$/.test(String(raw).trim().replace(/\s*lbs?\.?$/i, '')) && num >= 60 && num <= 300) {
            v = { ...v, rows: v.rows.map((r) => (r.id === id ? { ...r, lb: num, day: v.today, status: 'Current', by: (SESSION && SESSION.coachName) || r.by } : r)) };
            editing = null; msg = 'Saving…'; saving = true; draw();
          }
          const res = await fetch('/api/weights', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ athleteId: id, lb: raw }) });
          const out = await res.json().catch(() => ({}));
          saving = false;
          if (res.status === 401) { showLogin('You were signed out. Please sign in again.'); return; }
          if (!res.ok) { v = before; editing = id; msg = out.error || 'Nothing was saved.'; draw(); return; }
          v = out; LIVE.set('/api/weights', out); editing = null; msg = 'Saved.';
        } catch { if (saving) { v = before; } saving = false; msg = 'Could not reach the site. Nothing was saved.'; }
        draw();
      };
    });
  };
  draw();
  if (live.cached) live.fresh.then((nv) => { if (!editing && !saving && location.hash === '#/weights') { v = nv; draw(); } }).catch(() => {});
}

/** Coaches only: build a workout and schedule it. Saves to the Sheet's Workouts and Schedule tabs. */
async function showPlan() {
  const live = liveGet('/api/workouts');
  const v = live.cached || await live.fresh;
  setNav('plan');
  openPlan(v, { app, esc, fmtDate, signedOut: () => showLogin('You were signed out. Please sign in again.'),
    saved: (out) => LIVE.set('/api/workouts', out), refresh: live.cached ? live.fresh : null, stillHere: () => location.hash === '#/plan' });
}

/** Coaches only: build boats from today's group. Nothing is saved. */
async function showLineups() {
  const v = await api('/api/lineups');
  setNav('lineups');
  openLineups(v.rowers, { app, esc, fmtTime, fmtNum });
}

/** Everyone on the team (David, 2026-11-12): name, season %, then the last practice days. Athletes see themselves first. */
async function showCompletion() {
  const v = await api('/api/completion');
  setNav('completion');
  const name = { F: 'Completed', M: 'Modified', U: 'Made up', P: 'Absent, make-up still open', O: 'Absent', W: 'Week in progress' };
  const dot = (c, d) => `<span class="ad ad-${c || 'N'}" title="${esc(fmtDate(d, { month: 'short', day: 'numeric' }) + ' · ' + (c ? name[c] : 'No session'))}"></span>`;
  const mine = !isCoach() && me() ? me().id : null;
  const rows = [...v.rows].sort((x, y) => (x.id === mine ? -1 : 0) - (y.id === mine ? -1 : 0) || (y.pct ?? -1) - (x.pct ?? -1) || x.name.localeCompare(y.name));
  const own = mine ? rows.find((r) => r.id === mine) : null;
  const withPct = rows.filter((r) => r.pct !== null);
  const present = withPct.reduce((n, r) => n + r.done, 0), planned = withPct.reduce((n, r) => n + r.expected, 0);
  const low = withPct.filter((r) => r.pct < 80).length;
  const open = rows.reduce((n, r) => n + r.cells.filter((c) => c === 'P').length, 0);
  app.innerHTML = `${staleNote(v.meta)}<div class="head"><div><h1>Attendance</h1></div></div>
    <div class="tiles">${tile('Team Present', planned ? Math.round((100 * present) / planned) + '%' : '–')}${mine ? tile('Your Make-Ups Open', own ? own.cells.filter((c) => c === 'P').length : 0) : `${tile('Under 80%', low)}${tile('Make-Ups Open', open)}`}</div>
    <div class="card att"><div class="legend">${['F', 'M', 'U', 'P', 'O', 'N'].map((k) => `<span><span class="ad ad-${k}"></span> ${k === 'N' ? 'No session' : k === 'P' ? 'Make-up open' : name[k]}</span>`).join('')}</div>
      <div class="att-head"><span>${mine ? '' : 'Athlete (sorted by %)'}</span><span>Last ${v.dates.length} practices, oldest to newest</span><span>Season attendance</span></div>
      ${rows.map((r) => `<div class="att-row${r.id === mine ? ' me' : ''}"><a class="nm" href="#/athlete/${encodeURIComponent(r.id)}">${esc(r.name)}${r.id === mine ? ' (you)' : ''}</a>
        <span class="att-dots${v.dates.length >= 15 ? ' full' : ''}">${r.cells.map((c, i) => dot(c, v.dates[i])).join('')}</span>
        <span class="att-bar"><span class="meter slim"><span class="fill" style="width:${r.pct ?? 0}%"></span></span><b class="num">${r.pct === null ? '–' : r.pct + '%'}</b></span></div>`).join('')}
      <p class="note">Circles: last ${v.dates.length} practices. %: season.</p></div>
    ${isCoach() && v.markDays ? `<div class="card" id="mark-card"><h2>Change a Mark</h2>
      <p class="muted small">Fix a wrongly counted practice.</p>
      <div class="markform">
        <label>Athlete<select id="mk-athlete"><option value="">Choose…</option>${[...v.rows].sort((x, y) => x.name.localeCompare(y.name)).map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}</select></label>
        <label>Practice day<select id="mk-date">${v.markDays.map((d) => `<option value="${esc(d)}">${esc(fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' }))}</option>`).join('')}</select></label>
        <label>Mark<span class="seg" role="group" aria-label="Mark">${[['completed', 'Completed'], ['modified', 'Modified'], ['missed', 'Missed']].map(([k, l]) => `<button type="button" data-mark="${k}" aria-pressed="false">${l}</button>`).join('')}</span></label>
        <label>Note (optional)<input id="mk-note" type="text" maxlength="200" autocomplete="off" placeholder="First day, no workout to log"></label>
        <div class="markact"><button class="btn" type="button" id="mk-save" disabled>Save mark</button><span id="mk-msg" class="muted small" role="status"></span></div>
      </div></div>` : ''}
    ${footer(v.meta)}`;
  wireFooter();
  if (isCoach() && v.markDays) wireMarkForm();
}

/** Coaches: the Change a mark form on Attendance. One save at a time; a retry after a dropped reply reuses its request id. */
function wireMarkForm() {
  const ath = app.querySelector('#mk-athlete'), day = app.querySelector('#mk-date'), note = app.querySelector('#mk-note');
  const save = app.querySelector('#mk-save'), msg = app.querySelector('#mk-msg');
  let mark = '', rid = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()), busy = false;
  const ready = () => { save.disabled = busy || !ath.value || !day.value || !mark; };
  const fresh = () => { rid = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()); };
  app.querySelectorAll('[data-mark]').forEach((b) => { b.onclick = () => { mark = b.dataset.mark; app.querySelectorAll('[data-mark]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); fresh(); ready(); }; });
  [ath, day].forEach((el) => { el.onchange = () => { fresh(); msg.textContent = ''; ready(); }; });
  save.onclick = async () => {
    busy = true; ready(); msg.textContent = 'Saving…';
    const who = ath.options[ath.selectedIndex].text, label = { completed: 'Completed', modified: 'Modified', missed: 'Missed' }[mark];
    try {
      const res = await fetch('/api/attendance-mark', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ athleteId: ath.value, date: day.value, mark, note: note.value.trim(), requestId: rid }) });
      const out = await res.json().catch(() => ({}));
      if (res.status === 401) { showLogin('You were signed out. Please sign in again.'); return; }
      if (!res.ok) msg.textContent = out.error || 'Nothing was saved.';
      else { msg.textContent = out.message || `Saved: ${who}, ${day.options[day.selectedIndex].text}, ${label}. The page shows it within about 5 minutes.`; note.value = ''; fresh(); }
    } catch { msg.textContent = 'Could not reach the site. Nothing was saved.'; }
    busy = false; ready();
  };
}

/**
 * Balance trend chart (David, 2026-11-14): each test as % change in watts from her first result, on a real time axis.
 * trend = balanceTrend from /api/balance. Lines are told apart by weight, dash and direct labels, not colour alone.
 */
function balanceChart(trend, today, size = null) {
  const tests = [['20min', "20'", 'bal-l20'], ['2000m', '2k', 'bal-l2k'], ['100m', '100m', 'bal-l100']]
    .map(([t, label, cls]) => ({ t, label, cls, pts: trend[t].points })).filter((x) => x.pts.length);
  if (!tests.length) return '<p class="empty">No tests yet.</p>';
  const narrow = window.innerWidth < 600;
  const W = size ? size.W : narrow ? 380 : 640, H = size ? size.H : 200, padL = 40, padB = 24, padT = 12, padR = narrow ? 64 : 76;
  const day = (d) => new Date(d + 'T12:00:00').getTime();
  const all = tests.flatMap((x) => x.pts);
  const t0 = Math.min(...all.map((p) => day(p.date))), t1 = Math.max(day(today), ...all.map((p) => day(p.date)));
  const span = Math.max(t1 - t0, 86400000);
  const lo = Math.min(0, ...all.map((p) => p.pct)) - 1, hi = Math.max(0, ...all.map((p) => p.pct)) + 1;
  const x = (d) => padL + ((day(d) - t0) / span) * (W - padL - padR);
  const y = (v) => padT + (H - padT - padB) * (1 - (v - lo) / (hi - lo));
  const signed = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}%`;
  const grid = [lo, 0, hi].map((v) => `<line class="grid-line" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"${v === 0 ? ' stroke-dasharray="3 3"' : ''}/>` +
    (v === lo && y(0) - y(lo) < 14 ? '' : `<text class="axis" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)}%</text>`)).join('');
  const lines = tests.map((s) => `<path d="${s.pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.pct).toFixed(1)}`).join('')}" class="bal-line ${s.cls}"/>`).join('');
  const dots = tests.map((s) => s.pts.map((p) => `<circle cx="${x(p.date).toFixed(1)}" cy="${y(p.pct).toFixed(1)}" r="4.5" class="bal-dot ${s.cls}"
      data-tip="${esc(`<b>${fmtDate(p.date)}</b><br>${s.label}: ${Math.round(p.watts)} W · ${fmtResult({ test: s.t, ...p })} · ${signed(p.pct)}`)}"/>`).join('')).join('');
  // Direct labels at the right end, nudged apart when two ends are within 12px.
  const ends = tests.map((s) => ({ s, y: y(s.pts[s.pts.length - 1].pct), text: `${s.label} ${signed(s.pts[s.pts.length - 1].pct)}` })).sort((a1, b1) => a1.y - b1.y);
  ends.forEach((e, i) => { if (i && e.y - ends[i - 1].y < 12) e.y = ends[i - 1].y + 12; });
  const labels = ends.map((e) => `<text class="bal-end ${e.s.cls}" x="${W - padR + 8}" y="${e.y + 4}">${esc(e.text)}</text>`).join('');
  const years = [new Date(t0).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }), new Date(t1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' })];
  const axisX = `<text class="axis" x="${padL}" y="${H - 6}">${years[0]}</text><text class="axis" x="${W - padR}" y="${H - 6}" text-anchor="end">${years[1]}</text>`;
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Change in watts from the first result, by test">${grid}${axisX}${lines}${dots}${labels}</svg></div>`;
}

async function showBalance() {
  const v = await api('/api/balance');
  setNav('balance');
  let squad = 'all', sort = 'endurance';
  const open = new Set();
  const back = restoreUi && restoreUi.ui && restoreUi.ui.page === 'balance' ? restoreUi.ui : null;
  if (back) {
    if (['all', 'varsity', 'novice'].includes(back.squad)) squad = back.squad;
    if (['endurance', 'sprint', 'name'].includes(back.sort)) sort = back.sort;
    (back.open || []).forEach((id) => open.add(id));
  }
  pageUi = () => ({ page: 'balance', squad, sort, open: [...open] });
  let focusId = null;
  const signed = (n) => `${n > 0 ? '+' : ''}${Math.abs(n) < 1 ? n.toFixed(1) : Math.round(n)}%`;
  const months = Math.round(v.windowDays / 30.4), weakMonths = Math.round((v.halfLifeDays * Math.log2(1 / v.weakBelow)) / 30.4);
  const noTest = { sprint: ['100m', '100m'], endurance: ['20min', "20'"] };
  const dash = '–';
  const draw = () => {
    const all = v.rowers;
    const lean = (r, k) => (r[k] && r[k].leanPct !== null ? r[k].leanPct : null);
    const scale = Math.max(10, ...all.flatMap((r) => ['sprint', 'endurance'].map((k) => Math.abs(lean(r, k) ?? 0))));
    const shown = all.filter((r) => squad === 'all' || r.squad === (squad === 'varsity' ? 'Varsity' : 'Novice'))
      .sort((a, b) => {
        if (sort === 'name') return a.name.localeCompare(b.name);
        const la = lean(a, sort), lb = lean(b, sort);
        return (la === null) - (lb === null) || (lb ?? 0) - (la ?? 0) || a.name.localeCompare(b.name);
      });
    const chg = (t) => { const c = v.team.change[t]; return c.pct === null ? dash : signed(c.pct); };
    const chgSub = (t) => `this school year · ${v.team.change[t].rowers} rower${v.team.change[t].rowers === 1 ? '' : 's'}`;
    const wattsOf = (r, t) => (r.trend[t].best ? r.trend[t].best.watts : dash);
    const cell = (r, k, label) => {
      const g = r[k];
      const [t, tl] = noTest[k];
      if (!g) return `<div class="bal-cell"><span class="bal-lab">${label}</span><span class="muted small">${!r.trend['2000m'].best ? 'no 2k test' : !r.trend[t].best ? `no ${tl} test` : 'no pair'}</span></div>`;
      if (g.leanPct === null) return `<div class="bal-cell"><span class="bal-lab">${label}</span><span class="muted small">needs ${v.minTeam} rowers</span></div>`;
      const w = Math.min(50, (Math.abs(g.leanPct) / scale) * 50), pos = g.leanPct >= 0;
      const actual = k === 'sprint' ? g.wattsHi : g.wattsLo;
      return `<div class="bal-cell${g.weak ? ' weak' : ''}"><span class="bal-lab">${label}</span>
        <span class="bal-bar" role="img" aria-label="${label} lean ${pos ? 'plus' : 'minus'} ${Math.abs(g.leanPct)} percent" title="Expected ${g.expectedWatts} W from the 2k, actual ${actual} W"><i class="${pos ? 'pos' : 'neg'}" style="width:${w}%"></i></span>
        <b class="num">${signed(g.leanPct)}</b>${g.weak ? `<span class="muted small bal-weak">tests ${g.daysApart} days apart</span>` : ''}</div>`;
    };
    const detail = (r) => {
      const tile3 = [['20min', "20'"], ['2000m', '2k'], ['100m', '100m']].map(([t, label]) => {
        const b = r.trend[t].best, s = r.trend[t].sinceLastPct;
        return tile(label, b ? `${b.watts} W` : dash, b ? `${fmtResult({ test: t, ...b })} · ${split({ test: t, ...b })} /500m<br>${fmtDate(b.date, { month: 'short', day: 'numeric', year: 'numeric' })}${s !== null ? `<br>${signed(s)} since last test` : ''}` : 'no result in 12 months');
      }).join('');
      return `<div class="bal-detail"><div class="bal-tiles">${tile3}</div><div class="bal-chart">${balanceChart(r.trend, v.today)}${r.sentence ? `<p class="note">${esc(r.sentence)}</p>` : ''}</div></div>`;
    };
    const seg = (key, cur, items) => `<div class="seg" role="group" aria-label="${key}">${items.map(([val, label]) => `<button type="button" data-${key}="${val}" aria-pressed="${cur === val}">${label}</button>`).join('')}</div>`;
    const mid = v.middle;
    const so = (m, f) => (m.ratio === null ? dash : f(m));
    app.innerHTML = `${staleNote(v.meta)}<div class="head"><div><div class="eyebrow">Coaches only</div><h1>Balance</h1></div>
      <div class="bal-ctl">${seg('squad', squad, [['all', 'All'], ['varsity', 'Varsity'], ['novice', 'Novice']])}${seg('sort', sort, [['endurance', 'Endurance'], ['sprint', 'Sprint'], ['name', 'Name']])}</div></div>
      <div class="tiles">${tile('All Three Tests', `${v.team.allThree}/${v.team.rowers}`, `last ${months} months`)}${tile("Team 20'", chg('20min'), chgSub('20min'))}${tile('Team 2k', chg('2000m'), chgSub('2000m'))}${tile('Team 100m', chg('100m'), chgSub('100m'))}</div>
      <div class="card bal-list${shown.some((r) => r.sprint) ? '' : ' no-sprint'}"><div class="bal-row bal-headrow"><span>Rower</span><span>Watts <span class="muted small">100m / 2k / 20'</span></span><span>Sprint lean</span><span>Endurance lean</span><span></span></div>
        ${shown.map((r) => `<div class="bal-row"><div class="bal-who"><a class="nm" href="#/athlete/${encodeURIComponent(r.id)}">${esc(r.name)}</a>
            <div class="sub muted small">${esc(r.squad)}${[r.sprint && r.sprint.tag, r.endurance && r.endurance.tag].filter(Boolean).map((t) => ` <span class="pill a">${t}</span>`).join('')}</div></div>
          <span class="bal-watts num">${wattsOf(r, '100m')} / ${wattsOf(r, '2000m')} / ${wattsOf(r, '20min')}</span>
          ${cell(r, 'sprint', 'Sprint')}${cell(r, 'endurance', 'Endurance')}
          <button type="button" class="gms-toggle" data-r="${esc(r.id)}" aria-expanded="${open.has(r.id)}" aria-label="Show trend for ${esc(r.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></div>${open.has(r.id) ? detail(r) : ''}`).join('') || '<p class="empty">No rowers.</p>'}</div>
      <details class="card bal-check"><summary>Model check</summary>
        <div class="table-wrap"><table><tr><th></th><th class="r">Rowers</th><th class="r">Actual</th><th class="r">Paul's Law</th><th class="r">Tracker rule</th></tr>
          ${[['100m vs 2k', v.sprint], ['2k vs 20’', v.endurance]].map(([n, s]) => `<tr><td>${n}</td><td class="r">${s.rowers}</td><td class="r">${s.ratioPct ?? dash}%</td><td class="r">${s.paulPct ?? dash}%</td><td class="r">${s.trackerPct ?? dash}%</td></tr>`).join('')}</table></div>
        <h3>Whitman So Far</h3>
        <div class="table-wrap"><table><tr><th></th><th class="r">Team middle</th><th class="r">Middle 80%</th><th class="r">Rowers</th><th class="r">Pairs</th></tr>
          <tr><td>20' as % of 2k watts</td><td class="r">${so(mid.endurance, (m) => (m.ratio * 100).toFixed(1) + '%')}</td><td class="r">${mid.endurance.p10 === null ? dash : `${(mid.endurance.p10 * 100).toFixed(1)}% to ${(mid.endurance.p90 * 100).toFixed(1)}%`}</td><td class="r">${mid.endurance.rowers}</td><td class="r">${mid.endurance.pairs}</td></tr>
          <tr><td>100m as multiple of 2k watts</td><td class="r">${so(mid.sprint, (m) => m.ratio.toFixed(2) + '×')}</td><td class="r">${mid.sprint.p10 === null ? dash : `${mid.sprint.p10.toFixed(2)}× to ${mid.sprint.p90.toFixed(2)}×`}</td><td class="r">${mid.sprint.rowers}</td><td class="r">${mid.sprint.pairs}</td></tr></table></div></details>
      <div class="card bal-help"><h2>How to Read This Page</h2>
        <h3>The Three Tests</h3>
        <ul><li>20': aerobic engine. Built by steady volume.</li><li>2k: race performance. The anchor for both comparisons.</li><li>100m: max strength and power.</li></ul>
        <h3>Where the Lean Comes From</h3>
        <ol><li>For each rower, take their 2k and the 20' closest to it in time, from the last ${months} months. Same for the 100m.</li>
          <li>Divide the watts. Example: 20' at 179 W and 2k at 209 W means their 20' holds 86% of their 2k power.</li>
          <li>Do the same for every rower and take the team's middle value. Example: 82%.</li>
          <li>A typical teammate with that 2k would pull 171 W. This rower pulled 179 W, so their endurance lean is +5%.</li></ol>
        <h3>Reading the Bars</h3>
        <ul><li>Right (blue): stronger at that test than their 2k suggests.</li><li>Left (darker blue): weaker than their 2k suggests.</li><li>Sprint-leaning / Endurance-leaning: the top quarter of the team on that bar.</li>
          <li>High endurance lean: the engine is there, so the 2k has room to come up.</li><li>Low endurance lean: the 2k is ahead of their base. More steady work.</li><li>Low sprint lean: strength is the limit.</li></ul>
        <h3>What It Is Not</h3>
        <ul><li>The comparison is with this team, not an ideal. There are no target numbers yet.</li><li>Size mostly cancels out, because each rower is compared with their own 2k.</li>
          <li>Greyed rows: the two tests were more than about ${weakMonths} months apart, so read them loosely.</li><li>No bar: a test is missing, or fewer than ${v.minTeam} rowers have the pair.</li></ul>
        <h3>The Trend Chart</h3>
        <p>Tap a rower for each test's % change.</p>
        <h3>Model Check</h3>
        <p>Whitman's numbers vs Paul's Law.</p></div>
      ${footer(v.meta)}`;
    app.querySelectorAll('[data-squad]').forEach((b) => { b.onclick = () => { squad = b.dataset.squad; draw(); }; });
    app.querySelectorAll('[data-sort]').forEach((b) => { b.onclick = () => { sort = b.dataset.sort; draw(); }; });
    app.querySelectorAll('.gms-toggle').forEach((b) => {
      b.onclick = () => { const id = b.dataset.r; open.has(id) ? open.delete(id) : open.add(id); draw(); const n = app.querySelector(`.gms-toggle[data-r="${id}"]`); if (n) n.focus(); };
    });
    // Desktop: the chart is as tall as the three tiles beside it (David, 2026-11-14); drawn at real pixel size so text keeps its size.
    if (window.innerWidth > 560) {
      app.querySelectorAll('.bal-detail').forEach((d) => {
        const row = d.previousElementSibling, id = row && row.querySelector('.gms-toggle').dataset.r;
        const r = all.find((x) => x.id === id), box = d.querySelector('.bal-chart'), note = box.querySelector('.note');
        const h = d.querySelector('.bal-tiles').offsetHeight - (note ? note.offsetHeight + 8 : 0);
        if (r && h > 120 && box.clientWidth > 200) box.querySelector('.chart').innerHTML = balanceChart(r.trend, v.today, { W: Math.round(box.clientWidth), H: Math.round(h) }).replace(/^<div class="chart">|<\/div>$/g, '');
      });
    }
    wireTips(app);
    wireFooter();
  };
  draw();
}

async function showOyo() {
  const v = await api('/api/oyo');
  setNav('oyo');
  let which = 'now';
  const mine = me();
  const render = () => {
    const rows = v.rowers.map((r) => (which === 'now' ? r : { ...r, ...r.lastWeek }))
      .sort((x, y) => y.minutes / y.required - x.minutes / x.required || x.name.localeCompare(y.name));
    // An athlete sees their own row first, then everyone else ranked high to low (David, 2026-11-17). Coaches keep the plain ranking.
    if (mine) rows.sort((x, y) => (y.id === mine.id) - (x.id === mine.id));
    const metNow = v.rowers.filter((r) => r.status !== 'short').length, metLast = v.rowers.filter((r) => r.lastWeek.status !== 'short').length;
    const elite = rows.filter((r) => r.status === 'elite').length;
    // One scale for every bar, so the Required and Elite marks line up down the board.
    // Capped at 150% of the largest Elite goal: a bar stops growing past that, so one big week can't shrink everyone else's.
    const max = Math.max(1, ...rows.map((r) => (r.required ? (r.elite / r.required) * 1.5 : 0)));
    const avg = rows.length ? rows.reduce((n, r) => n + r.minutes, 0) / rows.length : 0;
    const breakWk = which === 'now' ? v.breakWeek : v.lastBreakWeek;
    app.innerHTML = `${staleNote(v.meta)}<div class="head"><div><div class="eyebrow">Week of ${fmtDate(which === 'now' ? v.weekStart : v.lastWeekStart, { month: 'short', day: 'numeric' })}${breakWk ? ' · break week goals' : ''}</div><h1>OYO</h1></div>
      <div class="seg" role="group"><button data-w="now" aria-pressed="${which === 'now'}">This week</button><button data-w="last" aria-pressed="${which === 'last'}">Last week</button></div></div>
      <div class="tiles">${tile('Goal Met, This Week', `${metNow}/${v.rowers.length}`, v.rowers.length ? `Required ${fmtMin(v.rowers[0].required)}` : '')}${tile('Goal Met, Last Week', `${metLast}/${v.rowers.length}`, v.rowers.length ? `Required ${fmtMin(v.rowers[0].lastWeek.required)}` : '')}${tile('At Elite', elite, rows.length ? `Elite ${fmtMin(rows[0].elite)}` : '')}${tile('Team Average', fmtMin(avg), 'weighted minutes')}</div>
      <div class="card">${rows.map((r) => {
        const left = Math.max(0, r.required - r.minutes);
        // Bars show percent of Required (the ranking measure), so they run largest to smallest down the list.
        const pct = r.required ? r.minutes / r.required : 0, eliteAt = r.required ? r.elite / r.required : 1;
        return `<div class="oyo-row${mine && mine.id === r.id ? ' me' : ''}"><div class="oyo-who"><a class="nm" href="#/athlete/${esc(r.id)}">${esc(r.name)}</a>
          <div class="sub"><span>${fmtMin(r.minutes)}</span> · <span>Required ${fmtMin(r.required)}</span> · <span>Elite ${fmtMin(r.elite)}</span></div>${which === 'now' && r.streak > 1 ? `<div class="sub">${r.streak} wk streak</div>` : ''}</div>
          <div class="meter slim"><div class="fill ${r.status}" style="width:${Math.min(100, (100 * pct) / max)}%"></div>
            <div class="mark" style="left:${100 / max}%"></div><div class="mark" style="left:${(100 * eliteAt) / max}%"></div></div>
          <span class="pill ${r.status === 'short' ? '' : 'a'}">${r.status === 'short' ? fmtMin(left) + ' to go' : 'Met'}</span></div>`;
      }).join('')}</div>${footer(v.meta)}`;
    app.querySelectorAll('[data-w]').forEach((b) => { b.onclick = () => { which = b.dataset.w; render(); }; });
    wireFooter();
  };
  render();
}

async function showMinutes() {
  const v = await api('/api/minutes');
  setNav('minutes');
  let which = 'season', kind = 'weighted';
  const mine = me();
  const render = () => {
    const val = (r) => r[which][kind];
    const rows = v.rowers.slice().sort((x, y) => val(y) - val(x) || x.name.localeCompare(y.name));
    if (mine) rows.sort((x, y) => (y.id === mine.id) - (x.id === mine.id));
    const max = Math.max(1, ...rows.map(val));
    const sum = rows.reduce((n, r) => n + val(r), 0);
    const avg = rows.length ? sum / rows.length : 0;
    const prac = rows.reduce((n, r) => n + r[which].practice, 0), oyo = rows.reduce((n, r) => n + r[which].oyo, 0);
    app.innerHTML = `${staleNote(v.meta)}<div class="head"><div><div class="eyebrow">${which === 'season' ? `Since ${fmtDate(v.seasonStart, { month: 'short', day: 'numeric' })}` : `Week of ${fmtDate(v.weekStart, { month: 'short', day: 'numeric' })}`} · practice + make-ups + OYO</div><h1>Total Minutes</h1></div></div>
      <div class="toggles"><div class="seg" role="group" aria-label="Period"><button data-p="season" aria-pressed="${which === 'season'}">Season</button><button data-p="week" aria-pressed="${which === 'week'}">This week</button></div>
      <div class="seg" role="group" aria-label="Minutes"><button data-k="weighted" aria-pressed="${kind === 'weighted'}">Weighted</button><button data-k="raw" aria-pressed="${kind === 'raw'}">Raw</button></div></div>
      <div class="tiles">${tile('Team average', fmtMin(avg), kind === 'weighted' ? 'weighted minutes' : 'raw minutes')}${tile('Team total', fmtMin(sum))}${kind === 'weighted' ? tile('Practice', fmtMin(prac), 'team, weighted') + tile('OYO', fmtMin(oyo), 'team, weighted') : ''}</div>
      <div class="card">${rows.map((r) => `<div class="oyo-row min-row${mine && mine.id === r.id ? ' me' : ''}"><div class="oyo-who"><a class="nm" href="#/athlete/${esc(r.id)}">${esc(r.name)}</a>
          ${kind === 'weighted' ? `<div class="sub"><span>Practice ${fmtMin(r[which].practice)}</span> · <span>OYO ${fmtMin(r[which].oyo)}</span></div>` : ''}</div>
          <div class="meter slim"><div class="fill" style="width:${(100 * val(r)) / max}%"></div></div>
          <span class="pill a">${fmtMin(val(r))}</span></div>`).join('')}</div>${footer(v.meta)}`;
    app.querySelectorAll('[data-p]').forEach((b) => { b.onclick = () => { which = b.dataset.p; render(); }; });
    app.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { kind = b.dataset.k; render(); }; });
    wireFooter();
  };
  render();
}

function bestsTable(v) {
  if (!v.bests.length) return '<p class="empty">No 2k or 20\u2019 test yet.</p>';
  // Both columns show the result with its split and date underneath (David, 2026-12-01); an imported result shows its school year, not a made-up date.
  // Rank is among active rowers' all-time bests, the same as the PR boards. A Pacing link opens that test's look-back (her own page and coaches).
  const havePacing = new Set((v.pacing || []).map((p) => p.id));
  const paceLink = (r) => (r && havePacing.has(r.id) ? ` <button class="linkish small" type="button" data-pace="${esc(r.id)}">Pacing</button>` : '');
  const cell = (r, pace = true) => (r ? `<td class="r">${fmtResult(r)}<div class="muted small">${split(r)}</div><div class="muted small">${r.dateApprox ? esc(r.schoolYear) : fmtDate(r.date, { month: '2-digit', day: '2-digit', year: '2-digit' })}${pace ? paceLink(r) : ''}</div></td>` : '<td class="r">–</td>');
  return `<div class="table-wrap"><table><tr><th>Test</th><th class="r">This season</th><th class="r">All time</th></tr>
    ${v.bests.map((b) => `<tr><td>${TEST_LABELS[b.test]}${b.rank ? `<div class="muted small">#${b.rank.pos} on team</div>` : ''}</td>
      ${cell(b.season)}${cell(b.allTime, !(b.season && b.season.id === b.allTime.id))}</tr>`).join('')}
  </table></div>`;
}

const daysLeft = (by, today) => {
  const n = Math.round((new Date(by + 'T12:00:00') - new Date(today + 'T12:00:00')) / 86400000);
  return n <= 0 ? 'Last day' : `${n} day${n === 1 ? '' : 's'} left`;
};

// ---- test pacing look-back (David, 2026-11-01) ----

/** One test's pacing: each split against her own average. Bars lean left (faster) or right (slower); the delta carries a sign and a word, so color is never the only cue. */
function pacingBody(p) {
  const max = Math.max(2, ...p.segments.map((x) => Math.abs(x.deltaS)));
  return `<div class="pace-head"><span class="muted small">${TEST_LABELS[p.test]} · ${fmtDate(p.date, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
      <span class="muted small">average ${fmtTime(p.avgS)} /500m</span></div>
    ${p.segments.map((x) => {
      const w = Math.min(100, Math.round((Math.abs(x.deltaS) / max) * 100));
      const word = x.deltaS < 0 ? 'faster' : x.deltaS > 0 ? 'slower' : 'on average';
      return `<div class="pace-row"><span class="muted">${esc(x.label)}</span><b>${fmtTime(x.splitS)}</b>
        <div class="pace-bar" role="img" aria-label="${Math.abs(x.deltaS).toFixed(1)} seconds ${word} than your average">
          <div class="half fast">${x.deltaS < 0 ? `<i style="width:${w}%"></i>` : ''}</div><div class="half slow">${x.deltaS > 0 ? `<i style="width:${w}%"></i>` : ''}</div></div>
        <span class="muted pace-delta">${x.deltaS === 0 ? '0.0s' : (x.deltaS > 0 ? '+' : '−') + Math.abs(x.deltaS).toFixed(1) + 's'}</span></div>`;
    }).join('')}
`;
}

/** Her most recent 2k or 20' by default; pick any other test from the list or a Pacing link in Best results. */
function pacingCard(list) {
  if (!list || !list.length) return `<div class="card" id="pacing"><h2>Test Pacing</h2><p class="muted">No test with splits yet.</p></div>`;
  const opts = list.map((p) => `<option value="${esc(p.id)}">${TEST_LABELS[p.test]} · ${fmtDate(p.date, { month: 'short', day: 'numeric', year: 'numeric' })}</option>`).join('');
  return `<div class="card" id="pacing"><h2>Test Pacing</h2>
    ${list.length > 1 ? `<label class="small">Test <select id="pace-pick">${opts}</select></label>` : ''}
    <div id="pace-body">${pacingBody(list[0])}</div></div>`;
}

function wirePacing(list) {
  const body = document.getElementById('pace-body');
  if (!body || !list || !list.length) return;
  const show = (id) => {
    const p = list.find((x) => x.id === id);
    if (!p) return;
    body.innerHTML = pacingBody(p);
    const pick = document.getElementById('pace-pick');
    if (pick) pick.value = id;
  };
  const pick = document.getElementById('pace-pick');
  if (pick) pick.onchange = () => show(pick.value);
  app.querySelectorAll('button[data-pace]').forEach((b) => {
    b.onclick = () => { show(b.dataset.pace); document.getElementById('pacing').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  });
}

function testsTable(tests) {
  if (!tests.length) return '<p class="empty">No 2k or 20\u2019 test yet.</p>';
  return `<div class="table-wrap"><table><tr><th>Date</th><th>Test</th><th class="r">Result</th><th class="r">Split</th><th class="r">Rate</th><th></th></tr>
    ${tests.map((r) => `<tr><td>${fmtDate(r.date)}</td><td>${TEST_LABELS[r.test]}</td><td class="r">${fmtResult(r)}</td>
      <td class="r">${split(r)}</td><td class="r">${r.avgRate ?? ''}</td>
      <td>${r.valid ? '' : '<span class="pill bad">rate over 20</span>'}</td></tr>`).join('')}
  </table></div>`;
}

function sessionsTable(rows) {
  if (!rows.length) return '<p class="empty">Nothing logged yet.</p>';
  // Four columns fit a phone. Tap a row for the rest; the detail row sits under it.
  return `<div class="table-wrap"><table><tr><th>Date</th><th>Type</th><th>Activity</th><th class="r">Minutes</th></tr>
    ${rows.map((r) => {
      const extra = [
        r.mainSet && `Main set: ${esc(r.mainSet)}`, r.zone && `Zone: ${esc(r.zone)}`,
        r.status !== 'Out' && `Weighted: ${fmtMin(r.weighted)}`, r.meters && `Meters: ${fmtNum(r.meters)}`,
        r.drag && `Drag ${r.drag}`
      ].filter(Boolean).join(' · ');
      return `<tr class="session-row"><td>${fmtDate(r.date)}</td>
      <td><a href="#/workout/${encodeURIComponent(r.id)}">${esc(r.type)}</a>${r.status && r.status !== 'Full' ? ` <span class="pill">${esc(r.status)}</span>` : ''}${r.makeupFor ? ` <span class="muted small">for ${fmtDate(r.makeupFor)}</span>` : ''}</td>
      <td>${esc(r.activity)}</td><td class="r">${r.status === 'Out' ? '' : fmtMin(r.minutes)}</td></tr>
      <tr class="detail-row" hidden><td colspan="4" class="small detail">${extra || 'Nothing else logged.'}</td></tr>`;
    }).join('')}
  </table></div>`;
}

// ---- coach settings (coaches only) ------------------------------------------
// Replaces editing the Settings tab in the Sheet (David, 2026-11-01). The Sheet sends the
// field list; only fields that changed are sent back, and the Sheet checks every value.

/**
 * Coaches (David, 2026-11-13): with an admin set, only the admin sees the Coaches card (add, reset, remove); other coaches
 * see nothing. With no admin set the older coach-password card shows instead.
 */
async function loadCoachCard() {
  try {
    const res = await fetch('/api/coaches', { credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (res.status === 200) return { admin: await res.json() };
    if (res.status === 403) return { hidden: true };
  } catch { /* fall through to the older card */ }
  return api('/api/coach-passwords').catch(() => null);
}

function coachAdminCard(data) {
  const list = data.coaches;
  const status = { set: 'has a password', temporary: 'temporary password issued' };
  const rows = !list.length ? '<p class="muted small">No other coaches yet.</p>'
    : `<ul class="pw-list">${list.map((c) => `<li><span>${esc(c.name)}<span class="muted small"> · ${esc(status[c.status] || c.status)}</span></span>
      <span><button class="btn ghost sm" type="button" data-creset="${esc(c.key)}" data-name="${esc(c.name)}">Reset password</button>
      <button class="btn ghost sm" type="button" data-cremove="${esc(c.key)}" data-name="${esc(c.name)}">Remove</button></span></li>`).join('')}</ul>`;
  return `<section class="card" id="coach-admin"><h2>Coaches</h2>
    ${rows}
    <div class="coach-add"><input id="coach-add-name" class="in" type="text" autocomplete="off" placeholder="Add a coach: first and last name" aria-label="New coach name">
    <button class="btn" type="button" id="coach-add">Add</button></div>
    <p id="coach-admin-msg" class="small" role="status"></p></section>`;
}

function wireCoachAdmin() {
  const card = () => document.getElementById('coach-admin');
  const say = (cls, html) => { const m = document.getElementById('coach-admin-msg'); if (m) { m.className = cls; m.innerHTML = html; } };
  const post = async (body) => {
    const res = await fetch('/api/coaches', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (res.status === 401) { setSession(null); showLogin('You were signed out. Please sign in again.'); return null; }
    const out = await res.json().catch(() => ({}));
    return { ok: res.ok, out };
  };
  // Redraws the card from the server's list, keeping the message the admin needs to read (a temporary password is shown once).
  const refresh = async (cls, html) => {
    try {
      const res = await fetch('/api/coaches', { credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (res.ok) card().outerHTML = coachAdminCard(await res.json());
    } catch { /* keep the old list */ }
    wireCoachAdmin(); say(cls, html);
  };
  const temp = (out, lead) => `${esc(out.name)}${lead} <strong class="mono">${esc(out.password)}</strong>. Give it to them now: it is shown only once. They type it with their name, then choose their own password.`;
  const act = async (btn, body, confirmText, done) => {
    if (confirmText && !confirm(confirmText)) return;
    btn.disabled = true; say('small', '');
    try {
      const r = await post(body);
      if (!r) return;
      if (!r.ok) { say('error small', esc(r.out.error || 'That did not work.')); btn.disabled = false; return; }
      await refresh('good-text small', done(r.out));
    } catch { say('error small', 'Could not reach the site. Nothing was changed.'); btn.disabled = false; }
  };
  document.getElementById('coach-add').onclick = (ev) => {
    const name = document.getElementById('coach-add-name').value.trim();
    if (!name) return say('error small', 'Type the coach\'s first and last name.');
    act(ev.currentTarget, { add: name }, '', (out) => temp(out, ' is added. Their temporary password is'));
  };
  card().querySelectorAll('[data-creset]').forEach((b) => {
    b.onclick = () => act(b, { reset: b.dataset.creset }, `Reset ${b.dataset.name}'s password? Their current password will stop working.`, (out) => temp(out, '\'s new temporary password is'));
  });
  card().querySelectorAll('[data-cremove]').forEach((b) => {
    b.onclick = () => act(b, { remove: b.dataset.cremove }, `Remove ${b.dataset.name} as a coach? They are signed out on their next click.`, (out) => `${esc(out.name)} is removed and signed out.`);
  });
}

/**
 * Settings boxes in two stacks of near-equal height (David, 2026-11-14), as in the Coach Settings mockup:
 * each box goes to the shorter stack, GMS and OYO first. One column on a phone.
 */
function settingsColumns(sections, extraCards) {
  const rank = (z) => { const i = ['gms', 'oyo', 'star5', 'star4', 'star3', 'star2', 'star1'].indexOf(z.id); return i < 0 ? 9 : i; };
  const items = [...sections].sort((x, y) => rank(x) - rank(y)).map((s) => ({
    weight: 2 + s.fields.reduce((n, f) => n + 1.4 + (f.help ? 0.6 : 0), 0) + (s.note ? 1 : 0),
    html: `<section class="card"><h2>${esc(s.id === 'schedule' ? 'Practice Schedule' : s.title)}</h2>
        ${s.note ? `<p class="muted small">${esc(s.note)}</p>` : ''}
        ${s.fields.map((f) => `<div class="setting${f.wide ? ' wide' : ''}"><label for="s-${esc(f.key)}">${esc(f.label)}</label>
          <input id="s-${esc(f.key)}" data-key="${esc(f.key)}" data-was="${esc(f.value)}" type="text" value="${esc(f.value)}" autocomplete="off" ${f.optional ? 'placeholder="(blank)"' : ''}>
          ${f.help ? `<span class="muted small">${esc(f.help)}</span>` : ''}<span class="error small" id="e-${esc(f.key)}" hidden></span></div>`).join('')}</section>`
  }));
  extraCards.filter(Boolean).forEach((html) => items.push({ weight: 3 + (html.match(/<li/g) || []).length * 1.2 + (html.match(/<select/g) ? 2 : 0), html }));
  const cols = [{ w: 0, h: [] }, { w: 0, h: [] }];
  items.forEach((it) => { const c = cols[0].w <= cols[1].w ? cols[0] : cols[1]; c.w += it.weight; c.h.push(it.html); });
  return cols.map((c) => `<div class="settings-col">${c.h.join('')}</div>`).join('');
}

async function showSettings() {
  const live = liveGet('/api/settings');
  const [v, pw, apw] = await Promise.all([live.cached || live.fresh, loadCoachCard(), api('/api/athlete-passwords').catch(() => null)]);
  setNav('settings');
  const draw = (sections, saved) => {
    app.innerHTML = `<div class="head"><div><div class="eyebrow">Coaches only</div><h1>Settings</h1></div>
      <button class="btn" id="save" type="button" disabled>Save changes</button></div>
      <p id="settings-msg" class="${saved ? 'notice' : 'error'}" role="status" ${saved ? '' : 'hidden'}>${saved ? esc(saved) : ''}</p>
      <div class="settings-grid">${settingsColumns(sections, [coachPasswordsCard(pw), athletePasswordsCard(apw)])}
      </div><p class="muted small">Changes recalculate all history. Live in ~5 min.</p>${footer(v.meta)}`;
    wireFooter();
    wireCoachPasswords();
    wireAthletePasswords();
    const save = document.getElementById('save');
    const inputs = [...app.querySelectorAll('input[data-key]')];
    const changed = () => inputs.filter((i) => i.value.trim() !== i.dataset.was);
    inputs.forEach((i) => i.addEventListener('input', () => { save.disabled = !changed().length; }));
    save.onclick = async () => {
      const changes = Object.fromEntries(changed().map((i) => [i.dataset.key, i.value]));
      const msg = document.getElementById('settings-msg');
      app.querySelectorAll('[id^="e-"]').forEach((e) => { e.hidden = true; });
      msg.hidden = true;
      save.disabled = true; save.classList.add('busy');
      try {
        const res = await fetch('/api/settings', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changes }) });
        if (res.status === 401) { setSession(null); showLogin(); return; }
        const body = await res.json().catch(() => ({}));
        if (res.ok) { LIVE.set('/api/settings', { ...v, sections: body.sections }); return draw(body.sections, body.changed ? `Saved ${body.changed} change${body.changed === 1 ? '' : 's'}.` : 'Nothing was different.'); }
        Object.entries(body.errors || {}).forEach(([k, m]) => {
          const e = document.getElementById('e-' + k);
          if (e) { e.textContent = m; e.hidden = false; }
        });
        msg.className = 'error'; msg.textContent = body.error || 'Something went wrong.'; msg.hidden = false;
      } catch {
        msg.className = 'error'; msg.textContent = 'Could not reach the site. Nothing was saved.'; msg.hidden = false;
      }
      save.classList.remove('busy'); save.disabled = false;
    };
  };
  draw(v.sections, '');
  // Drawn from the last answer: pick up the Sheet's current values unless a field has been touched.
  if (live.cached) live.fresh.then((nv) => { if (location.hash === '#/settings' && app.querySelector('input[data-key]') && ![...app.querySelectorAll('input[data-key]')].some((i) => i.value.trim() !== i.dataset.was)) draw(nv.sections, ''); }).catch(() => {});
}

/**
 * Coach passwords (David, 2026-11-03): any coach can reset any coach's personal password from Settings.
 * A reset clears it, so that coach signs in with their birthday again and can set a new one from the menu.
 */
function coachPasswordsCard(pw) {
  if (pw && pw.hidden) return '';   // an admin is set and this coach is not it: only the admin manages coaches
  if (pw && pw.admin) return coachAdminCard(pw.admin);
  const list = pw && pw.coaches;
  const rows = !list ? '<p class="error small">The list could not be loaded. Reload the page to try again.</p>'
    : !list.length ? '<p class="muted small">No coach has set a personal password yet.</p>'
      : `<ul class="pw-list">${list.map((c) => `<li><span>${esc(c.name)}${c.you ? ' (you)' : ''}${c.updatedAt ? `<span class="muted small"> · set ${esc(fmtDate(c.updatedAt.slice(0, 10)))}</span>` : ''}</span>
        <button class="btn ghost" type="button" data-reset="${esc(c.key)}" data-name="${esc(c.name)}">Reset</button></li>`).join('')}</ul>`;
  return `<section class="card" id="coach-pw"><h2>Coach Passwords</h2>
    
    ${rows}<p id="coach-pw-msg" class="small" role="status"></p></section>`;
}

function wireCoachPasswords() {
  if (document.getElementById('coach-admin')) return wireCoachAdmin();
  app.querySelectorAll('[data-reset]').forEach((b) => {
    b.onclick = async () => {
      const msg = document.getElementById('coach-pw-msg');
      if (!confirm(`Reset ${b.dataset.name}'s password? Their birthday will sign them in again until they set a new one.`)) return;
      b.disabled = true; msg.className = 'small'; msg.textContent = '';
      try {
        const res = await fetch('/api/coach-passwords', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reset: b.dataset.reset }) });
        if (res.status === 401) { setSession(null); showLogin('You were signed out. Please sign in again.'); return; }
        const body = await res.json().catch(() => ({}));
        if (!res.ok) { msg.className = 'error small'; msg.textContent = body.error || 'That did not work.'; b.disabled = false; return; }
        b.closest('li').remove();
        msg.className = 'good-text small'; msg.textContent = `${b.dataset.name}'s password is reset. Their birthday signs them in now.`;
      } catch {
        msg.className = 'error small'; msg.textContent = 'Could not reach the site. Nothing was changed.'; b.disabled = false;
      }
    };
  });
}

/**
 * Athlete passwords (David, 2026-11-12): a coach resets an athlete's password here. The site makes a random temporary
 * one and shows it once; the athlete types it with her name and must then choose her own (6+ characters).
 */
function athletePasswordsCard(apw) {
  const list = apw && apw.athletes;
  const label = { birthday: 'birthday (no password yet)', set: 'has their own password', temporary: 'temporary password issued' };
  const body = !list ? '<p class="error small">The list could not be loaded. Reload the page to try again.</p>'
    : `<label class="small" for="apw-pick">Athlete</label>
      <select id="apw-pick" class="in">${list.map((a) => `<option value="${esc(a.id)}">${esc(a.name)} · ${esc(label[a.status] || a.status)}</option>`).join('')}</select>
      <button class="btn" type="button" id="apw-reset">Reset password</button>`;
  return `<section class="card" id="athlete-pw"><h2>Athlete Passwords</h2>
    <p class="muted small">Reset gives a temporary password.</p>
    ${body}<p id="athlete-pw-msg" class="small" role="status"></p></section>`;
}

function wireAthletePasswords() {
  const b = document.getElementById('apw-reset');
  if (!b) return;
  b.onclick = async () => {
    const sel = document.getElementById('apw-pick'), msg = document.getElementById('athlete-pw-msg');
    const name = sel.options[sel.selectedIndex].textContent.split(' · ')[0];
    if (!confirm(`Reset ${name}'s password? Their current password (or birthday) will stop working.`)) return;
    b.disabled = true; msg.className = 'small'; msg.textContent = '';
    try {
      const res = await fetch('/api/athlete-passwords', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reset: sel.value }) });
      if (res.status === 401) { setSession(null); showLogin('You were signed out. Please sign in again.'); return; }
      const out = await res.json().catch(() => ({}));
      if (!res.ok) { msg.className = 'error small'; msg.textContent = out.error || 'That did not work.'; b.disabled = false; return; }
      msg.className = 'good-text small';
      msg.innerHTML = `${esc(out.name)}'s temporary password is <strong class="mono">${esc(out.password)}</strong>. Give it to them now: it is shown only once. They type it with their name, then choose their own password.`;
      sel.options[sel.selectedIndex].textContent = `${out.name} · temporary password issued`;
      b.disabled = false;
    } catch {
      msg.className = 'error small'; msg.textContent = 'Could not reach the site. Nothing was changed.'; b.disabled = false;
    }
  };
}

// ---- router --------------------------------------------------------------

const SKELETON = `<div class="skel" aria-hidden="true"><div class="skel-bar w40"></div><div class="skel-row"><div class="skel-tile"></div><div class="skel-tile"></div><div class="skel-tile"></div></div><div class="skel-card"></div></div><span class="sr-only">Loading…</span>`;

let routed = false, pendingNote = '', redirected = false;

// ---- Back (David, 2026-11-16) --------------------------------------------
// backstack.mjs keeps the pages opened in this tab. Pages that have on-page choices worth
// keeping (Week day and tab, Athletes filter, Balance squad and sort) set pageUi to report
// them, and read restoreUi when Back returns to them.
let pageUi = null, restoreUi = null, pageParent = null, navReset = false, navReplace = false;
let backState = (() => { try { return JSON.parse(sessionStorage.getItem(BACK_KEY)); } catch { return null; } })();
const saveBack = () => { try { sessionStorage.setItem(BACK_KEY, JSON.stringify(backState)); } catch { /* private window: Back still works for this page load */ } };
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

function stepBack() {
  // Snapshot the page being left, unless this is the first draw after a reload (the page isn't on screen yet).
  if (routed && SESSION && !app.querySelector('.login')) {
    let ui = null;
    try { ui = pageUi ? pageUi() : null; } catch { ui = null; }
    const h1 = app.querySelector('h1');
    backState = snapshot(backState, { y: window.scrollY, ui, title: h1 ? h1.textContent.trim().slice(0, 40) : '', open: [...app.querySelectorAll('details')].map((d) => d.open) });
  }
  const idx = history.state && Number.isInteger(history.state.wrc) ? history.state.wrc : undefined;
  const step = navStep(backState, location.hash || '#/', { idx, replace: navReplace, reset: navReset });
  navReplace = navReset = false;
  backState = step.state;
  saveBack();
  if (idx !== backState.pos) history.replaceState({ ...(history.state || {}), wrc: backState.pos }, '');
  restoreUi = step.kind === 'restore' || step.kind === 'same' ? step.entry : null;
  pageUi = null; pageParent = null;
}

function finishBack() {
  const r = restoreUi;
  restoreUi = null;
  if (r && Array.isArray(r.open)) {
    const ds = [...app.querySelectorAll('details')];
    if (ds.length === r.open.length) ds.forEach((d, i) => { d.open = !!r.open[i]; });
  }
  if (r && r.y) {
    // After the final draw, and clamped so a shorter page doesn't jump past its end.
    requestAnimationFrame(() => window.scrollTo(0, clampScroll(r.y, document.documentElement.scrollHeight - window.innerHeight)));
  } else if (routed) window.scrollTo(0, 0);
  drawBack();
}

function drawBack() {
  const t = SESSION && !app.querySelector('.login') ? backTarget(backState, location.hash, pageParent) : null;
  const label = t ? (t.label ? 'Back to ' + t.label : 'Back') : '';
  const btn = document.getElementById('back'), bar = document.getElementById('backbar');
  btn.hidden = bar.hidden = !t;
  if (t) { btn.setAttribute('aria-label', label); btn.title = label; bar.querySelector('button').textContent = '‹ ' + label; }
}

function goBack() {
  const t = backTarget(backState, location.hash, pageParent);
  if (!t) return;
  if (t.history) history.back();
  else { navReset = true; location.hash = t.hash; }
}
document.getElementById('back').onclick = goBack;
document.querySelector('#backbar button').onclick = goBack;

document.addEventListener('click', (ev) => {
  if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
  const a = ev.target.closest && ev.target.closest('a[href^="#"]');
  if (!a) return;
  const href = a.getAttribute('href');
  // A page's own "Back to ..." link acts like Back when it points at the page we came from.
  if (a.hasAttribute('data-back')) {
    const t = backTarget(backState, location.hash, pageParent);
    const m = me();
    const same = (x) => (m && x === '#/me' ? '#/athlete/' + encodeURIComponent(m.id) : x);
    if (t && t.history && same(t.hash) === same(href)) { ev.preventDefault(); history.back(); }
    return;
  }
  // The menu, the tab bar and the logo start a fresh trail.
  if (a.closest('#side, #tabbar') || a.classList.contains('brand')) { if (href !== location.hash) navReset = true; }
});

async function route() {
  tip.hidden = true;
  stepBack();
  const h = location.hash.replace(/^#\/?/, '');
  const [page, arg] = h.split('/');
  // Placeholder cards if a page takes more than a moment to load; the page replaces them.
  const slow = setTimeout(() => { if (SESSION) app.innerHTML = SKELETON; }, 250);
  try {
    if (!SESSION) {
      const saved = savedSession();
      if (saved) {
        // Open the page now; check the session in the background and redraw if it changed.
        SESSION = saved;
        api('/api/session').then((s) => {
          const was = JSON.stringify(saved);
          setSession(s);
          if (JSON.stringify(SESSION) !== was) route();
        }).catch(() => {});
      } else {
        setSession(await api('/api/session'));
      }
    }
    warmLive();
    if (page === 'team') return await showTeam();
    if (page === 'athletes') return await showAthletes();
    if (page === 'week') {
      const rest = h.split('/').slice(1).filter(Boolean);
      const who = rest.find((x) => x !== 'prev');
      return await showWeek(who ? decodeURIComponent(who) : null, rest.includes('prev'));
    }
    if (page === 'boards') return await showBoards();
    if (page === 'stars' && isCoach()) return await showStars();
    if (page === 'insights' && isCoach()) return await showInsights();
    if (page === 'completion' || page === 'attendance') return await showCompletion();
    if (page === 'lineups' && isCoach()) return await showLineups();
    if (page === 'weights' && isCoach()) return await showWeights();
    if (page === 'plan' && isCoach()) return await showPlan();
    if (page === 'log' && isCoach()) return await showLogFor();
    if (page === 'logrun' && SESSION && SESSION.kind === 'athlete') return await showLogMine();
    if (page === 'balance' && isCoach()) return await showBalance();
    if (page === 'settings' && isCoach()) return await showSettings();
    if (page === 'oyo') return await showOyo();
    if (page === 'minutes') return await showMinutes();
    if (page === 'athlete' && arg) return await showAthlete(decodeURIComponent(arg));
    if (page === 'workout' && arg) return await showWorkout(decodeURIComponent(arg));
    const m = me();
    if (page === 'me' && m) return await showAthlete(m.id);
    if (['stars', 'insights', 'lineups', 'weights', 'plan', 'log', 'balance', 'settings'].includes(page) && !isCoach()) pendingNote = 'That page is for coaches.';
    redirected = true;
    navReplace = true;   // the redirect replaces this entry in Back, too
    location.replace(m ? '#/me' : '#/team');
  } catch (err) {
    showError(err);
  } finally {
    clearTimeout(slow);
    // A new page opens at the top (Back returns to where you were), and keyboard and screen-reader users start at its heading.
    finishBack();
    routed = true;
    if (redirected) { redirected = false; return; }
    if (pendingNote && SESSION && app.firstElementChild && !app.querySelector('.login')) { app.insertAdjacentHTML('afterbegin', `<p class="notice" role="status">${esc(pendingNote)}</p>`); }
    pendingNote = '';
    const h1 = app.querySelector('h1');
    if (h1 && SESSION) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); document.getElementById('live').textContent = h1.textContent; }
  }
}

document.getElementById('skip').onclick = (ev) => { ev.preventDefault(); app.focus(); };
window.addEventListener('hashchange', route);
route();

// Offline home-screen shell (David, 2026-11-03): the service worker keeps only the app files; data always needs the network.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}
