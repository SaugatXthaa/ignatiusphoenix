#!/usr/bin/env node
// Task 408 — PRODUCTION 4K evidence probe (verify-first law).
// Hits live Render /stream/movie/<id>.json twice per title (Task 56 partial-response
// contract: cold round may be partial, warm round serves the cached card) and tallies
// quality labels per source from the real returned cards. READ-ONLY: no fixes here.
import fs from 'node:fs';

const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-7u20.onrender.com';
const TITLES = (process.env.TITLES || 'tt4154796,tt15398776').split(',').map(s => s.trim()).filter(Boolean);
const ROUNDS = Number(process.env.ROUNDS || 2);
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS || 120000);

const QUAL_TOKENS = ['2160p', '4k', '1440p', '1080p', '720p', '480p', '360p'];
const QUAL_RE = /\b(2160p|4k|1440p|1080p|720p|480p|360p)\b/i;

const outDir = '/tmp/prod4k';
fs.mkdirSync(outDir, { recursive: true });

function qualOf(text) {
  const m = String(text || '').match(QUAL_RE);
  if (!m) return 'unknown';
  const t = m[1].toLowerCase();
  if (t === '4k') return '2160p';
  return t;
}

function sourceOf(name) {
  // Task 486 name format: "🐦‍🔥 <Source> · <Server> · <quality> · PhoeniX"
  // (provider first — the card badge renders the head). Legacy format was
  // "🐦‍🔥 PhoeniX · <quality> · <Source> · <extra...>" — detect by whether
  // the first segment carries the PhoeniX token.
  const parts = String(name || '').split('·').map(s => s.trim());
  if (parts.length >= 3) {
    return /phoenix/i.test(parts[0]) ? (parts[2] || 'unknown') : (parts[0].replace(/^[\u{1F426}\u{1F525}\u200D\s]+/u, '') || parts[0]);
  }
  if (parts.length === 2) return /phoenix/i.test(parts[0]) ? (parts[1] || 'unknown') : parts[0];
  return parts[0] || 'unknown';
}

async function fetchStream(id, round) {
  const t0 = Date.now();
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}/stream/movie/${encodeURIComponent(id)}.json`, { signal: ctl.signal });
    const ms = Date.now() - t0;
    if (!res.ok) return { ok: false, status: res.status, ms };
    const j = await res.json();
    return { ok: true, status: res.status, ms, streams: j.streams || [] };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - t0, error: String(e && e.message || e) };
  } finally { clearTimeout(to); }
}

const summary = [];
for (const id of TITLES) {
  let best = null;
  for (let r = 1; r <= ROUNDS; r++) {
    const res = await fetchStream(id, r);
    console.log(`[${id}] round ${r}: status=${res.status} ms=${res.ms} streams=${res.streams ? res.streams.length : 'n/a'}${res.error ? ' err=' + res.error : ''}`);
    if (res.ok && (!best || res.streams.length >= best.length)) best = res.streams;
    fs.writeFileSync(`${outDir}/${id}.r${r}.json`, JSON.stringify(res.streams || [], null, 1));
  }
  if (!best) { summary.push({ id, error: 'no ok round' }); continue; }
  const perSource = {};
  const perQual = {};
  const fourK = [];
  for (const s of best) {
    const label = `${s.name || ''} ${s.description || ''}`;
    const src = sourceOf(s.name);
    const q = qualOf(s.name + ' ' + s.description);
    perSource[src] = perSource[src] || { n: 0, quals: {} };
    perSource[src].n++;
    perSource[src].quals[q] = (perSource[src].quals[q] || 0) + 1;
    perQual[q] = (perQual[q] || 0) + 1;
    if (q === '2160p') fourK.push(`${s.name} | ${(s.description || '').slice(0, 80)}`);
  }
  summary.push({ id, total: best.length, perQual, perSource, fourK });
  console.log(`\n=== ${id} — ${best.length} streams — quality mix: ${JSON.stringify(perQual)}`);
  for (const [src, v] of Object.entries(perSource).sort((a, b) => b[1].n - a[1].n)) {
    console.log(`  ${src.padEnd(18)} n=${String(v.n).padEnd(3)} quals=${JSON.stringify(v.quals)}`);
  }
  if (fourK.length) { console.log(`  --- 4K cards (${fourK.length}):`); for (const f of fourK.slice(0, 8)) console.log(`    ${f}`); }
  else console.log('  --- NO 4K cards');
  console.log('');
}

fs.writeFileSync(`${outDir}/summary.json`, JSON.stringify(summary, null, 1));
console.log('evidence written to', outDir);
