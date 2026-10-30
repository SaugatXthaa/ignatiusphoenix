#!/usr/bin/env node
// Task 408 — per-source PRODUCTION probe on one 4K-heavy title.
// /debug/source/:id bypasses cache (35s cap) and returns cards + captured logs.
// READ-ONLY evidence: which UHD-class sources yield cards and which yield 4K.
import fs from 'node:fs';

const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-7u20.onrender.com';
const TMDBS = (process.env.TMDB || '157336').split(',').map(s => s.trim()).filter(Boolean);
const SOURCES = (process.env.SOURCES || 'uhdmovies,vegamovies,vegamovies2,moviesmod,bollyflix,rogmovies,moviesdrivev2,hdhub4uv2,fourkhdhubone,cinehdplus,movieshuntv2,hindmoviez,desiflix,cinewave').split(',').map(s => s.trim()).filter(Boolean);
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS || 45000);

const outDir = '/tmp/prod4k';
fs.mkdirSync(outDir, { recursive: true });
const QUAL_RE = /\b(2160p|4k|1440p|1080p|720p|480p|360p)\b/i;

const rows = [];
for (const TMDB of TMDBS) {
console.log(`--- tmdb:${TMDB} ---`);
for (const sid of SOURCES) {
  const url = `${BASE}/debug/source/${sid}?type=movie&id=tmdb:${TMDB}&full=1`;
  const t0 = Date.now();
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let row;
  try {
    const res = await fetch(url, { signal: ctl.signal });
    const j = await res.json();
    const results = Array.isArray(j.results) ? j.results : [];
    const quals = {};
    for (const r of results) {
      const blob = JSON.stringify(r);
      const m = blob.match(QUAL_RE);
      const q = m ? (m[1].toLowerCase() === '4k' ? '2160p' : m[1].toLowerCase()) : 'unknown';
      quals[q] = (quals[q] || 0) + 1;
    }
    row = { sid, status: res.status, count: j.count, timedOut: !!j.timedOut, durationMs: j.durationMs, quals, sample: results.slice(0, 3).map(r => ({ title: r.meta?.title, format: r.format, notWebReady: r.notWebReady })), errLogs: (j.logs || []).filter(l => /\[err\]|\[warn\]|fail|error/i.test(l)).slice(0, 4) };
    console.log(`${sid.padEnd(14)} status=${row.status} count=${String(row.count).padEnd(3)} ${j.timedOut ? 'TIMEOUT ' : ''}dt=${row.durationMs}ms quals=${JSON.stringify(quals)}`);
    if (row.count === 0 && row.errLogs.length) for (const l of row.errLogs) console.log(`    log: ${l}`);
  } catch (e) {
    row = { sid, error: String(e && e.message || e), ms: Date.now() - t0 };
    console.log(`${sid.padEnd(14)} FETCH-ERROR ${row.error} (${row.ms}ms)`);
  } finally { clearTimeout(to); }
  rows.push(row);
}
}
fs.writeFileSync(`${outDir}/per-source.json`, JSON.stringify(rows, null, 1));
console.log('written', `${outDir}/per-source.json`);
