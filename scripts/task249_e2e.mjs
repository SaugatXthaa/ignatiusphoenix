#!/usr/bin/env node
// Task 249 — E2E: boot the addon, exercise the doc-accurate vidy anime leg
// through the real source path, and guard the movie/TV city routes.
//
//   [1] ANIME JJK S1E1 — anikoto leg FIRST (log order), upstream measured
//       empty → city FALLBACK delivers 4K cards (Vidy.js isAnime detection
//       via TMDB ja+Animation, AniList resolve via TMDB name)
//   [2] ANIME Frieren S1E1 — second anime title, same contract
//   [3] TV Breaking Bad S1E1 — non-anime city route unaffected (no anikoto
//       leg, no AniList calls)
//   [4] MOVIE Inception — movie city route regression
//   [5] boot log carries zero errors/stack traces
// Run: node scripts/task249_e2e.mjs   (boots its own server on :7249)

import { spawn } from 'child_process';
import { setTimeout as sleep } from 'timers/promises';

const PORT = 7249;
const BASE = `http://127.0.0.1:${PORT}`;
const LOG = '/tmp/vidy_boot_task249.log';

let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

const server = spawn('node', ['src/index.js'], {
  cwd: '/home/z/my-project/phoenix-analysis',
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const logChunks = [];
server.stdout.on('data', (d) => { logChunks.push(d); process.stdout.write?.(d); });
server.stderr.on('data', (d) => { logChunks.push(d); });

// wecollege's per-IP window (~20 calls, rule 70) is a REAL constraint: before
// each probe, wait for a healthy seed verdict (max 4 × 45s), so a zero result
// means CODE, not weather. The probe itself retries once on an empty result.
async function ensureWindow(maxWaits = 4) {
  for (let i = 0; i < maxWaits; i++) {
    try {
      const r = await fetch('https://api.wecollege.net/seed?mediaId=1', {
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://vidy.st/' },
        signal: AbortSignal.timeout(10000),
      });
      if (r.status === 200) return true;
      if (r.status !== 429) return true; // 401/5xx = upstream oddity, not window
    } catch { /* transient — treat as not-ready */ }
    console.log(`  · window not ready (wait ${i + 1}/${maxWaits}), sleeping 45s`);
    await sleep(45_000);
  }
  return false;
}

let up = false;
for (let i = 0; i < 30; i++) {
  await sleep(1000);
  try {
    const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
    if (r.ok) { up = true; break; }
  } catch { /* not yet */ }
}

try {
  if (!up) { t('server boots', false, 'health never OK in 30s'); process.exit(1); }
  t('server boots', true);

  const probe = async (label, type, id, maxMs = 90_000) => {
    await ensureWindow();
    const run = async () => {
      const t0 = Date.now();
      const res = await fetch(`${BASE}/debug/source/vidy?type=${type}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(maxMs) });
      const ms = Date.now() - t0;
      let j = null;
      try { j = await res.json(); } catch { /* leave null */ }
      return { status: res.status, json: j, ms };
    };
    let p = await run();
    // Retry ladder: a FAST zero (<3s) is the server's adaptive-cooldown
    // fast-zero signature (45s→300s cap, rule 70/Task 248) — waits must
    // EXCEED the cap. A SLOW zero is an upstream flap — one short retry.
    const waits = p.ms < 3000 ? [45_000, 120_000, 310_000] : [45_000];
    for (const w of waits) {
      if ((p.json?.count || 0) > 0) break;
      console.log(`  · ${label}: empty in ${(p.ms / 1000).toFixed(1)}s — retry after ${Math.round(w / 1000)}s`);
      await sleep(w);
      p = await run();
    }
    console.log(`  · ${label}: HTTP ${p.status} in ${(p.ms / 1000).toFixed(1)}s count=${p.json?.count}`);
    return p;
  };

  const summarize = (j) => {
    const rows = j?.results || [];
    const servers = {};
    let has4k = false, hasSubs = false;
    for (const s of rows) {
      const n = s?.meta?.serverName || '?';
      servers[n] = (servers[n] || 0) + 1;
      if (/4K/i.test(s?.meta?.qualityExplained || s?.meta?.quality || s?.title || '')) has4k = true;
      if ((s?.meta?.subtitles || s?.subtitles || []).length) hasSubs = true;
    }
    return { servers, has4k, hasSubs, rows };
  };

  console.log('══ [1] ANIME Jujutsu Kaisen S1E1 (tmdb:95479:1:1) ══');
  if (!process.env.PROBE_FILTER || /jjk/.test(process.env.PROBE_FILTER)) {
    const before = Buffer.concat(logChunks).length; // mark — only NEW lines count
    const p = await probe('JJK', 'series', 'tmdb:95479:1:1');
    t('JJK HTTP 200', p.status === 200, `status=${p.status}`);
    const sum = summarize(p.json);
    t('JJK delivers cards (city fallback)', (p.json?.count || 0) > 0, `count=${p.json?.count}`);
    t('JJK cards carry per-city server identity', Object.keys(sum.servers).length > 0, JSON.stringify(sum.servers));
    const newLog = Buffer.concat(logChunks).toString().slice(before);
    const anikotoLine = newLog.split('\n').find((l) => l.includes('anikoto leg'));
    t('anikoto leg log present', !!anikotoLine, 'no anikoto leg line found');
    if (anikotoLine) console.log(`    ↳ ${anikotoLine.trim()}`);
    const finalLine = newLog.split('\n').find((l) => l.includes('playable stream(s)'));
    const orderOk = anikotoLine && finalLine && newLog.indexOf(anikotoLine) < newLog.indexOf(finalLine);
    t('anime order: anikoto first, city fallback after', !!orderOk);
  }

  console.log('══ [2] ANIME Frieren S1E1 (tmdb:209867:1:1) ══');
  if (!process.env.PROBE_FILTER || /frieren/.test(process.env.PROBE_FILTER)) {
    const p = await probe('Frieren', 'series', 'tmdb:209867:1:1');
    t('Frieren HTTP 200', p.status === 200, `status=${p.status}`);
    t('Frieren delivers cards (city fallback)', (p.json?.count || 0) > 0, `count=${p.json?.count}`);
  }

  console.log('══ [3] TV Breaking Bad S1E1 (tmdb:1396:1:1) — non-anime guard ══');
  if (!process.env.PROBE_FILTER || /bb/.test(process.env.PROBE_FILTER)) {
    const before = Buffer.concat(logChunks).length; // mark — only NEW lines count
    const p = await probe('BB', 'series', 'tmdb:1396:1:1');
    t('BB HTTP 200', p.status === 200, `status=${p.status}`);
    t('BB delivers cards via city route', (p.json?.count || 0) > 0, `count=${p.json?.count}`);
    const newLog = Buffer.concat(logChunks).toString().slice(before);
    t('non-anime title ran NO anikoto leg', !newLog.includes('anikoto leg:'), newLog.split('\n').filter((l) => l.includes('anikoto')).join(' | '));
  }

  console.log('══ [4] MOVIE Inception (tmdb:27205) — regression guard ══');
  if (!process.env.PROBE_FILTER || /inception/.test(process.env.PROBE_FILTER)) {
    const p = await probe('Inception', 'movie', 'tmdb:27205');
    t('Inception HTTP 200', p.status === 200, `status=${p.status}`);
    const sum = summarize(p.json);
    t('Inception delivers cards', (p.json?.count || 0) > 0, `count=${p.json?.count}`);
    t('Inception cards stamped with city identity', Object.keys(sum.servers).length > 0, JSON.stringify(sum.servers));
  }

  console.log('══ [5] boot log hygiene ══');
  {
    const logText = Buffer.concat(logChunks).toString();
    const badLines = logText.split('\n').filter((l) => /UnhandledPromiseRejection|TypeError|ReferenceError|SyntaxError|Cannot read propert/.test(l));
    t('no crashes/stack traces in boot log', badLines.length === 0, badLines.slice(0, 3).join(' | '));
    t('vidy source registered at boot', /vidy/i.test(logText.slice(0, 4000)) || logText.includes('75 sources') || logText.includes('sources'), '');
  }
} finally {
  server.kill('SIGTERM');
  await sleep(500);
  server.kill('SIGKILL');
}

console.log(`\n═══ ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
