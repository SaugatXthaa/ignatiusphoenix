#!/usr/bin/env node
// Task 159d — targeted re-verification of the 11 playback-flagged sources.
// For each: fresh /stream rounds → collect that source's REAL pool cards →
// probe variants:
//   A) Range: bytes=0-3000, 30s (the original probe)
//   B) no Range header, 60s (header-sensitivity / slow-first-byte check)
// Records URL shape per candidate: proxied-through-prod vs direct (host).
// Usage: node scripts/task159d_flag_reprobe.mjs

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const ROUNDS = [
  { tag: 'movie', id: 'tt1375666', label: 'Inception' },
  { tag: 'movie', id: 'tt15239678', label: 'Dune 2' },
  { tag: 'series', id: 'tt0903747:1:1', label: 'Breaking Bad S1E1' },
  { tag: 'series', id: 'tt22248376:1:1', label: 'Frieren S1E1' },
  { tag: 'series', id: 'tt2560140:1:1', label: 'AoT S1E1' },
];
const FLAGS = ['anikototv', 'animesuge', 'animotvslash', 'bollyflix', 'hindmoviez', 'moviebox', 'nxsha', 'pantyflix', 'uhdmovies', 'vidlink2', 'vixsrc'];
const FLAG_SET = new Set(FLAGS);

const perSource = new Map();
for (const round of ROUNDS) {
  try {
    const r = await fetch(`${BASE}/stream/${round.tag}/${encodeURIComponent(round.id)}.json`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(120_000),
    });
    const j = await r.json().catch(() => ({}));
    const ss = Array.isArray(j.streams) ? j.streams : [];
    console.log(`round ${round.label}: ${ss.length} cards`);
    for (const s of ss) {
      const src = s._src || '?';
      if (!FLAG_SET.has(src)) continue;
      if (!perSource.has(src)) perSource.set(src, []);
      const arr = perSource.get(src);
      if (s.url && arr.length < 5) arr.push({ url: String(s.url), title: round.label, name: String(s.name || '').slice(0, 70) });
    }
  } catch (e) {
    console.log(`round ${round.label} FAILED ${String(e?.message || e).slice(0, 70)}`);
  }
}

function shapeOf(u) {
  const s = String(u);
  const proxied = /\/(range-proxy|proxy|reanime-proxy)\//.test(s) || /url=/.test(s) && s.includes(BASE);
  let host = '?';
  try { host = new URL(s).host; } catch {}
  return proxied ? `proxied(${host})` : `direct(${host})`;
}

async function probe(url, opts) {
  const { range = true, capMs = 60_000 } = opts || {};
  const t0 = Date.now();
  try {
    const headers = { 'User-Agent': UA };
    if (range) headers.Range = 'bytes=0-3000';
    const r = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(capMs) });
    const ct = r.headers.get('content-type') || '';
    const buf = Buffer.from(await r.arrayBuffer());
    const head = buf.subarray(0, 64).toString('utf8');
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
    return `${verdict} (${r.status}, ${ct.slice(0, 24)}, ${buf.length}b, ${((Date.now() - t0) / 1000).toFixed(1)}s)`;
  } catch (e) {
    const msg = String(e?.message || e);
    return `${/timeout/i.test(msg) ? 'TIMEOUT' : 'FETCH_ERR'} after ${((Date.now() - t0) / 1000).toFixed(1)}s`;
  }
}

console.log(`\n──── TARGETED RE-PROBES ────`);
const out = {};
for (const src of FLAGS) {
  const cards = perSource.get(src) || [];
  if (!cards.length) { out[src] = { note: 'no cards in fresh rounds' }; console.log(`✗ ${src}: no cards in fresh rounds`); continue; }
  const c = cards[0];
  const B = await probe(c.url, { range: true, capMs: 30_000 });
  const D = B.includes('PLAY_OK') ? null : await probe(c.url, { range: false, capMs: 60_000 });
  out[src] = { cardTitle: c.title, cardName: c.name, shape: shapeOf(c.url), rangeProbe: B, noRangeProbe: D || 'same (A passed)', extraCards: cards.length - 1 };
  console.log(`✗→ ${src.padEnd(13)} ${out[src].shape}\n    A(range,30s): ${B}\n    B(no-range,60s): ${D || 'skipped — A passed'}\n    card: ${c.name}`);
}

const fs = await import('fs');
fs.writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task159d_flag_reprobe_results.json', JSON.stringify(out, null, 1));
console.log('\nresults → scripts/task159d_flag_reprobe_results.json');
