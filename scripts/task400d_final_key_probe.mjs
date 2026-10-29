#!/usr/bin/env node
// Task 400d — FINAL subtitle-key pipeline probe with correctly-shaped asks:
//   • Frieren tt2085069:1:1 (proper Stremio series-episode id) with 'ja'+'en'
//     selected → Jimaku's catalog (entry 729, 305 files, anilist 154587)
//   • Shawshank tt0111161 with 'en'+'ar' selected → SubDL carries 30+
//     English AND Arabic rows for it (measured direct)
//   Account carries the 4 NEW keys + subPrimaryLangs ['en','ar','ja'].
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PW = 'Probe400d!live';
const TITLES = [
  { label: 'Frieren S1E1 (Jimaku)', id: 'tt2085069:1:1', type: 'series' },
  { label: 'Shawshank (SubDL, en+ar)', id: 'tt0111161', type: 'movie' },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const keys = {};
for (const line of readFileSync('/home/z/my-project/.secrets/subtitle_keys.env', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z]+)\s*=\s*(\S+)\s*$/);
  if (m) keys[m[1]] = m[2];
}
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
  subPrimaryLangs: ['en', 'ar', 'ja'],
  subSecondaryLangs: [],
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
console.log(`probe-400d account: ${uuid} (primaryLangs en+ar+ja, 4 NEW keys)`);
await jfetch(`${BASE}/api/config/update/${uuid}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: keyCfg }),
}, 90000);

const totals = {};
const langsByProvider = {};
for (const title of TITLES) {
  const res = await jfetch(`${BASE}/stremio/${uuid}/subtitles/${title.type}/${title.id}.json`);
  const tracks = Array.isArray(res.body?.subtitles) ? res.body.subtitles : [];
  const byProvider = {};
  for (const tr of tracks) {
    const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(tr?.url || ''));
    let p = 'undecoded';
    if (m) { try { p = decodeTrackRef(m[1])?.p || p; } catch { } }
    byProvider[p] = (byProvider[p] || 0) + 1;
    totals[p] = (totals[p] || 0) + 1;
    (langsByProvider[p] ||= new Set()).add(String(tr?.lang || tr?.langName || '?'));
  }
  const pretty = Object.fromEntries(Object.entries(byProvider).map(([p, n]) => [p, `${n} (${[...(langsByProvider[p] || [])].slice(0, 5).join('/')})`]));
  console.log(`${title.label}: HTTP ${res.status} ${res.ms}ms — ${tracks.length} tracks | ${JSON.stringify(pretty)}`);
  await sleep(2500);
}

await jfetch(`${BASE}/api/config/delete-user/${uuid}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
}, 60000);
console.log('probe account deleted.');
const keyed = ['subsource', 'subdl', 'wyzie', 'jimaku'];
const hits = keyed.filter((p) => (totals[p] || 0) > 0);
console.log(`\n400d VERDICT: ${hits.length}/4 keyed providers delivered this run: ${hits.join(', ')}`);
console.log(`  totals: ${JSON.stringify(totals)}`);
