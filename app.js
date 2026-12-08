'use strict';

// ---------- storage ----------
const KEY = 'lift-data-v1';
const REST_SECONDS = 90;

const fresh = () => ({ workouts: [], active: null, unit: 'kg' });

function load() {
  try { return Object.assign(fresh(), JSON.parse(localStorage.getItem(KEY))); }
  catch { return fresh(); }
}
let db = load();
const save = () => localStorage.setItem(KEY, JSON.stringify(db));

// Ask the browser not to evict our data.
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

// ---------- helpers ----------
const $app = document.getElementById('app');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = ts => new Date(ts).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fmtShort = ts => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const fmtDur = ms => { const m = Math.round(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
const fmtNum = n => (Math.round(n * 10) / 10).toLocaleString();
const active = () => db.workouts.find(w => w.id === db.active);
const byId = id => db.workouts.find(w => w.id === id);
const setStr = s => (+s.w ? `${s.w}×${s.r || 0}` : `${s.r || 0} reps`);

// Exercise names are matched case- and whitespace-insensitively:
// "bench press", "Bench  Press " and "BENCH PRESS" are the same exercise.
const tidy = n => String(n).trim().replace(/\s+/g, ' ');
const key = n => tidy(n).toLowerCase();

// One display name per exercise: the spelling used the first time it was logged.
function exerciseNames() {
  const seen = new Map();
  const ws = [...db.workouts].sort((a, b) => a.start - b.start);
  for (const w of ws) for (const e of w.exercises) {
    const k = key(e.name);
    if (!seen.has(k)) seen.set(k, tidy(e.name));
  }
  return seen; // key -> display name
}
const displayName = n => exerciseNames().get(key(n)) || tidy(n);

// Most recent finished session of this exercise (excluding current workout).
function lastTime(name, excludeId) {
  const k = key(name);
  const ws = db.workouts.filter(w => w.id !== excludeId && w.end).sort((a, b) => b.start - a.start);
  for (const w of ws) {
    const e = w.exercises.find(x => key(x.name) === k);
    if (e && e.sets.length) return e;
  }
  return null;
}

function volume(w) {
  let v = 0;
  for (const e of w.exercises) for (const s of e.sets) v += (+s.w || 0) * (+s.r || 0);
  return Math.round(v);
}

// ---------- progress ----------
const epley = (w, r) => (r <= 1 ? w : w * (1 + r / 30));

// One entry per finished workout that contains this exercise, oldest first.
function history(name) {
  const k = key(name);
  return db.workouts
    .filter(w => w.end)
    .sort((a, b) => a.start - b.start)
    .flatMap(w => {
      const sets = w.exercises
        .filter(e => key(e.name) === k)
        .flatMap(e => e.sets)
        .map(s => ({ w: +s.w || 0, r: +s.r || 0 }))
        .filter(s => s.r > 0);
      if (!sets.length) return [];
      return [{
        id: w.id,
        date: w.start,
        sets,
        e1rm: Math.max(...sets.map(s => epley(s.w, s.r))),
        top: Math.max(...sets.map(s => s.w)),
        volume: sets.reduce((v, s) => v + s.w * s.r, 0),
        reps: sets.reduce((v, s) => v + s.r, 0),
      }];
    });
}

const METRICS = {
  e1rm:   { label: 'Est. 1RM', unit: () => db.unit, hint: 'Estimated one-rep max from your best set (weight × (1 + reps/30)).' },
  top:    { label: 'Top weight', unit: () => db.unit, hint: 'Heaviest weight lifted in the session.' },
  volume: { label: 'Volume', unit: () => db.unit, hint: 'Weight × reps, summed over all sets.' },
  reps:   { label: 'Total reps', unit: () => 'reps', hint: 'All reps in the session added up.' },
};

// Compare the average of the last 3 sessions with the 3 before (or latest vs first).
function verdict(vals) {
  if (vals.length < 2) return null;
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  let now, before;
  if (vals.length >= 4) {
    const n = Math.min(3, Math.floor(vals.length / 2));
    now = avg(vals.slice(-n)); before = avg(vals.slice(-2 * n, -n));
  } else { now = vals[vals.length - 1]; before = vals[0]; }
  const pct = before ? (now - before) / before * 100 : (now > 0 ? 100 : 0);
  if (pct > 2) return { word: 'Improving', arrow: '↗', cls: 'up', pct };
  if (pct < -2) return { word: 'Dipping', arrow: '↘', cls: 'down', pct };
  return { word: 'Holding steady', arrow: '→', cls: 'flat', pct };
}

// ---------- views ----------
let view = { name: 'home' };
function go(name, params = {}) { view = { name, ...params }; render(); window.scrollTo(0, 0); }

let chartPts = [];
function render() {
  if (view.name === 'workout' && !active()) view = { name: 'home' };
  chartPts = [];
  $app.innerHTML = ({ home, workout, detail, settings, progress })[view.name]();
  if (chartPts.length) drawChart();
}

function home() {
  const a = active();
  const past = db.workouts.filter(w => w.end).sort((x, y) => y.start - x.start);
  return `
    <header>
      <div><h1>Lift</h1><div class="sub">${past.length} workout${past.length === 1 ? '' : 's'} logged</div></div>
      <button class="icon-btn" data-action="settings" aria-label="Settings">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3"/>
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
        </svg>
      </button>
    </header>
    ${past.length ? `
      <div class="search">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="search" type="search" value="${esc(searchQ)}" placeholder="Search workouts or exercises" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="Search workouts">
      </div>` : ''}
    <button class="primary" data-action="${a ? 'resume' : 'start'}">${a ? 'Resume workout' : 'Start workout'}</button>
    <div id="results">${homeResults(past)}</div>
  `;
}

// ---------- search ----------
let searchQ = '';
const terms = q => key(q).split(' ').filter(Boolean);

// Everything a workout can be found by: exercise names and its date in several spellings.
function haystack(w) {
  const d = new Date(w.start);
  return key([
    ...w.exercises.map(e => e.name),
    fmtDate(w.start),
    d.toLocaleDateString(undefined, { month: 'long' }),
    d.toLocaleDateString(undefined, { weekday: 'long' }),
    d.toISOString().slice(0, 10),
  ].join(' '));
}

function homeResults(past) {
  const q = terms(searchQ);
  const shown = q.length ? past.filter(w => { const h = haystack(w); return q.every(t => h.includes(t)); }) : past;

  // Progress chips: exercises (most recently trained first), filtered by the search too
  const names = exerciseNames();
  const ex = new Map();
  for (const w of past) for (const e of w.exercises) {
    const k = key(e.name);
    ex.set(k, (ex.get(k) || 0) + 1);
  }
  const chips = [...ex].filter(([k]) => !q.length || q.some(t => k.includes(t)));

  const matchedExercises = w => (q.length ? w.exercises.filter(e => q.some(t => key(e.name).includes(t))) : []);

  return `
    ${chips.length ? `
      <h2>Progress</h2>
      <div class="chips">
        ${chips.map(([k, n]) => `<button class="chip" data-action="progress" data-name="${esc(names.get(k))}">${esc(names.get(k))} <span>${n}</span></button>`).join('')}
      </div>` : ''}
    <h2>History${q.length ? ` <span class="count">· ${shown.length} of ${past.length}</span>` : ''}</h2>
    ${!past.length ? '<div class="empty">No workouts yet.</div>'
      : !shown.length ? `<div class="empty">No workouts match “${esc(searchQ.trim())}”.</div>`
      : shown.map(w => {
        const hits = matchedExercises(w);
        return `
        <button class="list-item" data-action="open" data-id="${w.id}">
          <div class="t">${fmtDate(w.start)}</div>
          ${hits.length
            ? hits.map(e => `<div class="s hit"><b>${esc(displayName(e.name))}</b> ${e.sets.map(setStr).join(' · ')}</div>`).join('')
            : `<div class="s">${w.exercises.map(e => esc(displayName(e.name))).join(', ') || 'No exercises'}</div>`}
          <div class="s">${fmtDur(w.end - w.start)} · ${volume(w).toLocaleString()} ${db.unit}</div>
        </button>`;
      }).join('')}
  `;
}

function workout() {
  const w = active();
  return `
    <header>
      <div><h1>Workout</h1><div class="sub">Started ${new Date(w.start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div></div>
      <button class="link" data-action="finish">Finish</button>
    </header>
    ${w.exercises.map((e, ei) => {
      const last = lastTime(e.name, w.id);
      return `
      <div class="card">
        <div class="ex-head">
          <button class="ex-name" data-action="progress" data-name="${esc(e.name)}" data-back="workout">${esc(displayName(e.name))} <span aria-hidden="true">›</span></button>
          <button class="ghost danger" data-action="del-ex" data-ei="${ei}">Remove</button>
        </div>
        <div class="last">${last ? 'Last: ' + last.sets.map(setStr).join(', ') : 'First time'}</div>
        <div class="set labels"><span>Set</span><span>${db.unit}</span><span>Reps</span><span></span><span></span></div>
        ${e.sets.map((s, si) => `
          <div class="set ${s.done ? 'done' : ''}">
            <span class="n">${si + 1}</span>
            <input inputmode="decimal" value="${esc(s.w)}" data-field="w" data-ei="${ei}" data-si="${si}" placeholder="0">
            <input inputmode="numeric" pattern="[0-9]*" value="${esc(s.r)}" data-field="r" data-ei="${ei}" data-si="${si}" placeholder="0">
            <button class="check" data-action="toggle" data-ei="${ei}" data-si="${si}" aria-label="Done">✓</button>
            <button class="ghost" data-action="del-set" data-ei="${ei}" data-si="${si}" aria-label="Delete set">×</button>
          </div>`).join('')}
        <div class="row-actions"><button class="link" data-action="add-set" data-ei="${ei}">+ Add set</button></div>
      </div>`;
    }).join('')}
    <form class="add-ex" data-form="add-ex">
      <input name="name" list="ex-names" placeholder="Add exercise…" autocomplete="off" autocapitalize="words">
      <button type="submit">Add</button>
    </form>
    <datalist id="ex-names">${[...exerciseNames().values()].sort((a, b) => a.localeCompare(b)).map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <h2></h2>
    <button class="ghost danger" data-action="discard">Discard workout</button>
  `;
}

function detail() {
  const w = byId(view.id);
  if (!w) return home();
  return `
    <header>
      <button class="link" data-action="home">‹ Back</button>
      <button class="link" data-action="edit" data-id="${w.id}">Edit</button>
    </header>
    <h1 style="margin:0 0 4px">${fmtDate(w.start)}</h1>
    <div class="sub" style="color:var(--muted);margin-bottom:20px">${fmtDur(w.end - w.start)} · ${volume(w).toLocaleString()} ${db.unit} volume</div>
    ${w.exercises.map(e => `
      <button class="card detail-ex" data-action="progress" data-name="${esc(e.name)}" data-back="detail" data-id="${w.id}">
        <strong>${esc(displayName(e.name))}</strong>
        <div class="sets">${e.sets.map(setStr).join(' · ') || '—'}</div>
      </button>`).join('')}
    <h2></h2>
    <button class="ghost danger" data-action="delete" data-id="${w.id}">Delete workout</button>
  `;
}

function progress() {
  const name = displayName(view.exercise);
  const h = history(name);
  const hasWeight = h.some(s => s.top > 0);
  const options = hasWeight ? ['e1rm', 'top', 'volume'] : ['reps'];
  const metric = options.includes(view.metric) ? view.metric : options[0];
  const M = METRICS[metric];
  const vals = h.map(s => s[metric]);
  const v = verdict(vals);
  const latest = vals[vals.length - 1];
  const diff = (a, b) => `${a - b >= 0 ? '+' : '−'}${fmtNum(Math.abs(a - b))} ${M.unit()}`;

  chartPts = h.length >= 2 ? h.map(s => ({ date: s.date, v: s[metric], sets: s.sets, unit: M.unit() })) : [];

  return `
    <header>
      <button class="link" data-action="back">‹ Back</button><span></span>
    </header>
    <h1 style="margin:0 0 14px">${esc(name)}</h1>
    ${options.length > 1 ? `
      <div class="seg wide">
        ${options.map(m => `<button class="${m === metric ? 'on' : ''}" data-action="metric" data-m="${m}">${METRICS[m].label}</button>`).join('')}
      </div>` : ''}
    ${!h.length ? '<div class="empty">No finished sessions yet.</div>' : `
      <div class="card">
        <div class="stat">
          <div>
            <div class="stat-label">${M.label} · latest</div>
            <div class="stat-value">${fmtNum(latest)} <small>${M.unit()}</small></div>
          </div>
          ${v ? `<div class="verdict ${v.cls}"><span aria-hidden="true">${v.arrow}</span> ${v.word}</div>` : ''}
        </div>
        ${h.length >= 2 ? `
          <div class="stat-sub">
            ${diff(latest, vals[vals.length - 2])} vs last session · ${diff(latest, vals[0])} since ${fmtShort(h[0].date)}
          </div>
          <div id="chart" class="chart" role="img" aria-label="${esc(M.label)} over ${h.length} sessions"></div>
        ` : '<div class="stat-sub">Log this exercise again to see a trend.</div>'}
        <div class="hint">${M.hint}</div>
      </div>
      <h2>Sessions</h2>
      ${[...h].reverse().map(s => `
        <div class="sess">
          <div><div class="t">${fmtDate(s.date)}</div><div class="s">${s.sets.map(setStr).join(' · ')}</div></div>
          <div class="v">${fmtNum(s[metric])}</div>
        </div>`).join('')}
    `}
  `;
}

function settings() {
  return `
    <header><button class="link" data-action="home">‹ Back</button><span></span></header>
    <h1 style="margin:0">Settings</h1>
    <div class="settings">
      <h2>Units</h2>
      <div class="card"><span>Weight unit</span>
        <div class="seg">
          <button class="${db.unit === 'kg' ? 'on' : ''}" data-action="unit" data-u="kg">kg</button>
          <button class="${db.unit === 'lb' ? 'on' : ''}" data-action="unit" data-u="lb">lb</button>
        </div>
      </div>
      <h2>Data (stored only on this device)</h2>
      <div class="card"><span>Back up to a file</span><button data-action="export">Export</button></div>
      <div class="card"><span>Restore from a file</span><button data-action="import">Import</button></div>
    </div>
  `;
}

// ---------- chart ----------
function niceTicks(lo, hi, count = 4) {
  if (lo === hi) { const pad = Math.abs(lo) * 0.1 || 1; lo -= pad; hi += pad; }
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => s >= raw);
  const start = Math.floor(lo / step) * step, end = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let t = start; t <= end + step / 2; t += step) ticks.push(+t.toFixed(6));
  return ticks;
}

function drawChart() {
  const box = document.getElementById('chart');
  if (!box || !chartPts.length) return;
  const pts = chartPts;
  const W = box.clientWidth, H = 190;
  const m = { l: 38, r: 14, t: 22, b: 26 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;

  const vs = pts.map(p => p.v);
  const ticks = niceTicks(Math.min(...vs), Math.max(...vs));
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const d0 = pts[0].date, d1 = pts[pts.length - 1].date;
  const x = d => (d1 === d0 ? m.l + iw / 2 : m.l + (d - d0) / (d1 - d0) * iw);
  const y = v => m.t + ih - (v - y0) / (y1 - y0) * ih;
  pts.forEach(p => { p.x = x(p.date); p.y = y(p.v); });

  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('');
  const area = `${line}L${pts[pts.length - 1].x.toFixed(1)},${m.t + ih}L${pts[0].x.toFixed(1)},${m.t + ih}Z`;
  const last = pts[pts.length - 1];

  // x labels: first & last date, plus middle when there is room
  const xl = [pts[0], last];
  if (pts.length > 2 && iw > 240) xl.splice(1, 0, pts[Math.floor(pts.length / 2)]);

  box.innerHTML = `
    <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      ${ticks.map(t => `
        <line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" class="grid"/>
        <text x="${m.l - 8}" y="${y(t) + 4}" class="axis" text-anchor="end">${fmtNum(t)}</text>`).join('')}
      ${xl.map((p, i) => `<text x="${p.x}" y="${H - 6}" class="axis" text-anchor="${i === 0 ? 'start' : i === xl.length - 1 ? 'end' : 'middle'}">${fmtShort(p.date)}</text>`).join('')}
      <path d="${area}" class="area"/>
      <path d="${line}" class="line"/>
      ${pts.map(p => `<circle cx="${p.x}" cy="${p.y}" r="4" class="dot"/>`).join('')}
      <text x="${Math.min(last.x, W - m.r)}" y="${last.y - 10}" class="direct" text-anchor="end">${fmtNum(last.v)}</text>
      <g class="cross" visibility="hidden">
        <line class="cross-line" y1="${m.t}" y2="${m.t + ih}"/>
        <circle r="6" class="dot hot"/>
      </g>
      <rect x="0" y="0" width="${W}" height="${H}" fill="transparent" class="hit"/>
    </svg>
    <div class="tip" hidden></div>`;

  const svg = box.querySelector('svg'), cross = svg.querySelector('.cross');
  const cl = cross.querySelector('line'), cc = cross.querySelector('circle');
  const tip = box.querySelector('.tip');

  function show(ev) {
    const rect = svg.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const p = pts.reduce((a, b) => (Math.abs(b.x - px) < Math.abs(a.x - px) ? b : a));
    cross.setAttribute('visibility', 'visible');
    cl.setAttribute('x1', p.x); cl.setAttribute('x2', p.x);
    cc.setAttribute('cx', p.x); cc.setAttribute('cy', p.y);
    tip.hidden = false;
    tip.innerHTML = `<strong>${fmtNum(p.v)} ${p.unit}</strong><br>${fmtShort(p.date)} · ${p.sets.map(setStr).join(', ')}`;
    const tw = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(W - tw, p.x - tw / 2)) + 'px';
    tip.style.top = Math.max(0, p.y - tip.offsetHeight - 12) + 'px';
  }
  function hide() { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; }
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointermove', show);
  // Mouse: hide when the cursor leaves. Touch: keep it until you tap outside the chart.
  svg.addEventListener('pointerleave', ev => { if (ev.pointerType === 'mouse') hide(); });
  hideTip = hide;
}
let hideTip = () => {};
document.addEventListener('pointerdown', ev => { if (!ev.target.closest('#chart')) hideTip(); });

window.addEventListener('resize', () => { if (chartPts.length) drawChart(); });

// ---------- actions ----------
const actions = {
  home: () => go('home'),
  settings: () => go('settings'),
  start() {
    const w = { id: uid(), start: Date.now(), end: null, exercises: [] };
    db.workouts.push(w); db.active = w.id; save(); go('workout');
  },
  resume: () => go('workout'),
  open: el => go('detail', { id: el.dataset.id }),
  progress: el => go('progress', { exercise: el.dataset.name, back: el.dataset.back || 'home', backId: el.dataset.id }),
  back: () => go(view.back || 'home', { id: view.backId }),
  metric(el) { view.metric = el.dataset.m; render(); },
  finish() {
    const w = active();
    const hasSets = w.exercises.some(e => e.sets.length);
    if (!hasSets && !confirm('No sets logged. Finish anyway?')) return;
    w.exercises = w.exercises.filter(e => e.sets.length); // drop empty exercises
    if (!w.end) w.end = Date.now();
    db.active = null; save(); stopTimer(); go('detail', { id: w.id });
  },
  discard() {
    if (!confirm('Discard this workout?')) return;
    db.workouts = db.workouts.filter(w => w.id !== db.active);
    db.active = null; save(); stopTimer(); go('home');
  },
  edit(el) {
    if (db.active && db.active !== el.dataset.id) return alert('Finish your current workout first.');
    db.active = el.dataset.id; save(); go('workout');
  },
  delete(el) {
    if (!confirm('Delete this workout permanently?')) return;
    db.workouts = db.workouts.filter(w => w.id !== el.dataset.id); save(); go('home');
  },
  'add-set'(el) {
    const e = active().exercises[el.dataset.ei];
    const prev = e.sets[e.sets.length - 1] || (lastTime(e.name, db.active) || { sets: [] }).sets[e.sets.length];
    e.sets.push({ w: prev ? prev.w : '', r: prev ? prev.r : '', done: false });
    save(); render();
  },
  'del-set'(el) {
    active().exercises[el.dataset.ei].sets.splice(el.dataset.si, 1); save(); render();
  },
  'del-ex'(el) {
    const e = active().exercises[el.dataset.ei];
    if (e.sets.length && !confirm(`Remove ${e.name}?`)) return;
    active().exercises.splice(el.dataset.ei, 1); save(); render();
  },
  toggle(el) {
    const s = active().exercises[el.dataset.ei].sets[el.dataset.si];
    s.done = !s.done; save(); render();
    if (s.done) startTimer();
  },
  unit(el) { db.unit = el.dataset.u; save(); render(); },
  export() {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `lift-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  import: () => document.getElementById('import-file').click(),
  'stop-timer': () => stopTimer(),
};

document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-action]');
  if (el && actions[el.dataset.action]) actions[el.dataset.action](el);
});

// Typing in weight/reps: save without re-rendering (keeps keyboard open).
$app.addEventListener('input', ev => {
  const el = ev.target;
  if (el.id === 'search') {
    searchQ = el.value;
    document.getElementById('results').innerHTML = homeResults(db.workouts.filter(w => w.end).sort((x, y) => y.start - x.start));
    return;
  }
  if (!el.dataset.field) return;
  const s = active().exercises[el.dataset.ei].sets[el.dataset.si];
  s[el.dataset.field] = el.value.replace(',', '.');
  save();
});

$app.addEventListener('submit', ev => {
  ev.preventDefault();
  if (ev.target.dataset.form !== 'add-ex') return;
  const typed = tidy(ev.target.name.value);
  if (!typed) return;
  const w = active();
  // Same exercise already in this workout (any capitalisation)? Add a set to it instead.
  const existing = w.exercises.findIndex(e => key(e.name) === key(typed));
  if (existing >= 0) return actions['add-set']({ dataset: { ei: existing } });
  // Reuse the established spelling if this exercise was logged before.
  const name = displayName(typed);
  const last = lastTime(name, db.active);
  const first = last ? last.sets[0] : null;
  w.exercises.push({ name, sets: [{ w: first ? first.w : '', r: first ? first.r : '', done: false }] });
  save(); render();
});

document.getElementById('import-file').addEventListener('change', async ev => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.workouts)) throw new Error('bad file');
    if (!confirm(`Replace current data with ${data.workouts.length} workouts from backup?`)) return;
    db = Object.assign(fresh(), data); save(); go('home');
  } catch { alert('That file is not a valid Lift backup.'); }
});

// ---------- rest timer ----------
const $timer = document.getElementById('timer');
let timerEnd = 0, timerInt = null;
function startTimer() {
  timerEnd = Date.now() + REST_SECONDS * 1000;
  clearInterval(timerInt);
  tick(); timerInt = setInterval(tick, 250);
  $timer.classList.remove('hidden');
}
function tick() {
  const left = Math.round((timerEnd - Date.now()) / 1000);
  const a = Math.abs(left);
  $timer.textContent = `${left < 0 ? '+' : ''}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}  rest`;
  $timer.classList.toggle('over', left < 0);
  if (left === 0 && navigator.vibrate) navigator.vibrate(200);
}
function stopTimer() { clearInterval(timerInt); $timer.classList.add('hidden'); }

// ---------- boot ----------
if (db.active && active()) view = { name: 'workout' };
render();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    // Check for a new version every time the app is opened or brought back to the front.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update();
    });
  });
  // When a new version takes over, reload once to show it. Your data is untouched,
  // and an unfinished workout reopens where you left it.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
}
