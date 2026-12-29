{
const E = ChairEngine, P = E.POSTURES, $ = id => document.getElementById(id), MIN = 60000;
const framed = (() => { try { return self.top !== self; } catch { return true; } })();
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('chair.' + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('chair.' + k, JSON.stringify(v)); } catch {} },
};
const settings = Object.assign({}, E.DEFAULTS, store.get('settings'));
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const kind = p => p === 'good' || p === 'away' || p === 'unknown' ? p : 'off';

let live = false, engine, state = null, segs = [], log = [], calib = null, lastSeen = 0;
let recording = null, rows = [], port = null, speed = 1;

// ---- session -------------------------------------------------------------
function take(frame, quiet) {
  const s = engine.push(frame);
  if (calib) {
    calib.push(frame);
    if (frame.t - calib[0].t >= 8000) finishCalibration();
  }
  if (recording && rows.length < 36000) rows.push([recording, frame.t, ...frame.seat, ...frame.back]);
  if (s.fault) { state = s; return; }
  state = s;
  const seg = segs[segs.length - 1];
  if (seg && seg.p === s.posture && frame.t - seg.end < 5000) seg.end = frame.t;
  else segs.push({ p: s.posture, start: seg && frame.t - seg.end < 5000 ? seg.end : frame.t, end: frame.t });
  if (segs.length > 3000) segs.shift();
  if (s.reminder) { log.unshift(s.reminder); log.length = Math.min(log.length, 50); if (!quiet) remind(s.reminder); }
  if (!quiet && !$('nudge').hidden && $('nudge').dataset.type === 'posture' && s.posture === 'good' && s.offMs === 0) $('nudge').hidden = true;
  if (!quiet && s.posture === 'away') $('nudge').hidden = true;
}
function remind(r) {
  $('ntitle').textContent = r.title; $('ntext').textContent = r.text; $('nudge').dataset.type = r.type; $('nudge').hidden = false;
  if (live) { send('B\n'); try { if (Notification.permission === 'granted') new Notification(r.title, { body: r.text }); } catch {} }
}
function finishCalibration() {
  const r = E.calibrate(calib); calib = null;
  $('calmsg').textContent = r.error || 'Reference saved.';
  if (r.profile) { engine.setProfile(r.profile); if (live) store.set('profile', r.profile); }
}

// ---- simulator -----------------------------------------------------------
const sim = ChairSim.createSim({ seed: 7 });
let simT = 0;
function startSim() {
  live = false; engine = E.createEngine({ settings }); segs = []; log = []; calib = null;
  const day = [['good', 16], ['slouch', 5], ['good', 9], ['away', 4], ['good', 13], ['forward', 8], ['good', 6], ['left', 3], ['good', 7], ['away', 3], ['good', 19], ['slouch', 1.4]];
  const total = day.reduce((s, d) => s + d[1], 0) * MIN;
  simT = Date.now() - total;
  sim.setPose('good');
  const cal = []; for (let i = 80; i > 0; i--) cal.push(sim.frame(simT - i * 100));
  engine.setProfile(E.calibrate(cal).profile);
  for (const [p, m] of day) { sim.setPose(p); for (const end = simT + m * MIN; simT < end;) take(sim.frame(simT += 500), true); }
}
setInterval(() => {
  if (live) { if (Date.now() - lastSeen > 3000) draw(); return; }
  for (let n = speed === 1 ? 1 : 15, i = 0; i < n; i++) take(sim.frame(simT += speed * 100 / n));
}, 100);

// ---- real chair over USB -------------------------------------------------
async function send(text) {
  if (!port || !port.writable || port.writable.locked) return;
  const w = port.writable.getWriter();
  try { await w.write(new TextEncoder().encode(text)); } catch {} finally { w.releaseLock(); }
}
async function connect() {
  let chosen;
  try { chosen = await navigator.serial.requestPort(); await chosen.open({ baudRate: 115200 }); }
  catch (e) { if (e.name !== 'NotFoundError') $('hwmsg').textContent = 'Could not open the chair. Close any other program using its USB port, such as the Arduino monitor.'; return; }
  port = chosen; live = true; state = null; segs = []; log = []; calib = null; lastSeen = Date.now(); recording = null; rows = []; recUI();
  engine = E.createEngine({ settings, profile: store.get('profile') });
  $('nudge').hidden = true; $('connect').disabled = true; $('hwmsg').textContent = 'Connected.';
  $('calmsg').textContent = engine.getProfile() ? 'Using your saved reference.' : 'Sit the way that feels well supported, then set your reference.';
  const dec = new TextDecoder(); let buf = '';
  while (port.readable) {
    const r = port.readable.getReader();
    try {
      for (;;) {
        const { value, done } = await r.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n'); buf = lines.pop().slice(-200);
        for (const l of lines) { const f = E.parseLine(l, Date.now()); if (f) { lastSeen = f.t; take(f); } }
      }
      break;
    } catch (e) { if (!port.readable) break; } finally { r.releaseLock(); }
  }
  try { await port.close(); } catch {}
  port = null; $('connect').disabled = false; $('hwmsg').textContent = 'Chair disconnected. Plug it in and connect again.';
}

// ---- drawing -------------------------------------------------------------
const set = (id, a) => { for (const k in a) $(id).setAttribute(k, a[k]); };
function drawSide(m, gone, dev) {
  $('person').style.display = $('beams').style.display = gone ? 'none' : '';
  $('g0').textContent = $('g1').textContent = gone ? '–' : '';
  if (gone) return;
  const ref = engine.getProfile() || { lower: 45, upper: 60 };
  const px = i => Math.max(-6, Math.min(105, (i ? m.upper - ref.upper : m.lower - ref.lower) * .5));
  const l = 157 + px(0), u = 157 + px(1), hip = Math.min(l + 4, 262);
  set('torso', { d: `M${hip} 244Q${l - 2} 200 ${u} 125` }); set('head', { cx: u + 9, cy: 56 });
  set('leg', { d: `M${hip} 255L${hip + 118} 255L${hip + 112} 350` });
  set('b0', { d: `M126 210H${Math.max(128, l - 28)}`, stroke: dev && dev.lower >= 1 ? 'var(--hot)' : '#fff' });
  set('b1', { d: `M124 125H${Math.max(126, u - 29)}`, stroke: dev && dev.upper >= 1 ? 'var(--hot)' : '#fff' });
  $('g0').textContent = Math.round(m.lower) + ' mm'; $('g1').textContent = Math.round(m.upper) + ' mm';
}
function drawSeat(m, gone) {
  const ref = engine.getProfile(), at = [[30, 45], [154, 45], [30, 169], [154, 169]];
  let h = '<text x="150" y="28" text-anchor="middle">Front of seat</text><text x="150" y="318" text-anchor="middle">Backrest</text>';
  at.forEach(([x, y], i) => {
    const s = gone ? 0 : m.share[i], hot = !gone && ref && s - ref.share[i] > .085;
    h += `<rect x="${x}" y="${y}" width="116" height="116" rx="${22}" fill="${hot ? 'var(--hot)' : '#fff'}" fill-opacity="${hot ? 1 : (.12 + Math.min(.5, s)).toFixed(2)}"/>`;
    const dark = hot || s > .42; h += `<text x="${x + 58}" y="${y + 65}" text-anchor="middle" style="font-size:22px${dark ? ';fill:#10204a' : ''}">${gone ? '–' : Math.round(s * 100) + '%'}</text>`;
  });
  if (!gone) {
    const pt = (side, front) => `cx="${150 + side * 100}" cy="${165 + (0.5 - front) * 200}"`;
    if (ref) h += `<circle ${pt(ref.side, ref.front)} r="13" fill="none" stroke="#fff" stroke-width="2"/>`;
    h += `<circle ${pt(m.side, m.front)} r="7" fill="#10204a" stroke="#fff" stroke-width="2"/>`;
  }
  $('seat').innerHTML = h;
}
function mins(ms) { const m = Math.floor(ms / MIN); return m < 1 ? 'under a minute' : m === 1 ? '1 minute' : m + ' minutes'; }
function draw() {
  const stale = live && Date.now() - lastSeen > 3000, s = state;
  $('source').textContent = live ? (stale ? 'Chair not sending' : 'Live from chair') : 'Simulated data';
  $('poses').hidden = $('simrow').hidden = live;
  if (stale || !s || s.fault) {
    $('status').textContent = s && s.fault && !stale ? 'A back sensor is not answering' : 'Waiting for the chair';
    $('detail').textContent = 'Check the USB cable and sensor wiring. Nothing is being counted.';
    drawSide(null, true); drawSeat(null, true); $('meters').innerHTML = ''; return;
  }
  const p = P[s.posture], gone = s.posture === 'away';
  $('status').textContent = p.name;
  $('detail').textContent = gone ? 'Timers restart once you have been away for a minute.' : s.posture === 'unknown' ? 'The sensors work. The app needs to learn how you sit well.'
    : `${s.posture === 'good' ? 'Held' : p.fix + ' Held'} for ${mins(s.t - s.since)}. Sitting for ${mins(s.sitMs)}.` + (s.saturated ? ' One seat pad is maxed out.' : '');
  drawSide(s.measured, gone, s.dev); drawSeat(s.measured, gone);
  const d = s.dev;
  $('meters').innerHTML = [['Lower back gap', d && Math.max(0, d.lower)], ['Upper back gap', d && Math.max(0, d.upper)], ['Side lean', d && Math.abs(d.side)], ['Weight forward', d && Math.max(0, d.front)]]
    .map(([n, v]) => `<div class="meter"><span>${n}</span><i><b class="${v >= 1 ? 'o' : ''}" style="width:${v ? Math.min(100, v * 50) : 0}%"></b></i><span>${v == null ? '–' : v >= 1 ? 'Over' : Math.round(v * 100) + '%'}</span></div>`).join('');
}
function drawHistory() {
  if (!segs.length) { $('tl').textContent = 'No sitting recorded yet'; $('line').innerHTML = $('mins').innerHTML = $('log').innerHTML = ''; $('t0').textContent = $('t1').textContent = ''; return; }
  const end = segs[segs.length - 1].end, from = Math.max(segs[0].start, end - 8 * 60 * MIN), span = Math.max(1, end - from), sum = {};
  const bars = [];
  for (const g of segs) {
    if (g.end <= from) continue;
    const a = Math.max(g.start, from), prev = bars[bars.length - 1];
    sum[g.p] = (sum[g.p] || 0) + g.end - a;
    if (prev && a - prev.end > 1000) bars.push({ p: 'away', start: prev.end, end: a });
    bars.push({ p: g.p, start: a, end: g.end });
  }
  $('line').innerHTML = bars.map(g => `<div class="${kind(g.p)}" style="width:${(g.end - g.start) / span * 100}%" title="${P[g.p].short}, ${clock(g.start)} to ${clock(g.end)}"></div>`).join('');
  $('t0').textContent = clock(from); $('t1').textContent = clock(end);
  const sat = Object.keys(sum).filter(p => p !== 'away' && p !== 'unknown').reduce((n, p) => n + sum[p], 0);
  $('tl').textContent = sat ? `${Math.round((sum.good || 0) / sat * 100)}% of sitting time near your reference` : 'No sitting recorded yet';
  $('mins').innerHTML = Object.keys(sum).sort((a, b) => sum[b] - sum[a]).map(p => `<tr><th scope="row">${P[p].short}</th><td>${(sum[p] / MIN).toFixed(1)} min</td></tr>`).join('');
  $('log').innerHTML = log.slice(0, 6).map(r => `<li><time>${clock(r.t)}</time><span>${r.title}</span></li>`).join('') || '<li>No reminders yet</li>';
}

// ---- controls ------------------------------------------------------------
const poseList = ['good', 'slouch', 'forward', 'perched', 'left', 'right', 'away'];
const poseName = p => p === 'good' ? 'Sit well' : P[p].short;
$('poses').innerHTML = poseList.map(p => `<button data-pose="${p}">${poseName(p)}</button>`).join('');
$('label').innerHTML = poseList.concat('other').map(p => `<option value="${p}">${p === 'other' ? 'Other' : poseName(p)}</option>`).join('');
function press() {
  for (const b of document.querySelectorAll('[data-pose]')) b.setAttribute('aria-pressed', b.dataset.pose === sim.getPose());
  for (const b of document.querySelectorAll('[data-speed]')) b.setAttribute('aria-pressed', +b.dataset.speed === speed);
}
$('live').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.pose) sim.setPose(b.dataset.pose); if (b.dataset.speed) speed = +b.dataset.speed; press(); });
$('ok').onclick = () => $('nudge').hidden = true;
$('snooze').onclick = () => { engine.snooze(15); $('nudge').hidden = true; };
$('cal').onclick = () => { calib = []; $('calmsg').textContent = 'Measuring. Hold still.'; };
for (const id of ['postureMin', 'breakMin', 'repeatMin', 'sensitivity']) {
  const el = $(id); el.value = settings[id];
  el.onchange = () => {
    const v = +el.value, bad = el.type === 'number' && !(v >= +el.min && v <= +el.max);
    if (bad) { el.value = settings[id]; return; }
    settings[id] = v; engine.setSettings(settings); store.set('settings', settings);
  };
}
const csv = () => 'label,t_ms,front_left,front_right,rear_left,rear_right,lower_mm,upper_mm\n' + rows.map(r => r.join(',')).join('\n') + '\n';
function recUI() {
  $('rec').textContent = recording ? 'Stop recording' : 'Start recording'; $('label').disabled = !!recording;
  $('copy').disabled = $('save').disabled = !rows.length;
  $('recmsg').textContent = rows.length ? `${rows.length} ${live ? '' : 'simulated '}readings recorded.` : recording ? 'Recording.' : 'Nothing recorded yet.';
}
$('rec').onclick = () => { recording = recording ? null : $('label').value; recUI(); };
$('copy').onclick = async () => { try { await navigator.clipboard.writeText(csv()); $('recmsg').textContent = 'Copied.'; } catch { $('recmsg').textContent = 'The browser blocked copying.'; } };
$('save').hidden = framed;
$('save').onclick = () => { const a = document.createElement('a'), u = URL.createObjectURL(new Blob([csv()], { type: 'text/csv' })); a.href = u; a.download = 'posture-data.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); };
if (!framed && 'serial' in navigator) { $('connect').hidden = false; $('connect').onclick = connect; $('hwmsg').textContent = 'Plug the sensor board into this computer by USB. Readings stay in this browser.'; }
else $('hwmsg').textContent = framed ? 'This online copy runs on simulated data. To connect a chair, run the downloaded copy in Chrome or Edge on a computer.' : 'Connecting a chair needs Chrome or Edge on a computer.';
if (!framed && 'Notification' in self && Notification.permission === 'default') { $('notify').hidden = false; $('notify').onclick = async () => { await Notification.requestPermission(); $('notify').hidden = true; }; }

startSim(); press(); draw(); drawHistory();
setInterval(() => { draw(); $('calbar').firstChild.style.width = calib && calib.length ? Math.min(100, (calib[calib.length - 1].t - calib[0].t) / 80) + '%' : '0'; }, 150);
setInterval(() => { drawHistory(); if (recording) recUI(); }, 1000);
}
