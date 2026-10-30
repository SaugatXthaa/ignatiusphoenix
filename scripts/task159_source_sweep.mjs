#!/usr/bin/env node
// Task 159 — FULL per-source delivery + PLAYABILITY audit on PROD.
// Derived from the Task 143 harness (proven probe plans: anime-only → Frieren
// S1E1, movie → Inception, series → BB S1E1; both rounds for multi-type
// sources) with a Task 159 upgrade: every delivering source gets its first
// card PLAYPROBED (status + content-type + magic bytes: HLS/matroska/mp4/TS,
// 403 & HTML-block detection), re-rolling to cards #2/#3 on a hard failure.
//   delivery verdict : ok / ZERO / ERR per (source × round)
//   playback verdict : PLAY_OK hls|matroska|mp4|mpegts|ct-only / HTTP_403 /
//                      HTTP_nnn / HTML_BLOCK / UNKNOWN_BODY / TIMEOUT / FETCH_ERR
// Usage: node scripts/task159_source_sweep.mjs   (PROD, concurrency 3)

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const CONC = 3;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const ANIME_ONLY = new Set([
  'animeflix', 'anikoto', 'anikage', 'anibd', '2dhive', 'anidoor', 'animegg',
  'hianime', 'animekai', 'animesdigital', 'itachi', 'anikototv', 'animezey',
  'animotvslash', 'allwish', 'animesuge', 'reanime', 'nikastream', 'anichan', 'animo',
]);

const MOVIE_ID = 'tt1375666';
const SERIES_ID = 'tt0903747:1:1';
const ANIME_ID = 'tt22248376:1:1';

const health = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
const tests = health.sources;
const srcMeta = await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
const typeOf = {}, labelOf = {};
for (const s of srcMeta.sources || srcMeta) {
  const id = s.id || s.sourceId;
  typeOf[id] = s.contentTypes || [];
  labelOf[id] = s.label || id;
}
console.log(`== Task 159 source sweep — ${tests.length} sources — start ${new Date().toISOString()} ==\n`);

function planFor(sid) {
  const types = typeOf[sid] || ['movie', 'series'];
  const plan = [];
  if (ANIME_ONLY.has(sid)) {
    plan.push({ t: 'series', id: ANIME_ID, tag: 'anime' });
    if (types.includes('movie')) plan.push({ t: 'movie', id: MOVIE_ID, tag: 'movie(anime-capable)' });
    return plan;
  }
  if (types.includes('movie')) plan.push({ t: 'movie', id: MOVIE_ID, tag: 'movie' });
  if (types.includes('series')) plan.push({ t: 'series', id: SERIES_ID, tag: 'series' });
  if (plan.length === 0) plan.push({ t: 'movie', id: MOVIE_ID, tag: 'movie(fallback)' });
  return plan;
}

async function playprobe(url) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, Range: 'bytes=0-3000' },
      redirect: 'follow',
      signal: AbortSignal.timeout(25_000),
    });
    const ct = r.headers.get('content-type') || '';
    const buf = Buffer.from(await r.arrayBuffer());
    const head = buf.subarray(0, 64).toString('utf8');
    const ms = Date.now() - t0;
    let verdict;
    if (r.status === 403) verdict = 'HTTP_403';
    else if (r.status >= 400) verdict = 'HTTP_' + r.status;
    else if (head.startsWith('#EXTM3U')) verdict = 'PLAY_OK hls';
    else if (head.startsWith('<') || /text\/html/i.test(ct)) verdict = 'HTML_BLOCK';
    else if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) verdict = 'PLAY_OK matroska';
    else if (buf.length >= 8 && buf.subarray(4, 8).toString('latin1') === 'ftyp') verdict = 'PLAY_OK mp4';
    else if (buf.length >= 189 && buf[0] === 0x47 && buf[188] === 0x47) verdict = 'PLAY_OK mpegts';
    else if (/video|octet-stream|mpegurl|mp2t|matroska|application\/stream/i.test(ct)) verdict = 'PLAY_OK ct-only';
    else verdict = 'UNKNOWN_BODY';
    return { verdict, status: r.status, ct: ct.slice(0, 40), bytes: buf.length, ms };
  } catch (e) {
    const msg = String(e?.message || e);
    return { verdict: /timeout/i.test(msg) ? 'TIMEOUT' : 'FETCH_ERR', error: msg.slice(0, 80), ms: Date.now() - t0 };
  }
}

async function probeOne(sid, plan) {
  const out = [];
  for (const p of plan) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${BASE}/debug/source/${sid}?type=${p.t}&id=${encodeURIComponent(p.id)}`,
        { signal: AbortSignal.timeout(90_000) });
      const j = await r.json();
      const dt = (Date.now() - t0) / 1000;
      const results = Array.isArray(j.results) ? j.results : [];
      out.push({
        source: sid, label: labelOf[sid] || sid, tag: p.tag, type: p.t, id: p.id,
        count: j.count ?? 0,
        ms: j.durationMs ?? Math.round(dt * 1000),
        timedOut: !!j.timedOut,
        error: j.error ? String(j.error).slice(0, 120) : null,
        firstUrl: results[0]?.url ? String(results[0].url) : null,
        altUrls: results.slice(1, 3).map(x => String(x.url || '')).filter(Boolean),
      });
    } catch (e) {
      out.push({ source: sid, label: labelOf[sid] || sid, tag: p.tag, type: p.t, id: p.id,
        count: 0, ms: Math.round((Date.now() - t0) / 1000), timedOut: true,
        error: 'probe-fail: ' + String(e?.message || e).slice(0, 80), firstUrl: null, altUrls: [] });
    }
  }
  return out;
}

// ── phase 1: delivery sweep (concurrency 3, same as proven Task 143 prod runs)
const queue = [...tests];
const all = [];
let done = 0;
async function worker() {
  while (queue.length) {
    const sid = queue.shift();
    const res = await probeOne(sid, planFor(sid));
    all.push(...res);
    done++;
    for (const r of res) {
      const flag = r.error ? 'ERR ' : r.timedOut ? 'T/O ' : r.count === 0 ? 'ZERO' : 'ok  ';
      console.log(`[${String(done).padStart(2)}/${tests.length}] ${flag} ${sid.padEnd(15)} ${r.tag.padEnd(18)} count=${String(r.count).padStart(3)} ${(r.ms / 1000).toFixed(1)}s ${r.error || ''}`);
    }
  }
}
await Promise.all(Array.from({ length: CONC }, worker));

// ── phase 2: playprobe one card per delivering source (first card; re-roll on hard fail)
console.log('\n== PLAYBACK PROBES ==');
const bySource = new Map();
for (const r of all) {
  if (!bySource.has(r.source)) bySource.set(r.source, []);
  bySource.get(r.source).push(r);
}
const playback = {};
for (const [sid, rs] of bySource) {
  const delivering = rs.find(r => r.count > 0 && r.firstUrl);
  if (!delivering) { playback[sid] = { skipped: 'no-cards' }; continue; }
  const candidates = [delivering.firstUrl, ...delivering.altUrls].filter(Boolean);
  let verdict = null;
  for (const url of candidates) {
    const p = await playprobe(url);
    if (!verdict) verdict = p;
    if (/PLAY_OK/.test(p.verdict)) { verdict = { ...p, rolledTo: verdict.verdict !== p.verdict ? candidates.indexOf(url) : 0 }; break; }
  }
  playback[sid] = verdict || { skipped: 'no-url' };
  console.log(`  ${sid.padEnd(15)} ${playback[sid].verdict || '?'} status=${playback[sid].status ?? '-'} ct=${playback[sid].ct || '-'} ${playback[sid].error || ''}`);
}

// ── summary
console.log('\n== SUMMARY ==');
const healthy = [], empty = [], errors = [];
for (const [sid, rs] of bySource) {
  const zeroAll = rs.every(r => r.count === 0);
  const anyErr = rs.find(r => r.error || r.timedOut);
  if (zeroAll && anyErr) errors.push({ sid, rs });
  else if (zeroAll) empty.push({ sid, rs });
  else healthy.push({ sid, rs });
}
console.log(`DELIVERING (${healthy.length}):`);
for (const { sid, rs } of healthy) console.log(`  ${sid.padEnd(15)} ${rs.map(r => `${r.tag}:${r.count}`).join('  ')}  play=${playback[sid]?.verdict || '-'}`);
console.log(`\nZERO-YIELD (${empty.length}):`);
for (const { sid, rs } of empty) console.log(`  ${sid.padEnd(15)} ${rs.map(r => `${r.tag}:${r.count}${r.timedOut ? '(T/O)' : ''}`).join('  ')} ${rs[0].error || ''}`);
console.log(`\nERRORING (${errors.length}):`);
for (const { sid, rs } of errors) console.log(`  ${sid.padEnd(15)} ${rs.map(r => `${r.tag}:${r.error || 'T/O'}`).join('  ')}`);

const playOk = Object.entries(playback).filter(([, v]) => /PLAY_OK/.test(v.verdict || '')).length;
const playBad = Object.entries(playback).filter(([, v]) => v.verdict && !/PLAY_OK|skipped|no-url/.test(v.verdict));
console.log(`\nPLAYBACK: ${playOk} sources verified playable, ${playBad} flagged`);
for (const [sid, v] of playBad) console.log(`  FLAG ${sid}: ${v.verdict} ${v.error || ''}`);

const fs = await import('fs');
fs.writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task159_sweep_results.json',
  JSON.stringify({ base: BASE, at: new Date().toISOString(), all, playback, summary: { delivering: healthy.map(h => h.sid), zero: empty.map(h => h.sid), erroring: errors.map(h => h.sid), playOk, playBad: playBad.map(([s]) => s) } }, null, 1));
console.log('\nresults → scripts/task159_sweep_results.json');
