// src/utils/MlbSolverWatch.js
//
// Task 260 — MLB SOLVER WATCH: the automated headless-CF-solver DECISION
// LOOP for the movielinkbd family's Cloudflare managed challenge (Task 259
// verdict: the one wall that could theoretically fall).
//
// WHAT IT DECIDES (per tick):
//   1. PROBE the family (the addon's own transport class) → OPEN /
//      OPEN_NO_ROWS / CHALLENGE(managed-auto|interactive) / BLOCKED / DOWN.
//   2. CHALLENGE + solver enabled (MLB_SOLVER=1) + playwright importable +
//      memory under the cacheKeeper ceiling → run the technique ladder
//      (headless-shell → new-headless → headed/Xvfb) ON THIS DYNÓ. A solve
//      is only ever useful HERE: cf_clearance is bound to the solving IP +
//      UA (Task 260 measurements: every technique fails on datacenter egress
//      today — the loop exists for the day Render's IP pool yields a dyno
//      with better reputation, or the family relaxes the challenge).
//   3. SOLVED → out-of-browser VERIFY (plain got-scraping + clearance + same
//      UA must answer 200 with real rows) → write the bundle to
//      MLB_CLEARANCE_FILE. The addon's movielinkbd fetches pick it up via
//      src/nuvio/mlbClearance.cjs on the next request.
//
// HARD SAFETY RULES (EgressWatch/cacheKeeper discipline — never degrade a
// request):
//   1. ADDITIVE ONLY — probes are standalone got-scraping GETs; nothing on
//      user paths is touched. The solver runs ONLY in the background tick.
//   2. OFF BY DEFAULT — without MLB_SOLVER_WATCH=1 the module never starts
//      (zero timers, zero cost). The reader half (mlbClearance.cjs) is also
//      inert without MLB_CLEARANCE_FILE.
//   3. GENTLE CADENCE — one probe tick per 30min (env override), solve
//      attempts at most once per tick and NEVER when memory is tight.
//   4. NON-OVERLAPPING — a tick is skipped if the previous one still runs.
//   5. BOUNDED TELEMETRY — last 20 tick verdicts in memory; read-only via
//      /debug/mlbwatch.
//   6. NO BOOT RACE — first tick 60s after start; timer .unref()'d so it
//      never holds the process open.
//   7. PLAYWRIGHT IS OPTIONAL — imported dynamically inside the attempt;
//      its absence (the Render default build) degrades to probe-only
//      verdicts, never an error.

import { writeFileSync, statSync } from 'fs';

// Task 261: env is read LAZILY (function calls at start/get time), NOT at
// module load — ESM static imports evaluate before index.js's body, so the
// .env.defaults loader (src/index.js) runs AFTER this module's top-level
// code. Constants captured at load time would freeze pre-loader values and
// the committed repo defaults would never apply.
const flagOn = (k) => process.env[k] === '1';
const probeMs = () => Math.max(60_000, parseInt(process.env.MLB_SOLVER_WATCH_MS, 10) || 30 * 60_000);
const firstDelayMs = () => Math.max(10_000, parseInt(process.env.MLB_SOLVER_FIRST_MS, 10) || 60_000);
const isEnabled = () => flagOn('MLB_SOLVER_WATCH');
const solveEnabled = () => flagOn('MLB_SOLVER');
const bundlePath = () => process.env.MLB_CLEARANCE_FILE || '/tmp/mlb_clearance.json';
const MEMORY_CEILING_MB = 440; // cacheKeeper parity
const MAX_TICKS_KEPT = 20;

const CANDIDATES = [
  'https://4njk4c.movielinkbd.pw',
  'https://w23gdv.movielinkbd.pw',
  'https://vpha33.movielinkbd.pw',
  'https://7wjhad.movielinkbd.pw',
];
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

const state = {
  started: false,
  startedAt: 0,
  running: false,
  timer: null,
  ticks: [],           // last N verdicts
  stats: { ticks: 0, solveAttempts: 0, solved: 0, bundleWrites: 0 },
};

function log(...a) { console.log('[mlbSolverWatch]', ...a); }

function isChallengeBody(s) {
  if (!s) return false;
  return (
    s.includes('_cf_chl_opt') || s.includes('challenges.cloudflare.com') ||
    s.includes('cf-chl-bypass') || s.includes('cf_chl_prog') ||
    s.includes('Just a moment') || s.includes('Verifying you are human') ||
    (s.includes('cloudflare') && s.includes('enable JavaScript and cookies'))
  );
}

async function probeFamily() {
  const { gotScraping } = await import('got-scraping');
  for (const base of CANDIDATES) {
    try {
      const r = await gotScraping({
        url: `${base}/search?q=Inception`,
        headers: { 'user-agent': SHORT_UA, accept: 'text/html,*/*;q=0.8' },
        timeout: { request: 15000 }, throwHttpErrors: false, followRedirect: false,
        headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      });
      const b = String(r.body || '');
      const rows = (b.match(/mKs_/g) || []).length;
      if (r.statusCode === 200 && rows > 0) return { verdict: 'OPEN', base, rows };
      if (r.statusCode === 403 && isChallengeBody(b)) {
        return { verdict: 'CHALLENGE', base, kind: /class="[^"]*cf-turnstile/.test(b) ? 'interactive-turnstile' : 'managed-auto' };
      }
      if (r.statusCode === 403) return { verdict: 'BLOCKED', base };
      if (r.statusCode === 200) return { verdict: 'OPEN_NO_ROWS', base };
      return { verdict: 'DOWN', base, status: r.statusCode };
    } catch (e) {
      if (e && /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/i.test(String(e.message || e))) continue;
      return { verdict: 'DOWN', base, error: String(e.message || e).slice(0, 60) };
    }
  }
  return { verdict: 'DOWN', base: null };
}

async function egressIp() {
  try {
    const r = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(8000) });
    return (await r.json()).ip || null;
  } catch { return null; }
}

async function attemptSolve(base) {
  state.stats.solveAttempts++;
  let pw;
  try { pw = await import('playwright'); } catch { return { verdict: 'SOLVER_UNAVAILABLE', reason: 'playwright not in this build (default Render)' }; }
  const modes = ['headless', 'new-headless', 'xvfb'];
  const FULL_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const BUDGET = 90 * 1000;
  const { execFile } = await import('child_process');
  for (const mode of modes) {
    let browser = null;
    let xvfb = null;
    let displaySaved;
    try {
      if (mode === 'xvfb') {
        const disp = ':9' + Math.floor(Math.random() * 80 + 10);
        await new Promise((resolve, reject) => {
          xvfb = execFile('Xvfb', [disp, '-screen', '0', '1366x900x24'], { stdio: 'ignore' });
          xvfb.on('error', reject);
          setTimeout(resolve, 1200);
        }).catch(() => {});
        displaySaved = process.env.DISPLAY;
        process.env.DISPLAY = disp;
        browser = await pw.chromium.launch({ headless: false, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-blink-features=AutomationControlled', '--window-size=1366,900'] });
      } else if (mode === 'new-headless') {
        browser = await pw.chromium.launch({ headless: true, channel: 'chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-blink-features=AutomationControlled'] });
      } else {
        browser = await pw.chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-blink-features=AutomationControlled'] });
      }
      const ctx = await browser.newContext({ userAgent: FULL_UA, locale: 'en-US', viewport: { width: 1366, height: 900 }, extraHTTPHeaders: { 'accept-language': 'en-US,en;q=0.9' } });
      await ctx.addInitScript(() => { try { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); } catch { /* */ } });
      const page = await ctx.newPage();
      const t0 = Date.now();
      await page.goto(`${base}/search?q=Inception`, { waitUntil: 'domcontentloaded', timeout: 40000 });
      while (Date.now() - t0 < BUDGET) {
        const cookies = await ctx.cookies();
        const clr = cookies.find(c => c.name === 'cf_clearance');
        let title = '';
        try { title = await page.title(); } catch { /* */ }
        if (clr && !/just a moment/i.test(title)) {
          return { verdict: 'SOLVED', mode, cookie: `cf_clearance=${clr.value}`, ua: FULL_UA, ms: Date.now() - t0 };
        }
        await new Promise(r => setTimeout(r, 2000));
      }
    } catch (e) {
      if (mode === modes[modes.length - 1]) return { verdict: 'SOLVER_ERROR', mode, reason: String(e.message || e).slice(0, 90) };
    } finally {
      if (browser) { try { await browser.close(); } catch { /* */ } }
      if (xvfb) { try { xvfb.kill(); } catch { /* */ } }
      if (mode === 'xvfb') {
        if (displaySaved === undefined) delete process.env.DISPLAY; else process.env.DISPLAY = displaySaved;
      }
    }
  }
  return { verdict: 'CHALLENGE_UNSOLVED', reason: 'ladder exhausted — datacenter-IP reputation class' };
}

async function verifyClearance(base, cookie, ua) {
  const { gotScraping } = await import('got-scraping');
  try {
    const r = await gotScraping({
      url: `${base}/search?q=Inception`,
      headers: { 'user-agent': ua, accept: 'text/html,*/*;q=0.8', cookie },
      timeout: { request: 15000 }, throwHttpErrors: false, followRedirect: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    const b = String(r.body || '');
    const rows = (b.match(/mKs_/g) || []).length;
    return { ok: r.statusCode === 200 && rows > 0 && !isChallengeBody(b), status: r.statusCode, rows };
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 60) };
  }
}

async function tick() {
  if (state.running) return;
  state.running = true;
  const t0 = Date.now();
  try {
    const probe1 = await probeFamily();
    const entry = { at: new Date().toISOString(), probe: probe1.verdict, base: probe1.base || null, kind: probe1.kind || null, decision: '', ms: 0 };
    const memMb = process.memoryUsage().rss / 1024 / 1024;

    if (probe1.verdict === 'CHALLENGE' && probe1.kind === 'managed-auto') {
      if (!solveEnabled()) {
        entry.decision = 'watch-only (set MLB_SOLVER=1 to allow on-dyno solve attempts)';
      } else if (memMb > MEMORY_CEILING_MB) {
        entry.decision = `solver skipped — rss ${Math.round(memMb)}MB over ${MEMORY_CEILING_MB}MB ceiling`;
      } else {
        const sol = await attemptSolve(probe1.base);
        entry.solve = sol.verdict;
        entry.solveMode = sol.mode || null;
        if (sol.verdict === 'SOLVED') {
          state.stats.solved++;
          const ver = await verifyClearance(probe1.base, sol.cookie, sol.ua);
          entry.verify = ver.ok ? `ok rows=${ver.rows}` : `failed (${ver.status || ver.error})`;
          if (ver.ok) {
            const ip = await egressIp();
            try {
              const outPath = bundlePath();
              writeFileSync(outPath, JSON.stringify({
                base: probe1.base, cookie: sol.cookie, ua: sol.ua, egressIp: ip, solvedAt: entry.at, ttlMin: 45,
              }, null, 2));
              state.stats.bundleWrites++;
              entry.decision = `CLEARED — bundle written to ${outPath}`;
            } catch (e) {
              entry.decision = `solve ok but bundle write failed: ${String(e.message || e).slice(0, 60)}`;
            }
          } else {
            entry.decision = 'SOLVED_BUT_UNVERIFIED — clearance did not carry to plain fetch';
          }
        } else {
          entry.decision = `solve failed (${sol.verdict}) — ${sol.reason || ''}`;
        }
      }
    } else if (probe1.verdict === 'OPEN') {
      entry.decision = 'no action — family open';
    } else if (probe1.verdict === 'CHALLENGE') {
      entry.decision = `no action — ${probe1.kind} (interactive widgets are not solvable headless)`;
    } else {
      entry.decision = `no action — ${probe1.verdict}`;
    }
    entry.ms = Date.now() - t0;
    state.ticks.push(entry);
    if (state.ticks.length > MAX_TICKS_KEPT) state.ticks.shift();
    state.stats.ticks++;
    log(entry.decision);
  } catch (e) {
    log('tick error:', e?.message || e);
  } finally {
    state.running = false;
  }
}

export function startMlbSolverWatch() {
  if (!isEnabled() || state.started) return;
  state.started = true;
  state.startedAt = Date.now();
  log(`started — probe every ${probeMs() / 1000}s${solveEnabled() ? ', SOLVE ENABLED (on-dyno chromium attempts allowed)' : ', watch-only (MLB_SOLVER unset)'}; bundle → ${bundlePath()}; first tick in ${firstDelayMs() / 1000}s`);
  state.timer = setTimeout(() => {
    tick();
    state.timer = setInterval(tick, probeMs());
    if (state.timer.unref) state.timer.unref();
  }, firstDelayMs());
  if (state.timer.unref) state.timer.unref();
}

export function getMlbSolverWatchInfo() {
  if (!isEnabled()) return { enabled: false };
  const bp = bundlePath();
  return {
    enabled: true,
    solveEnabled: solveEnabled(),
    startedAt: state.startedAt ? new Date(state.startedAt).toISOString() : null,
    bundlePath: bp,
    bundlePresent: (() => { try { return !!statSync(bp); } catch { return false; } })(),
    stats: { ...state.stats },
    ticks: state.ticks,
  };
}
