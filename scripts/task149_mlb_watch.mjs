// Task 149 — movielinkbd recovery watcher.
//
// Context (Task 148/148-fix): the movielinkbd mirror family is alive
// (rotating subdomains 302-redirect the root to the CURRENT subdomain —
// the addon now follows that automatically via resolveMirrorOrigin) but the
// site's own text-search service answers 503 family-wide. The addon ships
// honest zeros until it recovers. User ordered: "keep watching movielinkbd's
// search backend for recovery."
//
// What this script does per cycle:
//   1. DIRECT probes — for every mirror candidate: GET {base}/search?q=Inception
//      with the page-fetch UA (the source's own truncated-UA rule). Reports
//      status / redirect target / latency / whether real result rows
//      (/movie|/series|/anime|/drama /mKs_ paths) came back.
//      - .pw family: plain fetch (not CF-gated)
//      - .li/.one:   got-scraping helper (CF-gated)
//   2. ADDON probe — prod /debug/source/movielinkbd (Inception): count>0
//      means end-to-end recovery through the real shipping code path.
//   3. Verdict RECOVERED / STILL_DOWN; appends to
//      scripts/task149_mlb_watch.json (bounded history) and prints a summary.
//
// Usage:
//   node scripts/task149_mlb_watch.mjs              # single cycle
//   node scripts/task149_mlb_watch.mjs --watch N    # N cycles, 5 min apart
// Exit code: 0 = recovered, 1 = still down, 2 = probe error.

import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { httpGet } = require('../src/nuvio/got_scraping_helper.cjs');

const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'task149_mlb_watch.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

const CANDIDATES = [
  { base: 'https://w23gdv.movielinkbd.pw', cf: false },
  { base: 'https://vpha33.movielinkbd.pw', cf: false },
  { base: 'https://7wjhad.movielinkbd.pw', cf: false },
  { base: 'https://4njk4c.movielinkbd.pw', cf: false }, // Task 182: current rotation target (search 200 + real rows)
  { base: 'https://ssged4.movielinkbd.li', cf: true },
  { base: 'https://movielinkbd.one', cf: true },
];

const RESULT_RE = /href="(\/(?:movie|series|anime|drama)\/mKs_[^"#?]+)"/;

function fetchDirect(url, timeoutMs = 15000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  return fetch(url, {
    headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml' },
    redirect: 'manual',
    signal: ctl.signal,
  }).finally(() => clearTimeout(t));
}

async function probeMirror(cand) {
  const t0 = Date.now();
  const entry = { base: cand.base, cf: cand.cf };
  try {
    if (cand.cf) {
      const r = await httpGet(`${cand.base}/search?q=Inception`, { headers: { 'User-Agent': UA }, timeout: 20000, onlyBody: false });
      entry.status = r?.statusCode ?? null;
      entry.ms = Date.now() - t0;
      entry.rows = r?.body ? RESULT_RE.test(String(r.body)) : false;
    } else {
      const res = await fetchDirect(`${cand.base}/search?q=Inception`);
      entry.status = res.status;
      const loc = res.headers.get('location');
      if (loc) entry.redirect = loc;
      entry.ms = Date.now() - t0;
      if (res.status === 200) {
        const body = await res.text();
        entry.rows = RESULT_RE.test(body);
        entry.bytes = body.length;
      }
    }
  } catch (e) {
    entry.error = String(e?.cause?.code || e?.name || e.message || e).slice(0, 80);
    entry.ms = Date.now() - t0;
  }
  return entry;
}

async function probeAddon() {
  const t0 = Date.now();
  try {
    const res = await fetch(`${PROD}/debug/source/movielinkbd?type=movie&id=tt1375666`, { signal: AbortSignal.timeout(120000) });
    const d = await res.json();
    const searchLog = (d.logs || []).find((l) => /search error|no search results|Found \d+ search result/i.test(l)) || '';
    return { count: d.count ?? null, ms: d.durationMs ?? (Date.now() - t0), error: (d.error || '').slice(0, 120) || null, log: String(searchLog).slice(0, 160) };
  } catch (e) {
    return { count: null, ms: Date.now() - t0, error: String(e.message || e).slice(0, 120), log: '' };
  }
}

function judge(direct, addon) {
  const searchUp = direct.some((d) => d.status === 200 && d.rows === true);
  const addonDelivers = typeof addon.count === 'number' && addon.count > 0;
  if (addonDelivers) return 'RECOVERED_END_TO_END';
  if (searchUp) return 'SEARCH_RECOVERED_ADDON_PENDING';
  return 'STILL_DOWN';
}

async function cycle(n) {
  console.log(`\n===== movielinkbd watch cycle ${n} @ ${new Date().toISOString()} =====`);
  const direct = [];
  for (const cand of CANDIDATES) {
    const e = await probeMirror(cand);
    direct.push(e);
    console.log(`  direct ${e.base} → status=${e.status}${e.redirect ? ` redirect=${e.redirect}` : ''} rows=${e.rows === true ? 'YES' : e.rows === false ? 'no' : '?'} ${e.error ? `err=${e.error}` : ''} (${e.ms}ms)`);
  }
  const addon = await probeAddon();
  console.log(`  addon  /debug/source/movielinkbd → count=${addon.count} ${addon.error ? `err=${addon.error}` : ''} ${addon.log ? `[${addon.log}]` : ''} (${addon.ms}ms)`);
  const verdict = judge(direct, addon);
  console.log(`  VERDICT: ${verdict}`);

  let hist = { startedAt: new Date().toISOString(), cycles: [] };
  if (existsSync(OUT)) {
    try {
      const prev = JSON.parse(readFileSync(OUT, 'utf8'));
      if (prev && Array.isArray(prev.cycles)) hist = prev;
    } catch {}
  }
  hist.cycles.push({ at: new Date().toISOString(), verdict, direct, addon });
  // Bound the history: keep the last 200 cycles.
  if (hist.cycles.length > 200) hist.cycles = hist.cycles.slice(-200);
  const recoveredIdx = hist.cycles.findIndex((c) => c.verdict !== 'STILL_DOWN');
  hist.firstRecoveryAt = recoveredIdx >= 0 ? hist.cycles[recoveredIdx].at : null;
  writeFileSync(OUT, JSON.stringify(hist, null, 2));
  return verdict;
}

const arg = process.argv[2];
const n = Number(process.argv[3] || 1);
if (arg === '--watch' && Number.isFinite(n) && n > 0) {
  for (let i = 1; i <= n; i++) {
    const v = await cycle(i);
    if (v !== 'STILL_DOWN') { console.log('Recovery detected — watch stopped.'); process.exit(0); }
    if (i < n) await new Promise((r) => setTimeout(r, 5 * 60 * 1000));
  }
  process.exit(1);
} else {
  const v = await cycle(1);
  process.exit(v === 'STILL_DOWN' ? 1 : 0);
}
