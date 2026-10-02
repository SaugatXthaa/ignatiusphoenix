#!/usr/bin/env node
// Task 161 — drift-class source recovery watcher (unified).
//
// Context: Task 160/160b revived zxcstream (10th token route + Byse PoW cap fix)
// and primeshows (Quick-check PoW solver); animesdigital was root-caused as an
// ad-network click-gate (honest-zero kept, self-heals if the site reverts).
// The remaining zero/flappy sources are DRIFT-class — nothing to fix in the
// addon, just watch for upstream recovery:
//   anichan      — silent zero on all titles (site alive, extractor drift)
//   framextv     — StreamXTV shared providers windowed timeouts (streamxtv itself up)
//   verhdlink    — verhdlink.cam dead-domain flap (000/200 @ ~19.5s)
//   movielinkbd  — mirror family alive, text-search 503 family-wide (Task 149 watcher)
// Info rows (cheap revival/health telemetry, not part of the all-recovered gate):
//   animesdigital — click-gate watch (reversion => extractor should deliver again)
//   zxcstream     — 10th-route + PoW revival health (9 prior rotations flapped)
//   primeshows    — Quick-check PoW solver health (cookies cached, single-flight)
//   anisnatch     — patchy upstream (movie path empty-resolve windows, AoT fine)
//
// Per cycle: SEQUENTIAL probes with 4.5s stagger (Render free tier: concurrent
// sweeps produce fake zeros — isolated/staggered is the honest protocol, Task
// 159-confirm). movielinkbd also gets direct mirror probes so a search-service
// recovery is caught even before the end-to-end path flips.
//
// Usage:
//   node scripts/task161_drift_watch.mjs               # single cycle
//   node scripts/task161_drift_watch.mjs --watch N     # N cycles, 20 min apart,
//                                                      # early-stop when all four
//                                                      # drift sources recover
// History: scripts/task161_drift_watch.json (bounded 200 cycles, per-source
// firstRecoveryAt). Exit: 0 = all four drift sources recovered, 1 = not yet.

import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { httpGet } = require('../src/nuvio/got_scraping_helper.cjs');

const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'task161_drift_watch.json');
const STAGGER_MS = 4500;
const CYCLE_GAP_MS = 20 * 60 * 1000;
const PROBE_TIMEOUT = 95_000;

const MOVIE_ID = 'tt1375666'; // Inception
const ANIME_ID = 'tt22248376:1:1'; // Frieren S1E1

// Task 161b PROPER CHECK (2026-10-02, user screenshot evidence) reclassified:
//  - framextv: NOT down — direct API 18/20 HTTP 200 (4K sources), addon
//    103/71/68 cards on Inception/DK/BB. Single-cycle zeros here are
//    throttle-window artifacts of the shared streamxtv sweep → info row.
//  - verhdlink: site alive (SPA click-gate) — Task 162 token→embed-links fix
//    shipped; now a revival-health info row.
//  - movielinkbd: SEARCH recovered (we3rmb rotation, 200+rows) but content
//    pages CF 'Just a moment' challenged family-wide → stays in the gate
//    with a dedicated SEARCH_OK_CONTENT_CF_GATED verdict.
// role: 'drift' = part of the recovery gate; 'info' = telemetry only
const WATCHLIST = [
  { source: 'anichan', role: 'drift', type: 'series', id: ANIME_ID },
  { source: 'movielinkbd', role: 'drift', type: 'movie', id: MOVIE_ID },
  { source: 'framextv', role: 'info', type: 'movie', id: MOVIE_ID },
  { source: 'verhdlink', role: 'info', type: 'movie', id: MOVIE_ID },
  { source: 'animesdigital', role: 'info', type: 'series', id: ANIME_ID },
  { source: 'zxcstream', role: 'info', type: 'movie', id: MOVIE_ID },
  { source: 'primeshows', role: 'info', type: 'movie', id: MOVIE_ID },
  { source: 'anisnatch', role: 'info', type: 'movie', id: MOVIE_ID },
];

const MLB_DIRECT = [
  { base: 'https://w23gdv.movielinkbd.pw', cf: false },
  { base: 'https://vpha33.movielinkbd.pw', cf: false },
  { base: 'https://7wjhad.movielinkbd.pw', cf: false },
  { base: 'https://ssged4.movielinkbd.li', cf: true },
  { base: 'https://movielinkbd.one', cf: true },
];
const MLB_RESULT_RE = /href="(\/(?:movie|series|anime|drama)\/mKs_[^"#?]+)"/;
const LOG_RE = /503|502|timeout|timed out|cooldown|429|403|gate|token|click|no result|zero/i;

function interestingLogs(logs) {
  return (logs || [])
    .filter((l) => LOG_RE.test(l))
    .slice(0, 2)
    .map((l) => String(l).slice(0, 160));
}

async function probeAddon(entry) {
  const t0 = Date.now();
  const url = `${PROD}/debug/source/${entry.source}?type=${entry.type}&id=${encodeURIComponent(entry.id)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT) });
    const j = await res.json();
    const count = j.count ?? (Array.isArray(j.results) ? j.results.length : 0);
    return {
      count,
      ms: j.durationMs ?? Date.now() - t0,
      timedOut: !!j.timedOut,
      error: j.error ? String(j.error).slice(0, 120) : null,
      logs: interestingLogs(j.logs),
    };
  } catch (e) {
    const msg = String(e?.message || e);
    return {
      count: null,
      ms: Date.now() - t0,
      timedOut: /timeout/i.test(msg),
      error: msg.slice(0, 120),
      logs: [],
    };
  }
}

async function probeMlbDirect(cand) {
  const t0 = Date.now();
  const entry = { base: cand.base };
  try {
    if (cand.cf) {
      const r = await httpGet(`${cand.base}/search?q=Inception`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        timeout: 20000,
        onlyBody: false,
      });
      entry.status = r?.statusCode ?? null;
      entry.rows = r?.body ? MLB_RESULT_RE.test(String(r.body)) : false;
    } else {
      const res = await fetch(`${cand.base}/search?q=Inception`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', Accept: 'text/html' },
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
      });
      entry.status = res.status;
      const loc = res.headers.get('location');
      if (loc) {
        entry.redirect = loc;
        // follow one hop: the family 302s /search to the CURRENT subdomain,
        // which answers 200 with real rows (Task 161b evidence) — capture it
        const f = await fetchDirect(loc, { redirect: 'follow', timeout: 15000, readBody: true });
        entry.landed = { status: f.status, rows: f.text ? MLB_RESULT_RE.test(f.text) : null };
      }
      if (res.status === 200) entry.rows = MLB_RESULT_RE.test(await res.text());
    }
  } catch (e) {
    entry.error = String(e?.cause?.code || e?.name || e?.message || e).slice(0, 60);
  }
  entry.ms = Date.now() - t0;
  return entry;
}

function verdictFor(entry, probe) {
  if (entry.source === 'movielinkbd') {
    if (typeof probe.count === 'number' && probe.count > 0) return 'RECOVERED_END_TO_END';
    const searchOk = (probe.direct || []).some((d) =>
      (d.status === 200 && d.rows === true) || (d.landed && d.landed.status === 200 && d.landed.rows === true));
    if (searchOk && probe.contentChallenge) return 'SEARCH_OK_CONTENT_CF_GATED';
    if (searchOk) return 'SEARCH_RECOVERED_ADDON_PENDING';
    return 'STILL_DOWN';
  }
  // verhdlink down-cache: the source short-circuits 10min after one failed
  // page fetch — an instant zero (<1.5s) is a CACHE ARTIFACT, not fresh truth
  if (entry.source === 'verhdlink' && probe.count === 0 && probe.ms < 1500) return 'CACHE_ARTIFACT';
  if (typeof probe.count === 'number' && probe.count > 0) return 'RECOVERED';
  if (probe.timedOut || probe.error) return probe.timedOut ? 'TIMEOUT' : 'ERR';
  return 'ZERO';
}

async function cycle(n) {
  console.log(`\n===== drift watch cycle ${n} @ ${new Date().toISOString()} =====`);
  const results = {};
  for (const entry of WATCHLIST) {
    const probe = await probeAddon(entry);
    if (entry.source === 'movielinkbd') {
      probe.direct = [];
      for (const cand of MLB_DIRECT) probe.direct.push(await probeMlbDirect(cand));
      // content-page challenge detection on the current redirect target
      probe.contentChallenge = false;
      const target = (probe.direct.find((d) => d.redirect) || {}).redirect;
      if (target) {
        const mKs = target.match(/^(https:\/\/[^/]+)\/search/);
        if (mKs) {
          try {
            const cr = await fetch(`${mKs[1]}/movie/mKs_lu43nqhwobdtyf53t2udow6yd4`, {
              headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', Accept: 'text/html' },
              redirect: 'follow', signal: AbortSignal.timeout(15000),
            });
            const body = cr.status === 200 ? await cr.text() : '';
            probe.contentChallenge = /Just a moment|challenge-platform/.test(body);
          } catch { probe.contentChallenge = null; }
        }
      }
    }
    const v = verdictFor(entry, probe);
    results[entry.source] = { role: entry.role, verdict: v, ...probe };
    const dir = probe.direct
      ? ` direct=${probe.direct.map((d) => `${d.base.replace('https://', '')}:${d.status}${d.rows === true ? '+rows' : ''}`).join(',')}`
      : '';
    console.log(
      `  ${entry.role.padEnd(5)} ${entry.source.padEnd(14)} ${v.padEnd(30)} count=${String(probe.count).padStart(3)} ${(probe.ms / 1000).toFixed(1)}s` +
        `${probe.error ? ` err=${probe.error.slice(0, 60)}` : ''}${dir}` +
        `${probe.logs.length ? ` | ${probe.logs[0]}` : ''}`
    );
    await new Promise((r) => setTimeout(r, STAGGER_MS));
  }

  const driftSrcs = WATCHLIST.filter((w) => w.role === 'drift').map((w) => w.source);
  const recovered = driftSrcs.filter((s) => /RECOVERED/.test(results[s].verdict));
  const overall = recovered.length === driftSrcs.length ? 'ALL_RECOVERED' : `${recovered.length}/${driftSrcs.length}_RECOVERED`;
  console.log(`  OVERALL: ${overall} (drift gate: ${driftSrcs.join(', ')})`);

  // history
  let hist = { startedAt: new Date().toISOString(), watchlist: WATCHLIST, cycles: [] };
  if (existsSync(OUT)) {
    try {
      const prev = JSON.parse(readFileSync(OUT, 'utf8'));
      if (prev && Array.isArray(prev.cycles)) hist = { ...prev, watchlist: WATCHLIST };
    } catch {}
  }
  hist.cycles.push({ at: new Date().toISOString(), overall, results });
  if (hist.cycles.length > 200) hist.cycles = hist.cycles.slice(-200);
  hist.firstRecovery = hist.firstRecovery || {};
  for (const s of Object.keys(results)) {
    if (!hist.firstRecovery[s] && /RECOVERED/.test(results[s].verdict)) hist.firstRecovery[s] = hist.cycles.at(-1).at;
  }
  writeFileSync(OUT, JSON.stringify(hist, null, 1));
  return overall;
}

const arg = process.argv[2];
const n = Number(process.argv[3] || 1);
if (arg === '--watch' && Number.isFinite(n) && n > 0) {
  for (let i = 1; i <= n; i++) {
    const overall = await cycle(i);
    if (overall === 'ALL_RECOVERED') {
      console.log('\nAll four drift sources recovered — watch stopped.');
      process.exit(0);
    }
    if (i < n) await new Promise((r) => setTimeout(r, CYCLE_GAP_MS));
  }
  process.exit(1);
} else {
  const overall = await cycle(1);
  process.exit(overall === 'ALL_RECOVERED' ? 0 : 1);
}
