// Pretend sitter. Produces the same frames as the real chair so the software can be built first.
(function (root) {
  // share = front left, front right, rear left, rear right.  back = lower, upper gap in mm.
  const POSES = {
    good:    { total: 2.4, share: [.17, .17, .33, .33], back: [45, 60] },
    slouch:  { total: 2.4, share: [.22, .22, .28, .28], back: [108, 58] },
    forward: { total: 2.5, share: [.24, .24, .26, .26], back: [68, 195] },
    perched: { total: 2.1, share: [.36, .34, .15, .15], back: [235, 265] },
    left:    { total: 2.4, share: [.24, .10, .46, .20], back: [52, 72] },
    right:   { total: 2.4, share: [.10, .24, .20, .46], back: [52, 72] },
    away:    { total: 0,   share: [.25, .25, .25, .25], back: [600, 600] },
  };
  function createSim(o) {
    o = Object.assign({ seed: 1, weight: 1, gain: [1, 1, 1, 1], offset: [0, 0] }, o);
    let s = o.seed >>> 0, pose = 'good', now = null;
    const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let x = Math.imul(s ^ s >>> 15, 1 | s); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; };
    const noise = k => (rnd() + rnd() + rnd() - 1.5) * k;
    let last = null;
    return {
      setPose(p) { if (!POSES[p]) throw new Error('unknown pose ' + p); pose = p; },
      getPose: () => pose,
      frame(t) {
        const p = POSES[pose], goal = p.share.map((x, i) => x * p.total * o.weight * o.gain[i]).concat(p.back.map((b, i) => pose === 'away' ? b : b + o.offset[i]));
        const a = now ? 1 - Math.exp(-Math.max(0, t - last) / 700) : 1;
        now = now ? now.map((v, i) => v + (goal[i] - v) * a) : goal; last = t;
        return {
          t,
          seat: now.slice(0, 4).map(f => { f = Math.max(0, f * (1 + noise(.06))); return Math.round(4095 * f / (1 + f)); }),
          back: now.slice(4).map(b => Math.max(0, Math.round(b + noise(8)))),
        };
      },
    };
  }
  const api = { createSim, POSES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ChairSim = api;
})(typeof self !== 'undefined' ? self : this);
