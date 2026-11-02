#!/usr/bin/env node
// Task 436 — trimmed subtitle-keys IN-PIPELINE proof on live prod v1.9.225.
// (user: "But all keys are showing valid, whats the issue, is it working or
// not, check also, do verify dont guess.")
// Creates a throwaway account with the 4 pasted keys (subsource/subdl/wyzie/
// jimaku) + the user's own language shape (en primary, ko secondary, dual on),
// runs REAL /subtitles rounds (movie + anime series so jimaku can answer),
// decodes every track ref to its provider, then DELETES the account.
// Keys ride /home/z/my-project/.secrets/subtitle_keys.env — never hardcoded.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PW = 'Probe436!live';

const keys = {};
for (const line of readFileSync('/home/z/my-project/.secrets/subtitle_keys.env', 'utf8').split('\n')) {
  const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(\S+)\s*$/);
  if (!m) continue;
  const up = m[1].toUpperCase();
  const target = up.startsWith('SUBSOURCE') ? 'SUBSOURCE'
    : up.startsWith('SUBDL') ? 'SUBDL'
    : up.startsWith('WYZIE') ? 'WYZIE'
    : up.startsWith('JIMAKU') ? 'JIMAKU' : null;
  if (target) keys[target] = m[2];
}
const NEED = ['SUBSOURCE', 'SUBDL', 'WYZIE', 'JIMAKU'];
if (NEED.some((k) => !keys[k])) { console.error('MISSING KEYS'); process.exit(2); }
const mask = (k) => k.slice(0, 4) + '…' + k.slice(-4);
for (const k of NEED) console.log(`  ${k.toLowerCase().padEnd(9)} ${mask(keys[k])} (${keys[k].length} chars)`);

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cfg = {
  max_timeout: 45,
  sub_langs_primary: 'en',
  sub_langs_secondary: 'ko',
  sub_dual: 'on',
  subsource_api_key: keys.SUBSOURCE,
  subdl_api_key: keys.SUBDL,
  wyzie_api_key: keys.WYZIE,
  jimaku_api_key: keys.JIMAKU,
};

const cr = await jfetch(`${BASE}/api/user`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: cfg }),
}, 60000);
if (!cr.body?.uuid) { console.log('ACCOUNT CREATE FAILED:', cr.status, JSON.stringify(cr.body).slice(0, 200)); process.exit(1); }
const uuid = cr.body.uuid;
console.log(`\nprobe account: ${uuid} (keys pasted, en/ko + dual, max_timeout=45)`);

const up = await jfetch(`${BASE}/api/config/update/${uuid}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: cfg }),
}, 90000);
console.log(`config publish (keys live): HTTP ${up.status}`);

const TITLES = [
  { label: 'Spider-Man (2002) movie', url: `${BASE}/stremio/${uuid}/subtitles/movie/tt0145487.json` },
  { label: 'One Piece S1E1 series (anime)', url: `${BASE}/stremio/${uuid}/subtitles/series/tt0388629:1:1.json` },
];

console.log('\n=== subtitle-keys IN-PIPELINE E2E (live prod v1.9.225) ===');
const providerTotals = {};
for (const t of TITLES) {
  const res = await jfetch(t.url);
  const tracks = Array.isArray(res.body?.subtitles) ? res.body.subtitles : [];
  const byProvider = {};
  let undecoded = 0;
  for (const tr of tracks) {
    const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(tr?.url || ''));
    let p = null;
    if (m) { try { p = decodeTrackRef(m[1])?.p || null; } catch { } }
    if (!p) { p = 'undecoded'; undecoded++; }
    byProvider[p] = (byProvider[p] || 0) + 1;
  }
  for (const [p, n] of Object.entries(byProvider)) providerTotals[p] = (providerTotals[p] || 0) + n;
  console.log(`${t.label}: HTTP ${res.status} ${res.ms}ms — ${tracks.length} tracks | by provider: ${JSON.stringify(byProvider)}${undecoded ? ` (${undecoded} undecoded)` : ''}`);
  await sleep(2500);
}

const keyed = ['subsource', 'subdl', 'wyzie', 'jimaku'];
const hits = keyed.filter((p) => (providerTotals[p] || 0) > 0);
const keyless = Object.fromEntries(Object.entries(providerTotals).filter(([p]) => !keyed.includes(p) && p !== 'undecoded'));
console.log(`\nKEYED-PROVIDER VERDICT: ${hits.length}/4 keyed providers delivered REAL tracks through the live pipeline: ${hits.join(', ') || 'NONE'}`);
console.log(`keyless layers (always-on): ${JSON.stringify(keyless)}`);

const del = await jfetch(`${BASE}/api/config/delete-user/${uuid}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
}, 60000);
console.log(`probe account deleted: HTTP ${del.status}`);
