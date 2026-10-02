#!/usr/bin/env node
// Task 159c — CORRECTED per-source playability matrix on PROD.
// Lesson from task159_source_sweep: /debug/source cards are SCRAPE-STAGE urls
// ("extraction is downstream" — SourceMonitor.js) — playprobing them flags
// host-page links as HTML_BLOCK/400 and proves nothing. The card a real user
// plays comes from /stream (post-resolver: extraction + proxy wrap + sort).
// This script therefore:
//   1. pulls REAL /stream pools for 5 titles × 2 spaced passes (widens the
//      per-source card coverage beyond one flap window),
//   2. groups cards by _src, keeps up to 4 candidate urls per source,
//   3. playprobes one card per source with re-rolls on hard failures
//      (verdicts: PLAY_OK hls|matroska|mp4|mpegts|ct-only, HTTP_403/nnn,
//       HTML_BLOCK, UNKNOWN_BODY, TIMEOUT, FETCH_ERR).
// Usage: node scripts/task159c_pool_playprobe.mjs

const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const ROUNDS = [
  { tag: 'movie', id: 'tt1375666', label: 'Inception' },
  { tag: 'movie', id: 'tt15239678', label: 'Dune 2' },
  { tag: 'series', id: 'tt0903747:1:1', label: 'Breaking Bad S1E1' },
  { tag: 'series', id: 'tt22248376:1:1', label: 'Frieren S1E1' },
  { tag: 'series', id: 'tt2560140:1:1', label: 'AoT S1E1' },
];
const PASSES = 2;
const PASS_GAP_MS = 45_000;

async function playprobe(url) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, Range: 'bytes=0-3000' },
      redirect: 'follow',
      signal: AbortSignal.timeout(30_000),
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

const perSource = new Map(); // src -> {label, urls:Set, titles:Set}
for (let pass = 1; pass <= PASSES; pass++) {
  console.log(`\n──── PASS ${pass} ────`);
  for (const round of ROUNDS) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${BASE}/stream/${round.tag}/${encodeURIComponent(round.id)}.json`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(120_000),
      });
      const j = await r.json().catch(() => ({}));
      const ss = Array.isArray(j.streams) ? j.streams : [];
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`  ${round.label.padEnd(20)} HTTP ${r.status} · ${String(ss.length).padStart(3)} cards · ${secs}s`);
      for (const s of ss) {
        const src = s._src || '?';
        if (!perSource.has(src)) perSource.set(src, { urls: new Set(), titles: new Set() });
        const rec = perSource.get(src);
        rec.titles.add(round.label);
        if (s.url && rec.urls.size < 4) rec.urls.add(String(s.url));
      }
    } catch (e) {
      console.log(`  ${round.label.padEnd(20)} FAILED ${String(e?.message || e).slice(0, 80)}`);
    }
  }
  if (pass < PASSES) await new Promise(res => setTimeout(res, PASS_GAP_MS));
}

console.log(`\n──── PLAYBACK PROBES (${perSource.size} sources seen in real pools) ────`);
const results = {};
let ok = 0, flagged = 0;
const sorted = [...perSource.entries()].sort((a, b) => a[0].localeCompare(b[0]));
for (const [src, rec] of sorted) {
  const urls = [...rec.urls];
  let final = null;
  for (const url of urls) {
    const p = await playprobe(url);
    if (!final) final = p;
    if (/PLAY_OK/.test(p.verdict)) { final = { ...p, triedIndex: urls.indexOf(url) }; break; }
  }
  results[src] = { titles: [...rec.titles], candidates: urls.length, ...final };
  if (/PLAY_OK/.test(final?.verdict || '')) { ok++; console.log(`  ✓ ${src.padEnd(15)} ${final.verdict.padEnd(16)} (${rec.titles.size} titles, card #${final.triedIndex + 1}/${urls.length}, ${final.ms}ms)`); }
  else { flagged++; console.log(`  ✗ ${src.padEnd(15)} ${final?.verdict || '?'} status=${final?.status ?? '-'} ct=${final?.ct || '-'} ${final?.error || ''}`); }
}

console.log(`\nPLAYABLE ${ok} / ${sorted.length} sources in real pools · flagged ${flagged}`);
const fs = await import('fs');
fs.writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task159c_playprobe_results.json',
  JSON.stringify({ at: new Date().toISOString(), playable: ok, total: sorted.length, results }, null, 1));
console.log('results → scripts/task159c_playprobe_results.json');
