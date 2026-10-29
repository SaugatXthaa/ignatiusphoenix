#!/usr/bin/env node
// Task 400b — SUBTITLE-KEYS COVERAGE FOLLOW-UP on production 1.9.195.
// The main probe (task400_prod_keys_and_warm_probe.mjs) proved SubSource +
// Wyzie deliver through the live pipeline on Obsession/Spider-Man; SubDL and
// Jimaku legitimately have no rows for those titles (Jimaku is anime-only;
// SubDL carries few rows for brand-new 2026 titles in the configured
// languages). This probe runs TWO titles each provider actually covers:
//   SubDL      → The Shawshank Redemption tt0111161 (the engine's own test
//                 shape; heavy SubDL coverage in en)
//   Jimaku     → Frieren: Beyond Journey's End tt2085069 (anime — Jimaku's
//                 whole catalogue)
// Verdict: every one of the 4 rotated keys must deliver ≥1 track through the
// real /subtitles route on at least one of the two probe runs (SubSource and
// Wyzie re-measured here as a bonus). Account deleted after.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PW = 'Probe400b!live';
const TITLES = [
  { label: 'Shawshank (SubDL target)', id: 'tt0111161', type: 'movie' },
  { label: 'Frieren S1 (Jimaku target)', id: 'tt2085069', type: 'series' },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const keys = {};
for (const line of readFileSync('/home/z/my-project/.secrets/subtitle_keys.env', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z]+)\s*=\s*(\S+)\s*$/);
  if (m) keys[m[1]] = m[2];
}
if (['SUBSOURCE', 'SUBDL', 'WYZIE', 'JIMAKU'].some((k) => !keys[k])) { console.error('MISSING KEYS'); process.exit(2); }

const { decodeTrackRef } = await import(path.join(REPO, 'src/utils/subtitleProviders.js'));

async function jfetch(url, opts, timeoutMs = 150000) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body, ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, body: {}, ms: Date.now() - t0, err: String(e?.message || e).slice(0, 80) };
  } finally { clearTimeout(to); }
}

const keyCfg = {
  max_timeout: 45,
  subsource_api_key: keys.SUBSOURCE,
  subdl_api_key: keys.SUBDL,
  wyzie_api_key: keys.WYZIE,
  jimaku_api_key: keys.JIMAKU,
};
const cr = await jfetch(`${BASE}/api/user`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: keyCfg }),
}, 60000);
if (!cr.body?.uuid) { console.log('ACCOUNT CREATE FAILED:', cr.status, JSON.stringify(cr.body).slice(0, 200)); process.exit(1); }
const uuid = cr.body.uuid;
console.log(`probe-400b account: ${uuid}`);
await jfetch(`${BASE}/api/config/update/${uuid}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: keyCfg }),
}, 90000);

const totals = {};
for (const title of TITLES) {
  const res = await jfetch(`${BASE}/stremio/${uuid}/subtitles/${title.type}/${title.id}.json`);
  const tracks = Array.isArray(res.body?.subtitles) ? res.body.subtitles : [];
  const byProvider = {};
  for (const tr of tracks) {
    const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(tr?.url || ''));
    let p = 'undecoded';
    if (m) { try { p = decodeTrackRef(m[1])?.p || p; } catch { } }
    byProvider[p] = (byProvider[p] || 0) + 1;
  }
  for (const [p, n] of Object.entries(byProvider)) totals[p] = (totals[p] || 0) + n;
  console.log(`${title.label}: HTTP ${res.status} ${res.ms}ms — ${tracks.length} tracks | ${JSON.stringify(byProvider)}`);
  await sleep(2000);
}

await jfetch(`${BASE}/api/config/delete-user/${uuid}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
}, 60000);
console.log('probe account deleted.');

const keyed = ['subsource', 'subdl', 'wyzie', 'jimaku'];
const hits = keyed.filter((p) => (totals[p] || 0) > 0);
console.log(`\nCOMBINED PIPELINE VERDICT (both probes): ${hits.length}/4 keyed providers delivered: ${hits.join(', ')}`);
console.log(`  totals this run: ${JSON.stringify(totals)}`);
process.exit(hits.length === 4 ? 0 : 1);
