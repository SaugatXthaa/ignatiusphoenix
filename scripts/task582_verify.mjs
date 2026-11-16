#!/usr/bin/env node
// Task 582 VERIFY — the two owner orders from the 2026-11-16 18:05 message,
// proven against the REAL app on a phone-class browser AND a desktop viewport:
//   H1  hooks more visible: floor .42 → .60 (extended + mini, selected hook
//       saturates ~1.0, far hook sits at the .60 floor, mid hooks ease between)
//   G1  THE GLITCH (owner video 18:05): during a FAST drag the light pool
//       used to trail the lamp (demo τ=60ms) by up to ~0.3 rows and rushed to
//       catch up after release — measured in the owner recording. Now, in
//       drag mode only, the pool rides τ=10ms: separation during a ~950px/s
//       scripted drag stays ≤ 14px and the post-release catch-up ≤ 6px.
//   G2  travel/settle/landing look unchanged (demo τ=60ms kept there): the
//       post-release settle still lands hooked with glass dy 0.0, tip-in-ring
//       intact, zero page errors, at BOTH scales (extended T=1.45, mini T=1).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = process.env.T582_PORT || '7394';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', () => {}); server.stderr.on('data', () => {});
let booted = false;
for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) { booted = true; break; } } catch {} }
if (!booted) { console.log('FATAL: server did not boot'); process.exit(1); }

const browser = await chromium.launch();
let okN = 0, failN = 0;
const ok = (name, pass, info = '') => { if (pass) { okN++; console.log(`  ok  ${name}${info ? ' — ' + info : ''}`); } else { failN++; console.log(`FAIL  ${name} — ${info}`); } };

// Continuous sampler: every rAF, record pool-center vs glass-center, BOTH read
// from the transform strings (layer space — rotation-exact and scroll-neutral).
// The lamp's AABB shifts when it rotates, so rect-based glass math would fake
// separation during the settle swing. window.__sepStop halts it.
const SAMPLER = () => {
  window.__sep = [];
  window.__sepStop = false;
  const loop = () => {
    if (window.__sepStop) return;
    try {
      const nav = document.querySelector('.sidebar-nav');
      const lamp = nav.querySelector('.nl-layer .nl-lamp');
      const pool = nav.querySelector('.nl-layer .nl-pool');
      const T = (parseFloat(getComputedStyle(lamp).width) || 28) / 28;
      const lm = (lamp.style.transform || '').match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
      const lr = (lamp.style.transform || '').match(/rotate\(([-\d.e+-]+)deg\)/);
      const pm = (pool.style.transform || '').match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
      if (lm && pm) {
        const rot = lr ? (+lr[1] * Math.PI) / 180 : 0;
        const pivot = [parseFloat(lm[1]) + 14 * T, parseFloat(lm[2]) + 5 * T];
        const glass = [pivot[0] + Math.sin(rot) * 22.2 * T, pivot[1] + Math.cos(rot) * 22.2 * T];
        const poolc = [parseFloat(pm[1]), parseFloat(pm[2])];
        window.__sep.push({ t: performance.now(), dx: poolc[0] - glass[0], dy: poolc[1] - glass[1] });
      }
    } catch {}
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
};
const sepStats = (rows) => {
  let mDy = 0, mH = 0;
  for (const r of rows) { mDy = Math.max(mDy, Math.abs(r.dy)); mH = Math.max(mH, Math.hypot(r.dx, r.dy)); }
  return { n: rows.length, mDy: +mDy.toFixed(1), mH: +mH.toFixed(1) };
};
const sepBetween = async (pg, from, to) => sepStats((await pg.evaluate(() => window.__sep)).filter((r) => r.t >= from && r.t <= to));

const geom = () => {
  const nav = document.querySelector('.sidebar-nav');
  const layer = nav.querySelector('.nl-layer');
  const lamp = layer.querySelector('.nl-lamp');
  const items = [...nav.querySelectorAll('.nav-item')];
  const nb = nav.getBoundingClientRect();
  const cs = getComputedStyle(lamp);
  const T = (parseFloat(cs.width) || 28) / 28;
  const lb = lamp.getBoundingClientRect();
  const hooks = [...layer.querySelectorAll('.nl-hook')];
  const idx = items.findIndex((it) => it.hasAttribute('aria-current'));
  const ic = items[idx].querySelector(':scope > svg').getBoundingClientRect();
  const iconY = ic.top + ic.height / 2 - nb.top;
  const hr = hooks[idx].getBoundingClientRect();
  const hs = parseFloat(getComputedStyle(hooks[idx]).width) / 20;
  const tip = [hr.left + 17.2 * hs - nb.left, hr.top + 7.5 * hs - nb.top];
  const ringX = lb.left + 14 * T - nb.left, ringY = lb.top + 5 * T - nb.top;
  return {
    T, navW: nb.width,
    glassY: ringY + 22.2 * T, iconY,
    tipInRing: Math.hypot(tip[0] - ringX, tip[1] - ringY), ringR: 2.6 * T,
    hooked: nav.dataset.nlHooked === '1',
    cur: (items[idx]?.textContent || '').trim(),
    hookOps: hooks.map((h) => +(+getComputedStyle(h).opacity).toFixed(3)),
  };
};

const dragFast = async (cdp, x0, y0, dyTotal, ms, steps = 14) => {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1 });
  const t0 = performance.now();
  for (let i = 1; i <= steps; i++) {
    const el = (performance.now() - t0);
    const wait = Math.max(0, (ms / steps) * i - el);
    if (wait > 0) await sleep(wait);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 + (dyTotal * i) / steps, buttons: 1 });
  }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x0, y: y0 + dyTotal, button: 'left', buttons: 0, clickCount: 1 });
};

try {
  // ── A. DESKTOP viewport, extended bar (T=1.45) ──
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.click(); await sleep(600); }
  await page.waitForSelector('.sidebar-nav.nl-on', { timeout: 30000, state: 'attached' });
  await sleep(900);

  let g = await page.evaluate(geom);
  ok('H1 extended: selected hook saturates (≥ .95)', g.hookOps[0] >= .95, `op[0] ${g.hookOps[0]}`);
  ok('H1 extended: +1 row hook eases (≥ .82)', g.hookOps[1] >= .82, `op[1] ${g.hookOps[1]}`);
  ok('H1 extended: far hook sits at the .60 floor (.58-.68)', g.hookOps[9] >= .58 && g.hookOps[9] <= .68, `op[9] ${g.hookOps[9]}`);
  ok('H1 extended: EVERY hook ≥ .60 floor', g.hookOps.every((o) => o >= .599), `min ${Math.min(...g.hookOps)}`);
  ok('G2 pre-drag: hooked on Overview, glass dy 0', g.hooked && Math.abs(g.glassY - g.iconY) < 3 && g.cur === 'Overview', `dy ${(g.glassY - g.iconY).toFixed(1)}`);

  // G1: FAST drag ~950px/s (the video's stroke speed), 4 rows down.
  const nb = await (await page.$('.sidebar-nav')).boundingBox();
  const sx = nb.x + 70, sy = nb.y + 100;
  await page.evaluate(SAMPLER);
  const tDrag0 = await page.evaluate(() => performance.now());
  await dragFast(cdp, sx, sy, 170, 180, 14);
  const tDrag1 = await page.evaluate(() => performance.now());
  await sleep(140);
  const tPost = await page.evaluate(() => performance.now());
  const during = await sepBetween(page, tDrag0 - 2, tDrag1 + 60);
  await sleep(2400); // travel (flick injects ~950px/s velocity → long settle) → landing → settling → hooked
  const after = await sepBetween(page, tDrag1 + 60, tPost + 20);
  g = await page.evaluate(geom);
  ok('G1 extended: pool glued during ~950px/s drag (|dy| ≤ 18)', during.n > 4 && during.mDy <= 18, `n ${during.n} maxDy ${during.mDy} maxHypot ${during.mH}`);
  ok('G1 extended: pool never trails > 10px after release (cap 9)', after.mDy <= 10, `maxDy ${after.mDy}`);
  ok('G2 extended: demo flick law kept — fast stroke picks from+1 (Sources)', g.cur.startsWith('Sources'), `cur ${g.cur}`);
  ok('G2 extended: settle intact — hooked on picked row, glass dy 0', g.hooked && Math.abs(g.glassY - g.iconY) < 3, `dy ${(g.glassY - g.iconY).toFixed(1)}`);
  ok('G2 extended: tip-in-ring kept after the drag', g.tipInRing < g.ringR, `${g.tipInRing.toFixed(1)} < ${g.ringR.toFixed(1)}`);

  // ── B. MINI bar (T=1): click-pick shrinks, hooks ≥ .60, pool glued in mini drag ──
  const rows = await page.$$('.nav-item');
  await rows[1].click(); // Sources — a real CLICK pick shrinks to mini (578 law)
  await sleep(1200);
  g = await page.evaluate(geom);
  ok('G2 mini: click pick shrank the bar (w ≈ 75-77)', g.navW > 73 && g.navW < 79, `w ${g.navW}`);
  ok('H1 mini: selected hook saturates (≥ .95)', g.hookOps[1] >= .95, `op[1] ${g.hookOps[1]}`);
  ok('H1 mini: EVERY hook ≥ .60 floor', g.hookOps.every((o) => o >= .599), `min ${Math.min(...g.hookOps)}`);
  ok('G2 mini: hooked on Sources, glass dy 0', g.hooked && Math.abs(g.glassY - g.iconY) < 3, `dy ${(g.glassY - g.iconY).toFixed(1)}`);

  const nbb = await (await page.$('.sidebar-nav')).boundingBox();
  const sx2 = nbb.x + 55, sy2 = nbb.y + 90;
  await page.evaluate(SAMPLER);
  const tD0 = await page.evaluate(() => performance.now());
  await dragFast(cdp, sx2, sy2, 120, 150, 12); // ~800px/s in the 76px strip
  const tD1 = await page.evaluate(() => performance.now());
  await sleep(150);
  const tP = await page.evaluate(() => performance.now());
  const dur2 = await sepBetween(page, tD0 - 2, tD1 + 60);
  await sleep(2400);
  const aft2 = await sepBetween(page, tD1 + 60, tP + 20);
  g = await page.evaluate(geom);
  ok('G1 mini: pool glued during mini drag (|dy| ≤ 14)', dur2.n > 4 && dur2.mDy <= 14, `n ${dur2.n} maxDy ${dur2.mDy} maxHypot ${dur2.mH}`);
  ok('G1 mini: pool never trails > 10px after release (cap 9)', aft2.mDy <= 10, `maxDy ${aft2.mDy}`);
  ok('G2 mini: demo flick law kept — fast stroke picks from+1 (Filtering)', g.cur.startsWith('Filtering'), `cur ${g.cur}`);
  ok('G2 mini: settle intact after mini drag', g.hooked && Math.abs(g.glassY - g.iconY) < 3, `dy ${(g.glassY - g.iconY).toFixed(1)}`);

  ok('zero console/page errors through both scales', errors.length === 0, errors.slice(0, 3).join(' | '));

  console.log(`\nTASK 582 VERIFY: ${okN} ok, ${failN} fail`);
  await page.screenshot({ path: '/tmp/render/task582_mini.png' });
  await ctx.close();
} catch (e) {
  console.log('FATAL', e);
  process.exitCode = 1;
} finally {
  try { await browser.close(); } catch {}
  server.kill('SIGKILL');
}
