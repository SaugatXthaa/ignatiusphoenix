#!/usr/bin/env node
// Task 260 — movielinkbd headless-CF-solver DECISION CYCLE (v2, measured)
//
// CLASSIFICATION (Task 259 recon + Task 260 measured): the movielinkbd family
// serves a CF MANAGED-AUTO challenge — `_cf_chl_opt` +
// `challenge-platform/h/g/orchestrate/chl_page/v1` + an INVISIBLE turnstile
// api.js (render=empty). NOT an interactive widget: no `cf-turnstile` div /
// data-sitekey anywhere. (Doubt-driven correction: the v1 "interactive"
// verdict false-positived on the challenge's own <script src>; the div check
// is the honest test.)
//
// TECHNIQUE LADDER (all measured 2026-10-13, sandbox egress 47.57.232.x):
//   1. got-scraping chrome TLS          → 403 challenge (Task 258 arsenal)
//   2. chromium headless-shell          → challenge never clears
//   3. chromium NEW headless (channel)  → challenge never clears
//   4. chromium HEADED under Xvfb       → challenge never clears
//   → the edge's risk scoring rejects the DATACENTER IP itself; automated
//     browsers are a solved problem for CF. cf_clearance issuance on this
//     egress class is not happening today.
//
// WHY THE CYCLE STILL RUNS (the user's order: automated decision cycle):
//   a. RECOVERY WATCH — the moment the family relaxes (weather, lower
//      security level, new TLD), the cycle flips to CLEARED/OPEN on its own
//      and the addon serves natively. No human polling.
//   b. ON-DYNO SOLVE WINDOW — cf_clearance is IP-bound: a solve only helps
//      when minted on the ADDON'S egress. Render rotates dyno IPs; a future
//      dyno IP with better reputation can pass. The cycle decides per
//      attempt and records — `--watch` on the dyno (same IP as the addon)
//      is the deployment shape.
//   c. INGESTION PATH — a verified bundle feeds the addon's flag-gated
//      reader (MLB_CLEARANCE_FILE, src/nuvio/mlbClearance.cjs).
//
// Modes:
//   node task260_mlb_solver_cycle.mjs                    # one full cycle
//   node task260_mlb_solver_cycle.mjs --probe-only       # classifier only
//   node task260_mlb_solver_cycle.mjs --write <path>     # emit bundle on success
//   node task260_mlb_solver_cycle.mjs --watch N          # N cycles, 20-min gaps
//   env MLB_SOLVER_TECHNIQUE=headless|xvfb|auto          # default auto (ladder)
import { gotScraping } from 'got-scraping';
import fs from 'fs';
import { execFile } from 'child_process';

const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const FULL_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CANDIDATES = [
  'https://4njk4c.movielinkbd.pw',
  'https://w23gdv.movielinkbd.pw',
  'https://vpha33.movielinkbd.pw',
  'https://7wjhad.movielinkbd.pw',
];
const HISTORY_PATH = '/home/z/my-project/phoenix-analysis/scripts/task260_mlb_cycle.json';
const MAX_HISTORY = 200;
const SOLVE_BUDGET_MS = 90 * 1000;

const argv = process.argv.slice(2);
const argOf = (k) => { const i = argv.indexOf(k); return i > -1 && argv[i + 1] ? argv[i + 1] : null; };
const PROBE_ONLY = argv.includes('--probe-only');
const WRITE_PATH = argOf('--write');
const WATCH_N = Number(argOf('--watch') || 0);
const TECHNIQUE = process.env.MLB_SOLVER_TECHNIQUE || 'auto';

function isChallengeBody(s) {
  if (!s) return false;
  return (
    s.includes('_cf_chl_opt') || s.includes('challenges.cloudflare.com') ||
    s.includes('cf-chl-bypass') || s.includes('cf_chl_prog') ||
    s.includes('Just a moment') || s.includes('Verifying you are human') ||
    s.includes('Checking if the site connection is secure') ||
    s.includes('Attention Required! | Cloudflare') ||
    (s.includes('cloudflare') && s.includes('enable JavaScript and cookies'))
  );
}

async function egressIp() {
  try {
    const r = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(8000) });
    return (await r.json()).ip || 'unknown';
  } catch { return 'unknown'; }
}

// ── PHASE 1: PROBE / CLASSIFY ───────────────────────────────────────────────
async function probe() {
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
      if (r.statusCode === 200 && rows > 0) return { verdict: 'OPEN', base, rows, status: r.statusCode };
      if (r.statusCode === 403 && isChallengeBody(b)) {
        return {
          verdict: 'CHALLENGE', base, status: 403,
          kind: /class="[^"]*cf-turnstile/.test(b) ? 'interactive-turnstile' : 'managed-auto',
        };
      }
      if (r.statusCode === 403) return { verdict: 'BLOCKED', base, status: 403 };
      if (r.statusCode === 200) return { verdict: 'OPEN_NO_ROWS', base, rows: 0, status: 200 };
      return { verdict: 'DOWN', base, status: r.statusCode };
    } catch (e) {
      if (e && /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/i.test(String(e.message || e))) continue;
      return { verdict: 'DOWN', base, error: String(e.message || e).slice(0, 80) };
    }
  }
  return { verdict: 'DOWN', base: null };
}

// ── PHASE 2: SOLVE (technique ladder) ───────────────────────────────────────
async function attemptOnce(pw, url, mode) {
  let browser;
  const launchArgs = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-blink-features=AutomationControlled'];
  try {
    if (mode === 'xvfb') {
      browser = await pw.chromium.launch({ headless: false, args: [...launchArgs, '--window-size=1366,900'] });
    } else if (mode === 'new-headless') {
      browser = await pw.chromium.launch({ headless: true, channel: 'chromium', args: launchArgs });
    } else {
      browser = await pw.chromium.launch({ headless: true, args: launchArgs });
    }
    const ctx = await browser.newContext({
      userAgent: FULL_UA, locale: 'en-US', viewport: { width: 1366, height: 900 },
      extraHTTPHeaders: { 'accept-language': 'en-US,en;q=0.9' },
    });
    await ctx.addInitScript(() => { try { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); } catch { /* */ } });
    const page = await ctx.newPage();
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 40000 });
    while (Date.now() - t0 < SOLVE_BUDGET_MS) {
      const cookies = await ctx.cookies();
      const clr = cookies.find(c => c.name === 'cf_clearance');
      let title = '';
      try { title = await page.title(); } catch { /* */ }
      if (clr && !/just a moment/i.test(title)) {
        return { verdict: 'SOLVED', cookie: `cf_clearance=${clr.value}`, ua: FULL_UA, ms: Date.now() - t0, mode };
      }
      await new Promise(r => setTimeout(r, 2000));
    }
    return { verdict: 'CHALLENGE_UNSOLVED', mode, reason: 'challenge did not clear in budget' };
  } catch (e) {
    return { verdict: 'SOLVER_ERROR', mode, reason: String(e.message || e).slice(0, 100) };
  } finally {
    if (browser) { try { await browser.close(); } catch { /* */ } }
  }
}

async function solve(url) {
  let pw;
  try { pw = await import('playwright'); } catch { return { verdict: 'SOLVER_UNAVAILABLE', reason: 'playwright not importable' }; }
  const ladder = TECHNIQUE === 'auto'
    ? ['headless', 'new-headless', 'xvfb']
    : [TECHNIQUE];
  for (const mode of ladder) {
    if (mode === 'xvfb') {
      // headed needs a display; start a private Xvfb per attempt (no xauth dep)
      const xdisp = ':9' + Math.floor(Math.random() * 80 + 10);
      const xvfb = execFile('Xvfb', [xdisp, '-screen', '0', '1366x900x24'], { stdio: 'ignore' });
      await new Promise(r => setTimeout(r, 1200));
      try {
        const saved = process.env.DISPLAY;
        process.env.DISPLAY = xdisp;
        const res = await attemptOnce(pw, url, mode);
        if (saved === undefined) delete process.env.DISPLAY; else process.env.DISPLAY = saved;
        if (res.verdict === 'SOLVED') return res;
      } finally {
        try { xvfb.kill(); } catch { /* */ }
      }
    } else {
      const res = await attemptOnce(pw, url, mode);
      if (res.verdict === 'SOLVED') return res;
    }
  }
  return { verdict: 'CHALLENGE_UNSOLVED', reason: `all techniques exhausted (${ladder.join(' → ')}) — datacenter-IP reputation class`, modes: ladder };
}

// ── PHASE 3: VERIFY (out-of-browser, same egress) ───────────────────────────
async function verify(base, cookie, ua) {
  try {
    const r = await gotScraping({
      url: `${base}/search?q=Inception`,
      headers: { 'user-agent': ua, accept: 'text/html,*/*;q=0.8', cookie },
      timeout: { request: 15000 }, throwHttpErrors: false, followRedirect: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    const b = String(r.body || '');
    const rows = (b.match(/mKs_/g) || []).length;
    if (r.statusCode === 200 && rows > 0 && !isChallengeBody(b)) return { ok: true, rows, status: r.statusCode };
    return { ok: false, status: r.statusCode, rows, challenge: isChallengeBody(b) };
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 80) };
  }
}

// ── one full decision cycle ─────────────────────────────────────────────────
async function runCycle() {
  const t0 = Date.now();
  const ip = await egressIp();
  const probe1 = await probe();
  const out = { at: new Date().toISOString(), egressIp: ip, probe: probe1 };

  if (probe1.verdict === 'OPEN') {
    out.decision = 'NO_ACTION — family open, addon serves it natively';
  } else if (probe1.verdict === 'BLOCKED' || probe1.verdict === 'DOWN') {
    out.decision = 'NO_ACTION — IP-block/down not solvable client-side';
  } else if (probe1.verdict === 'OPEN_NO_ROWS') {
    out.decision = 'WATCH — origin answers but search layer down (Task 148 class)';
  } else if (probe1.verdict === 'CHALLENGE') {
    if (probe1.kind === 'interactive-turnstile') {
      out.decision = 'NO_ACTION — interactive Turnstile widget (solver cannot and must not fake it)';
    } else if (PROBE_ONLY) {
      out.decision = 'CHALLENGE(managed-auto) — probe-only mode, solver skipped';
    } else {
      console.log(`  managed-auto challenge on ${probe1.base} — running technique ladder…`);
      const sol = await solve(`${probe1.base}/search?q=Inception`);
      out.solve = sol;
      if (sol.verdict === 'SOLVED') {
        const ver = await verify(probe1.base, sol.cookie, sol.ua);
        out.verify = ver;
        if (ver.ok) {
          out.decision = 'CLEARED — verified cf_clearance bundle ready for ingestion';
          out.bundle = { base: probe1.base, cookie: sol.cookie, ua: sol.ua, egressIp: ip, solvedAt: out.at, ttlMin: 45 };
          if (WRITE_PATH) {
            fs.writeFileSync(WRITE_PATH, JSON.stringify(out.bundle, null, 2));
            console.log(`  bundle → ${WRITE_PATH}`);
          }
        } else {
          out.decision = 'SOLVED_BUT_UNVERIFIED — clearance did not carry to plain fetch';
        }
      } else {
        out.decision = `SOLVE_FAILED (${sol.verdict}) — ${sol.reason || ''}`;
      }
    }
  }
  out.ms = Date.now() - t0;
  return out;
}

function record(entry) {
  let hist = { cycles: [] };
  try { hist = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8')); } catch { /* fresh */ }
  hist.cycles = (hist.cycles || []).slice(-(MAX_HISTORY - 1));
  hist.cycles.push(entry);
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(hist, null, 2));
}

// ── main ────────────────────────────────────────────────────────────────────
for (let i = 1; i <= (WATCH_N || 1); i++) {
  console.log(`── cycle ${i}${WATCH_N ? `/${WATCH_N}` : ''} ──`);
  const entry = await runCycle();
  record(entry);
  console.log(JSON.stringify({
    probe: entry.probe.verdict, kind: entry.probe.kind, base: entry.probe.base,
    decision: entry.decision, solve: entry.solve ? entry.solve.verdict : undefined,
    verify: entry.verify ? (entry.verify.ok ? `OK rows=${entry.verify.rows}` : entry.verify) : undefined,
    ms: entry.ms,
  }, null, 2));
  if (WATCH_N && i < WATCH_N && entry.decision && !entry.decision.startsWith('CLEARED')) {
    await new Promise(r => setTimeout(r, 20 * 60 * 1000));
  }
}
process.exit(0);
