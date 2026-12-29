// Posture engine: raw sensor frames in, posture + reminders out.
// No screen, network or storage code in here, so it can move to a phone app or another chair.
//
// frame = { t: ms, seat: [frontLeft, frontRight, rearLeft, rearRight] (0-4095), back: [lower, upper] (mm) }
(function (root) {
  const SECOND = 1000, MINUTE = 60000;
  const ADC_MAX = 4095, SATURATED = 3900;
  const MAX_GAP = 600;            // mm; anything further just means "nobody there"
  const MAX_PAUSE = 5 * SECOND;   // longer silence (sleep, unplugged) is not counted as sitting
  const SMOOTH = 1 * SECOND, SETTLE = 2 * SECOND, RECOVER = 10 * SECOND;
  const EMPTY_LOAD = 0.15;        // load units, used until there is a reference

  // How far from the personal reference counts as "off", before sensitivity.
  // Starting guesses. Tune them from labelled recordings of real people.
  const LIMITS = { side: 0.16, lower: 30, upper: 55, front: 0.15 };

  const DEFAULTS = { postureMin: 3, repeatMin: 10, breakMin: 30, awayMin: 1, sensitivity: 1 };

  const POSTURES = {
    away:    { name: 'Chair is empty', short: 'Away' },
    unknown: { name: 'Set your reference to begin', short: 'No reference' },
    good:    { name: 'Close to your reference', short: 'At reference' },
    slouch:  { name: 'Lower back has left the chair', short: 'Slouching', fix: 'Slide your hips back until your lower back touches the backrest.' },
    forward: { name: 'Leaning forward', short: 'Leaning forward', fix: 'Bring your shoulders back to the backrest, or pull the screen closer.' },
    perched: { name: 'Perched on the front edge', short: 'Perched', fix: 'Sit all the way back in the seat.' },
    left:    { name: 'Weight is on your left side', short: 'Leaning left', fix: 'Even out your hips. Check for crossed legs or an armrest you are leaning on.' },
    right:   { name: 'Weight is on your right side', short: 'Leaning right', fix: 'Even out your hips. Check for crossed legs or an armrest you are leaning on.' },
  };

  // A force pad with a pull-down resistor gives V = R/(R+Rpad). Force follows 1/Rpad, which is v/(1-v).
  // Comparing raw readings directly would understate heavy loads.
  const load = raw => { const r = Math.min(Math.max(raw, 0), SATURATED); return r / (ADC_MAX - r); };

  function measure(frame) {
    const pads = frame.seat.map(load), total = pads[0] + pads[1] + pads[2] + pads[3];
    const share = pads.map(p => total > 0 ? p / total : 0);
    return {
      total, share,
      side: share[1] + share[3] - share[0] - share[2],   // -1 all left, +1 all right
      front: share[0] + share[1],                        // 0 all rear, 1 all front
      lower: Math.min(frame.back[0], MAX_GAP),
      upper: Math.min(frame.back[1], MAX_GAP),
    };
  }

  function validFrame(f) {
    return !!f && Number.isFinite(f.t) && f.seat.length === 4 && f.back.length === 2 &&
      f.seat.every(v => Number.isFinite(v) && v >= 0 && v <= ADC_MAX) &&
      f.back.every(v => Number.isFinite(v) && v >= 0);
  }

  // Wire format: P,deviceMs,frontLeft,frontRight,rearLeft,rearRight,lowerMm,upperMm  (-1 mm = sensor fault)
  function parseLine(line, t) {
    const p = line.trim().split(',');
    if (p.length !== 8 || p[0] !== 'P' || p.some(x => x.trim() === '')) return null;
    const n = p.slice(1).map(Number);
    if (n.some(x => !Number.isFinite(x))) return null;
    if (n.slice(1, 5).some(x => x < 0 || x > ADC_MAX)) return null;
    return { t, seat: n.slice(1, 5), back: n.slice(5, 7) };
  }

  // Turns several seconds of sitting well into a personal reference, or explains why it can't.
  function calibrate(frames) {
    const ok = frames.filter(validFrame);
    if (ok.length < 20 || ok.length < frames.length * 0.8) return { error: 'The sensors dropped out. Check the wiring and try again.' };
    const m = ok.map(measure), n = m.length;
    const mean = get => m.reduce((s, x) => s + get(x), 0) / n;
    const spread = get => { const a = mean(get); return Math.sqrt(mean(x => (get(x) - a) ** 2)); };
    const names = ['front left', 'front right', 'rear left', 'rear right'];
    if (mean(x => x.total) < EMPTY_LOAD) return { error: 'Nobody seems to be in the chair. Sit down and try again.' };
    for (let i = 0; i < 4; i++) {
      if (ok.reduce((s, f) => s + f.seat[i], 0) / n >= SATURATED) return { error: `The ${names[i]} pad is maxed out. Fit a smaller resistor or more foam.` };
    }
    for (let i = 0; i < 4; i++) {   // after the check above: one maxed pad makes the others look empty
      if (mean(x => x.share[i]) < 0.02) return { error: `The ${names[i]} pad reads almost nothing. Check it, then try again.` };
    }
    if (mean(x => x.lower) > 250 || mean(x => x.upper) > 250) return { error: 'Your back is too far from the backrest. Sit back and try again.' };
    if (spread(x => x.side) > 0.06 || spread(x => x.lower) > 15 || spread(x => x.upper) > 15) return { error: 'You moved while it was measuring. Hold still and try again.' };
    return { profile: {
      total: mean(x => x.total), side: mean(x => x.side), front: mean(x => x.front),
      lower: mean(x => x.lower), upper: mean(x => x.upper),
      share: [0, 1, 2, 3].map(i => mean(x => x.share[i])),
    } };
  }

  // Each value is "how much of the allowed distance from the reference is used up": 1 = at the limit.
  function deviation(m, ref, sensitivity) {
    const k = sensitivity || 1;
    return {
      side: (m.side - ref.side) / LIMITS.side * k,
      lower: (m.lower - ref.lower) / LIMITS.lower * k,
      upper: (m.upper - ref.upper) / LIMITS.upper * k,
      front: (m.front - ref.front) / LIMITS.front * k,
    };
  }

  function classify(d, current) {
    const stick = p => p === current ? 1.2 : 1;  // stops flicker right at a limit
    if (Math.min(d.lower, d.upper, d.front) * stick('perched') >= 1) return 'perched';
    const upperOff = d.upper * stick('forward') >= 1;
    const scores = {
      forward: d.upper * stick('forward'),
      slouch: upperOff ? 0 : d.lower * stick('slouch'),
      left: -d.side * stick('left'),
      right: d.side * stick('right'),
    };
    const best = Object.keys(scores).reduce((a, b) => scores[b] > scores[a] ? b : a);
    return scores[best] >= 1 ? best : 'good';
  }

  function createEngine(options) {
    let profile = (options && options.profile) || null;
    let settings = Object.assign({}, DEFAULTS, options && options.settings);
    let last = null, smooth = null, posture = 'away', candidate = 'away', candidateAt = 0, since = 0;
    let sitMs = 0, offMs = 0, goodMs = 0, awayMs = 0;
    let lastPosture = -Infinity, lastBreak = -Infinity, snoozeUntil = -Infinity;

    function settle(next, t) {
      if (next !== candidate) { candidate = next; candidateAt = t; }
      if (candidate !== posture && t - candidateAt >= SETTLE) { posture = candidate; since = candidateAt; }
    }

    function push(frame) {
      if (!validFrame(frame)) return { fault: true, t: frame && frame.t, posture };
      const t = frame.t, raw = measure(frame);
      let dt = last === null ? 0 : t - last;
      if (dt < 0 || dt > MAX_PAUSE) {      // clock jumped or data stopped: start clean, count nothing
        dt = 0; smooth = null; sitMs = offMs = goodMs = awayMs = 0;
        posture = candidate = 'away'; candidateAt = since = t;
        lastPosture = lastBreak = -Infinity;
      }
      if (last === null) { candidateAt = since = t; }
      last = t;

      const a = smooth ? 1 - Math.exp(-dt / SMOOTH) : 1;
      const mix = (o, n) => o + (n - o) * a;
      smooth = smooth ? {
        total: mix(smooth.total, raw.total), side: mix(smooth.side, raw.side), front: mix(smooth.front, raw.front),
        lower: mix(smooth.lower, raw.lower), upper: mix(smooth.upper, raw.upper),
        share: smooth.share.map((s, i) => mix(s, raw.share[i])),
      } : raw;

      const occupied = smooth.total > (profile ? profile.total * 0.25 : EMPTY_LOAD);
      const dev = occupied && profile ? deviation(smooth, profile, settings.sensitivity) : null;
      settle(!occupied ? 'away' : !profile ? 'unknown' : classify(dev, posture), t);

      if (posture === 'away') {
        awayMs += dt;
        if (awayMs >= settings.awayMin * MINUTE) { sitMs = offMs = 0; lastPosture = lastBreak = -Infinity; }
      } else {
        awayMs = 0; sitMs += dt;
        if (posture === 'good') { goodMs += dt; if (goodMs >= RECOVER) offMs = 0; }
        else if (posture !== 'unknown') { goodMs = 0; offMs += dt; }
      }

      let reminder = null;
      if (posture !== 'away' && posture !== 'unknown' && t >= snoozeUntil) {
        const repeat = settings.repeatMin * MINUTE;
        if (sitMs >= settings.breakMin * MINUTE && t - lastBreak >= repeat) {
          lastBreak = lastPosture = t;     // one message at a time
          reminder = { type: 'break', t, title: 'Time to stand up', text: `You have been sitting for ${Math.round(sitMs / MINUTE)} minutes. Take a short walk or stretch.` };
        } else if (posture !== 'good' && offMs >= settings.postureMin * MINUTE && t - lastPosture >= repeat) {
          lastPosture = t;
          reminder = { type: 'posture', t, posture, title: POSTURES[posture].name, text: POSTURES[posture].fix };
        }
      }
      return { t, posture, occupied, since, measured: smooth, dev, sitMs, offMs, reminder, saturated: frame.seat.some(v => v >= SATURATED) };
    }

    return {
      push,
      setProfile(p) { profile = p; offMs = goodMs = 0; },
      getProfile: () => profile,
      setSettings(s) { settings = Object.assign({}, settings, s); },
      snooze(minutes) { if (last !== null) snoozeUntil = last + minutes * MINUTE; },
    };
  }

  const api = { createEngine, calibrate, parseLine, measure, validFrame, POSTURES, DEFAULTS, LIMITS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ChairEngine = api;
})(typeof self !== 'undefined' ? self : this);
