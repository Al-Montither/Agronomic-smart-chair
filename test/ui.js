// Drives the real page in a browser, including a fake USB chair. Usage: node test/ui.js [screenshot folder]
const { chromium } = require('playwright'), path = require('path'), assert = require('assert'), http = require('http'), fs = require('fs');
const S = require('../app/sim.js');
(async () => {
  const app = path.join(__dirname, '../app');
  const srv = http.createServer((q, r) => { const f = path.join(app, q.url === '/' ? 'index.html' : path.basename(q.url)); if (!fs.existsSync(f)) { r.writeHead(404).end(); return; } r.setHeader('content-type', f.endsWith('js') ? 'text/javascript' : 'text/html'); r.end(fs.readFileSync(f)); }).listen(0);
  const url = `http://localhost:${srv.address().port}/`, out = process.argv[2], b = await chromium.launch(), errs = [];
  const open = async (o, init) => { const p = await b.newPage(o); p.on('pageerror', e => errs.push(e.message)); if (init) await p.addInitScript(init); await p.goto(url); return p; };
  const status = (p, t) => p.waitForFunction(t => document.getElementById('status').textContent === t, t, { timeout: 15000 });

  const p = await open({ viewport: { width: 1200, height: 900 } });
  await status(p, 'Lower back has left the chair');
  if (out) await p.screenshot({ path: out + '/desk.png', fullPage: true });
  await p.click('[data-speed="30"]'); await p.click('[data-pose=forward]'); await status(p, 'Leaning forward');
  await p.click('[data-pose=good]'); await status(p, 'Close to your reference');
  await p.waitForTimeout(1500); await p.click('[data-pose=forward]');
  await p.waitForSelector('#nudge:not([hidden])', { timeout: 40000 });
  if (out) await p.screenshot({ path: out + '/nudge.png' });
  await p.click('#snooze'); assert(await p.isHidden('#nudge'));
  await p.click('#rec'); await p.waitForTimeout(500); await p.click('#rec'); assert.match(await p.textContent('#recmsg'), /\d+ simulated readings/);
  for (const w of [360, 720]) for (const colorScheme of ['light', 'dark']) {
    const q = await open({ viewport: { width: w, height: 800 }, colorScheme });
    assert(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sideways scroll at ' + w);
    if (out) await q.screenshot({ path: `${out}/${w}-${colorScheme}.png`, fullPage: true }); await q.close();
  }

  // Fake chair: replay sensor lines, split across chunks as USB does.
  const lines = pose => { const s = S.createSim({ seed: 3 }); s.setPose(pose); return Array.from({ length: 150 }, (_, i) => { const f = s.frame(i * 100); return `P,${i * 100},${f.seat},${f.back}\n`; }); };
  const c = await open({}, `{ const L=${JSON.stringify({ good: lines('good'), slouch: lines('slouch') })}; self.pose='good'; self.sent='';
    const port={open:async()=>{port.readable=new ReadableStream({start(k){let i=0;const e=new TextEncoder();self.stop=()=>{clearInterval(h);port.readable=null;k.close()};
      const h=setInterval(()=>{const l=L[self.pose][i++%150];k.enqueue(e.encode(l.slice(0,9)));k.enqueue(e.encode(l.slice(9)))},100)}});port.writable=new WritableStream({write(x){self.sent+=new TextDecoder().decode(x)}})},close:async()=>{}};
    Object.defineProperty(navigator,'serial',{value:{requestPort:async()=>port}}); }`);
  await c.click('#connect'); await status(c, 'Set your reference to begin');
  await c.click('#cal'); await status(c, 'Close to your reference');
  await c.fill('#postureMin', '0.5'); await c.press('#postureMin', 'Tab');
  await c.evaluate(() => { self.pose = 'slouch'; }); await status(c, 'Lower back has left the chair');
  await c.waitForSelector('#nudge:not([hidden])', { timeout: 40000 }); assert.equal(await c.evaluate(() => self.sent), 'B\n', 'chair told to buzz');
  await c.evaluate(() => self.stop()); await status(c, 'Waiting for the chair');
  assert.deepEqual(errs, []); await b.close(); srv.close(); console.log('UI checks passed');
})().catch(e => { console.error(e); process.exit(1); });
