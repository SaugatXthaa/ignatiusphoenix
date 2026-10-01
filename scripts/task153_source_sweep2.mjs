#!/usr/bin/env node
// Task 153b: all-source PLAYBACK sweep against the REAL shipping path.
// v1 used /debug/source (pre-extractor raw results → false poisons for the
// extractor/external card classes). v2 hits the AGGREGATE /stream endpoint —
// the exact response a user device receives — groups the final cards by the
// source label baked into each card name, and byte-sniffs up to 3 cards per
// source the way a player's first fetch would.
//
// Usage: node scripts/task153_source_sweep2.mjs [rounds=2]
// Output: scripts/task153_sweep2_results.json

import fs from 'fs';

const BASE = (process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com').replace(/\/+$/, '');
const ROUNDS = parseInt(process.argv[2], 10) || 2;
const PROBES = [
  { label: 'movie', path: '/stream/movie/tt1375666.json' },
  { label: 'series', path: '/stream/series/tt2560140:1:1.json' },
];

const SKIP_URL_RE = /googleusercontent|drive\.google\.com\/file|youtube\.com|youtu\.be|\/uploads\//i;

const sniff = (buf) => {
  const b = buf.subarray(0, 4096);
  const s = b.toString('latin1');
  if (s.startsWith('#EXTM3U')) return 'hls';
  if (b.length > 8 && (s.slice(4, 8) === 'ftyp' || s.slice(4, 8) === 'styp' || s.slice(4, 8) === 'moov')) return 'fmp4';
  if (b[0] === 0x47 && b[188] === 0x47) return 'ts';
  if (/^\s*<(!doctype|html|\?xml)/i.test(s)) return 'html';
  if (/^\s*[{\[]/.test(s)) return 'json';
  if (/^\xff\xfb|^\xff\xf3|^ID3/.test(s)) return 'mp3';
  return `other:${s.slice(0, 16).replace(/[^\x20-\x7e]/g, '.').trim()}`;
};

async function fetchCardHead(url, headers = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 30000);
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Accept': '*/*', Range: 'bytes=0-65535', ...headers },
      redirect: 'follow',
      signal: ac.signal,
    });
    const reader = r.body?.getReader();
    let buf = Buffer.alloc(0);
    if (reader) {
      const { value } = await reader.read();
      if (value) buf = Buffer.from(value);
      try { await reader.cancel(); } catch {}
    }
    return { status: r.status, ct: (r.headers.get('content-type') || '').slice(0, 40), verdict: sniff(buf) };
  } catch (e) {
    return { status: 0, ct: '', verdict: `error:${String(e?.message || e).slice(0, 40)}` };
  } finally { clearTimeout(t); }
}

// "🐦‍🔥 PhoeniX · 4K · CineWave · Direct" → "CineWave"
function sourceLabel(name) {
  const parts = String(name || '').split('·').map(s => s.trim());
  return parts[2] || parts[1] || 'unknown';
}

const bySource = new Map();
const t0 = Date.now();

for (let round = 1; round <= ROUNDS; round++) {
  for (const p of PROBES) {
    let streams = [];
    try {
      const r = await (await fetch(`${BASE}${p.path}`)).json();
      streams = r.streams || [];
    } catch (e) {
      console.error(`round ${round} ${p.label}: fetch failed: ${String(e?.message || e).slice(0, 60)}`);
      continue;
    }
    console.error(`round ${round} ${p.label}: ${streams.length} cards`);
    // group by source label, keep up to 3 candidate URLs per source per probe
    const groups = new Map();
    for (const s of streams) {
      const label = sourceLabel(s.name);
      if (!groups.has(label)) groups.set(label, []);
      const g = groups.get(label);
      if (g.length < 3 && s.url && !g.some(x => x.url === s.url)) {
        g.push({ url: s.url, title: s.title || '', headers: s.behaviorHints?.proxyHeaders || null });
      }
    }
    for (const [label, cards] of groups) {
      if (!bySource.has(label)) bySource.set(label, { id: label, checked: [], verdict: 'ABSENT' });
      const entry = bySource.get(label);
      entry.seenIn = entry.seenIn || new Set();
      entry.seenIn.add(`${round}:${p.label}`);
      entry.cardCount = Math.max(entry.cardCount || 0, cards.length);
      for (const c of cards) {
        if (entry.checked.length >= 3) break;
        if (entry.checked.some(x => x.url === c.url)) continue;
        if (SKIP_URL_RE.test(c.url)) {
          entry.checked.push({ url: c.url.slice(0, 110), verdict: 'skip-onetime' });
          continue;
        }
        const h = await fetchCardHead(c.url, c.headers || {});
        entry.checked.push({ url: c.url.slice(0, 110), status: h.status, ct: h.ct, verdict: h.verdict });
        await new Promise(r => setTimeout(r, 300));
      }
    }
  }
}

const results = [...bySource.values()].map(e => {
  const bad = e.checked.filter(c => c.verdict === 'html' || c.verdict === 'json' || c.verdict.startsWith('error:') || (typeof c.status === 'number' && c.status >= 400 && c.status !== 206));
  const good = e.checked.filter(c => ['hls', 'fmp4', 'ts', 'mp3', 'skip-onetime'].includes(c.verdict));
  return {
    id: e.id,
    cardCount: e.cardCount,
    seenIn: [...(e.seenIn || [])],
    verdict: bad.length === 0 ? (good.length ? 'OK' : 'UNCHECKED') : 'POISON',
    bad: bad.slice(0, 3),
    checked: e.checked,
  };
});
const out = { base: BASE, rounds: ROUNDS, durationMs: Date.now() - t0, results };
fs.writeFileSync(new URL('./task153_sweep2_results.json', import.meta.url), JSON.stringify(out, null, 2));
const by = {};
for (const r of results) by[r.verdict] = (by[r.verdict] || 0) + 1;
console.log(`\nDONE in ${Math.round((Date.now() - t0) / 1000)}s → ${JSON.stringify(by)}`);
console.log(`POISON (${results.filter(r => r.verdict === 'POISON').length}): ${results.filter(r => r.verdict === 'POISON').map(r => r.id).join(', ')}`);
console.log(`OK: ${results.filter(r => r.verdict === 'OK').map(r => r.id).join(', ')}`);
console.log(`UNCHECKED: ${results.filter(r => r.verdict === 'UNCHECKED').map(r => r.id).join(', ')}`);
