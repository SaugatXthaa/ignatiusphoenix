#!/usr/bin/env node
// Task 220 — playability + true-resolution check for 1-stream-class sources.
// Fetches the real stream URLs from /debug/source and probes m3u8 magic bytes
// + RESOLUTION lines (3840 width = real 4K regardless of card labels).
'use strict';
import fs from 'fs';

const BASE = process.env.BASE || 'http://127.0.0.1:7105';
const TARGETS = [
  { id: 'cinehdplus', type: 'movie', id2: 'tmdb:27205' },
  { id: 'vegamovies', type: 'movie', id2: 'tmdb:27205' },
  { id: 'vidfast', type: 'movie', id2: 'tmdb:27205' },
  { id: 'vixsrc', type: 'movie', id2: 'tmdb:27205' },
  { id: 'anibd', type: 'series', id2: 'tmdb:209867:1:1' },
  { id: 'anikototv', type: 'series', id2: 'tmdb:209867:1:1' },
];

async function probe(t) {
  const r = await fetch(`${BASE}/debug/source/${t.id}?type=${t.type}&id=${encodeURIComponent(t.id2)}`, { signal: AbortSignal.timeout(90000) });
  const j = await r.json().catch(() => null);
  if (!j || !Array.isArray(j.results)) return { id: t.id, err: 'no results field' };
  return { id: t.id, streams: j.results.map(x => ({ url: String(x.url || ''), headers: x.requestHeaders || x.headers, meta: x.meta || {}, name: x.meta?.filename || x.meta?.serverName || '' })) };
}

async function checkUrl(s) {
  const url = s.url;
  if (!url) return 'no-url';
  try {
    const r = await fetch(url, {
      headers: s.headers || {},
      signal: AbortSignal.timeout(15000),
      redirect: 'follow',
    });
    const ct = r.headers.get('content-type') || '';
    if (!r.ok) return `HTTP ${r.status}`;
    const head = (await r.text()).slice(0, 800);
    if (head.startsWith('#EXTM3U')) {
      const res = [...head.matchAll(/RESOLUTION=(\d+)x(\d+)/g)].map(m => Number(m[1]));
      const maxW = res.length ? Math.max(...res) : 0;
      return `HLS-OK maxW=${maxW}${maxW >= 3840 ? ' TRUE-4K' : maxW >= 1920 ? ' FHD' : ''}`;
    }
    return `bytes ${ct.split(';')[0] || '?'} ${head.length}B`;
  } catch (e) {
    return 'ERR ' + String(e?.message).slice(0, 40);
  }
}

(async () => {
  const out = [];
  for (const t of TARGETS) {
    const p = await probe(t);
    if (!p.streams) { console.log(t.id.padEnd(12), p.err); out.push({ id: t.id, err: p.err }); continue; }
    console.log(`${t.id.padEnd(12)} ${p.streams.length} stream(s)`);
    for (const s of p.streams.slice(0, 3)) {
      const name = (s.name || s.meta?.extractorLabel || s.meta?.provider || '').slice(0, 60).replace(/\n/g, ' ');
      if (!/^https?:/i.test(s.url)) {
        console.log('    ', JSON.stringify(name), '→ NON-HTTP url:', s.url.slice(0, 60));
        out.push({ id: t.id, name, verdict: 'non-http' });
        continue;
      }
      const verdict = await checkUrl(s);
      console.log('   ', JSON.stringify(name), '→', verdict);
      out.push({ id: t.id, name, verdict });
    }
  }
  fs.writeFileSync(new URL('./task220_playability.json', import.meta.url), JSON.stringify(out, null, 2));
})().catch(e => { console.error(e); process.exit(1); });
