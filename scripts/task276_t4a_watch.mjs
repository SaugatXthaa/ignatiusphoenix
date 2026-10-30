// Task 276 — toonworld4all delivery watcher + stellar recovery/routing watcher.
//
// User order (Task 276): "watch toonworld4all's delivery for a few days like
// the movielinkbd watcher" (Task 149 pattern) — AND the stellar 4K fix needs
// an E2E prod proof, which is only possible once stellar's backend (currently
// Cloudflare-504ing its origin, measured 2026-10-15) recovers. One watcher,
// two subjects:
//
//   1. TOONWORLD4ALL — prod /debug/source/toonworld4all on animated-movie and
//      series candidate ids; verdict T4A_OK (count>0 on any candidate) /
//      T4A_ZERO (all candidates 0).
//   2. STELLAR — prod /debug/source/stellar (Inception, the Task-220 measured
//      id); verdict STELLAR_RECOVERED (count>0) with ROUTING verification:
//      post-Task-276 healthy cards must be DIRECT (url not /proxy) carrying
//      requestHeaders.Referer=https://stellar.gdn/; STELLAR_STILL_DOWN when 0
//      or timeout (the upstream 504 window).
//
// History appends to scripts/task276_watch.json (bounded 200 cycles).
// Usage:
//   node scripts/task276_t4a_watch.mjs              # single cycle
//   node scripts/task276_t4a_watch.mjs --watch N    # N cycles, 30 min apart
// Exit: 0 = both healthy/recovered, 1 = any subject down, 2 = probe error.

import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'task276_watch.json');

const T4A_MOVIE_IDS = ['tmdb:51485', 'tmdb:1022789', 'tmdb:1241982']; // Delhi Safari (live post measured), Inside Out 2, Moana 2
const T4A_SERIES_IDS = ['tmdb:45790:4:1', 'tmdb:91363:1:1']; // JoJo S4E1 (live post), Doraemon-class fallback
const STELLAR_ID = 'tmdb:27205'; // Inception — the Task-220 measured id

async function debugSource(sourceId, id, type, timeoutMs = 70000) {
  const url = `${PROD}/debug/source/${sourceId}?id=${encodeURIComponent(id)}&type=${type}`;
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json();
    return { ms: Date.now() - t0, status: r.status, ...j };
  } catch (e) {
    return { ms: Date.now() - t0, status: 0, error: e?.message || String(e), logs: [], count: 0, results: [] };
  }
}

function summarizeStellarResults(results) {
  const shape = { direct: 0, proxied: 0, withReferer: 0, tinyeagle: 0 };
  for (const r of (results || [])) {
    const u = String(r.url || '');
    if (u.includes('/proxy?')) shape.proxied++;
    else shape.direct++;
    if (r.requestHeaders?.Referer || r.headers?.Referer
      || r.behaviorHints?.proxyHeaders?.request?.Referer
      // /debug/source results carry the Task 276 direct-routing markers in
      // meta (nuvioReferer/nuvioOrigin + nuvioDirectWithHeaders), NOT in
      // requestHeaders (null there — the formatter fills the card later).
      || r.meta?.nuvioReferer || r.meta?.nuvioDirectWithHeaders) shape.withReferer++;
    if (u.includes('tinyeagle.top') || decodeURIComponent(u).includes('tinyeagle.top')) shape.tinyeagle++;
  }
  return shape;
}

async function probeT4A() {
  let best = { count: 0 };
  const attempts = [];
  for (const id of T4A_MOVIE_IDS) {
    const r = await debugSource('toonworld4all', id, 'movie', 55000);
    attempts.push({ id, count: r.count ?? 0, ms: r.ms, err: r.error || null });
    if ((r.count ?? 0) > best.count) best = { count: r.count, id, results: r.results || [] };
    if (best.count > 0) break; // healthy — stop burning probe budget
  }
  for (const id of T4A_SERIES_IDS) {
    const r = await debugSource('toonworld4all', id, 'series', 55000);
    attempts.push({ id, count: r.count ?? 0, ms: r.ms, err: r.error || null });
    if ((r.count ?? 0) > best.count) best = { count: r.count, id, results: r.results || [] };
    if (best.count > 0) break;
  }
  return { verdict: best.count > 0 ? 'T4A_OK' : 'T4A_ZERO', bestCount: best.count, bestId: best.id || null, attempts };
}

async function probeStellar() {
  const r = await debugSource('stellar', STELLAR_ID, 'movie', 70000);
  const shape = summarizeStellarResults(r.results);
  const recovered = (r.count ?? 0) > 0;
  const routingOk = recovered && shape.direct > 0 && shape.withReferer > 0 && shape.proxied === 0;
  return {
    verdict: recovered ? 'STELLAR_RECOVERED' : 'STELLAR_STILL_DOWN',
    count: r.count ?? 0,
    ms: r.ms,
    timedOut: r.timedOut || false,
    err: r.error || null,
    shape,
    routingOk,
    note: routingOk
      ? 'direct+proxyHeaders cards confirmed on prod (Task 276 fix live E2E)'
      : recovered
        ? `recovered but shape unexpected: direct=${shape.direct} proxied=${shape.proxied} withReferer=${shape.withReferer}`
        : (r.timedOut || r.status === 0 ? 'probe timeout / api origin still 504-class' : '0 cards'),
  };
}

async function cycle() {
  const at = new Date().toISOString();
  console.log(`[${at}] probing toonworld4all…`);
  const t4a = await probeT4A();
  console.log(`  T4A: ${t4a.verdict} best=${t4a.bestCount} (${t4a.bestId || '—'}) attempts=${JSON.stringify(t4a.attempts.map(a => `${a.id}:${a.count}`))}`);
  console.log(`[${at}] probing stellar…`);
  const stellar = await probeStellar();
  console.log(`  STELLAR: ${stellar.verdict} count=${stellar.count} shape=${JSON.stringify(stellar.shape)} — ${stellar.note}`);
  return { at, t4a, stellar };
}

function loadHistory() {
  if (existsSync(OUT)) {
    try { return JSON.parse(readFileSync(OUT, 'utf8')); } catch { /* fresh */ }
  }
  return { cycles: [], firstRecoveryAt: null, firstT4aOkAt: null };
}

function saveHistory(h) {
  h.cycles = h.cycles.slice(-200);
  writeFileSync(OUT, JSON.stringify(h, null, 2));
}

const argv = process.argv.slice(2);
const watchIdx = argv.indexOf('--watch');
const cycles = watchIdx >= 0 ? Math.max(1, parseInt(argv[watchIdx + 1], 10) || 1) : 1;
const GAP_MS = 30 * 60 * 1000; // 30 min — friendly to Render free-tier sleep + upstream recovery windows

const history = loadHistory();
let exitCode = 0;
for (let i = 0; i < cycles; i++) {
  const c = await cycle();
  history.cycles.push(c);
  if (c.stellar.verdict === 'STELLAR_RECOVERED' && !history.firstRecoveryAt) history.firstRecoveryAt = c.at;
  if (c.t4a.verdict === 'T4A_OK' && !history.firstT4aOkAt) history.firstT4aOkAt = c.at;
  saveHistory(history);
  if (c.stellar.verdict !== 'STELLAR_RECOVERED' || c.t4a.verdict !== 'T4A_OK') exitCode = 1;
  if (i < cycles - 1) await new Promise(r => setTimeout(r, GAP_MS));
}
console.log(`WATCH ${cycles} cycle(s) recorded → ${path.basename(OUT)}`);
console.log(`LASTLINE ${exitCode === 0 ? 'ALL_HEALTHY' : 'SUBJECT_DOWN'}`);
process.exit(exitCode);
