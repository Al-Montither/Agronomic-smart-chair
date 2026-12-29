const test = require('node:test'), assert = require('node:assert');
const E = require('../app/engine.js'), S = require('../app/sim.js');
const MIN = 60000;

function setup(simOpts, settings) {
  const sim = S.createSim(simOpts); let t = 1e6;
  const frames = []; for (let i = 0; i < 80; i++) frames.push(sim.frame(t += 100));
  const cal = E.calibrate(frames); assert.ok(cal.profile, cal.error);
  const eng = E.createEngine({ profile: cal.profile, settings });
  const run = (pose, minutes, step = 200) => {
    sim.setPose(pose); const reminders = []; let state;
    for (const end = t + minutes * MIN; t < end;) { state = eng.push(sim.frame(t += step)); if (state.reminder) reminders.push(state.reminder); }
    return { state, reminders };
  };
  return { sim, eng, run, skip: ms => { t += ms; } };
}

test('recognises every pose for different bodies and mismatched pads', () => {
  for (const o of [{}, { weight: .55 }, { weight: 1.7 }, { gain: [1.25, .8, .9, 1.2] }, { offset: [25, 40] }])
    for (let seed = 1; seed <= 5; seed++) {
      const c = setup({ ...o, seed });
      for (const p of ['good', 'slouch', 'forward', 'perched', 'left', 'right', 'away', 'good'])
        assert.equal(c.run(p, .25).state.posture, p, JSON.stringify(o));
    }
});
test('a brief lean does not nag; a held one reminds once until the repeat time', () => {
  const c = setup();
  assert.equal(c.run('forward', 2).reminders.length, 0);
  c.run('good', 1);
  assert.equal(c.run('forward', 2).reminders.length, 0, 'timer restarted after sitting well');
  const r = c.run('forward', 8).reminders;
  assert.equal(r.length, 1); assert.equal(r[0].posture, 'forward');
});
test('break reminder after 30 min even with good posture; standing up resets it', () => {
  const c = setup();
  assert.equal(c.run('good', 25).reminders.length, 0);
  c.run('away', 2);
  assert.equal(c.run('good', 25).reminders.length, 0);
  assert.deepEqual(c.run('good', 6).reminders.map(r => r.type), ['break']);
});
test('a quick shuffle off the seat does not count as a break', () => {
  const c = setup(); c.run('good', 25); c.run('away', .3);
  assert.equal(c.run('good', 6).reminders.length, 1);
});
test('snooze holds reminders back', () => {
  const c = setup(); c.run('good', .2); c.eng.snooze(15);
  assert.equal(c.run('slouch', 14).reminders.length, 0);
  assert.equal(c.run('slouch', 2).reminders.length, 1);
});
test('laptop sleep is not counted as sitting', () => {
  const c = setup(); c.run('good', 5); c.skip(60 * MIN);
  const r = c.run('good', 5); assert.equal(r.reminders.length, 0); assert.ok(r.state.sitMs < 6 * MIN);
});
test('sensor faults are reported, not classified', () => {
  const c = setup(); c.run('good', .2);
  assert.equal(c.eng.push({ t: 9e9, seat: [1, 2, 3, 4], back: [-1, 40] }).fault, true);
});
test('calibration refuses bad input', () => {
  const take = (pose, edit = f => f) => { const s = S.createSim(); s.setPose(pose); return E.calibrate(Array.from({ length: 80 }, (_, i) => edit(s.frame(i * 100), i))); };
  assert.match(take('away').error, /Nobody/);
  assert.match(take('perched').error, /too far/);
  assert.match(take('good', f => (f.seat[1] = 0, f)).error, /front right/);
  assert.match(take('good', f => (f.seat[2] = 4095, f)).error, /maxed/);
  assert.match(take('good', (f, i) => (f.back[0] += i, f)).error, /moved/);
  assert.match(take('good', f => (f.back[0] = -1, f)).error, /dropped/);
});
test('serial parser accepts good lines only', () => {
  assert.deepEqual(E.parseLine('P,12,1,2,3,4,50,60\r', 7), { t: 7, seat: [1, 2, 3, 4], back: [50, 60] });
  for (const s of ['', 'rst:0x1', 'P,1,2,3', 'P,1,,2,3,4,5,6', 'P,1,9999,2,3,4,5,6', 'P,1,a,2,3,4,5,6']) assert.equal(E.parseLine(s, 0), null);
});
