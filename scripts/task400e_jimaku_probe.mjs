#!/usr/bin/env node
// Task 400e — the LAST jimaku pipeline shape: Naruto tt0388629 (anime with a
// clean title — the same vector the engine's own testSubKey uses) with ja+en
// selected, proper episode id. If jimaku's title-ladder works in-pipeline,
// this delivers tracks.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PW = 'Probe400e!live';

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
  subPrimaryLangs: ['en', 'ja'],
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
if (!cr.body?.uuid) { console.log('ACCOUNT CREATE FAILED:', cr.status); process.exit(1); }
const uuid = cr.body.uuid;
console.log(`probe-400e account: ${uuid}`);
await jfetch(`${BASE}/api/config/update/${uuid}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: keyCfg }),
}, 90000);

for (const [label, id, type] of [
  ['Naruto S1E1 (tt0388629:1:1)', 'tt0388629:1:1', 'series'],
  ['Naruto bare (tt0388629)', 'tt0388629', 'series'],
]) {
  const res = await jfetch(`${BASE}/stremio/${uuid}/subtitles/${type}/${id}.json`);
  const tracks = Array.isArray(res.body?.subtitles) ? res.body.subtitles : [];
  const byProvider = {};
  for (const tr of tracks) {
    const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(tr?.url || ''));
    let p = 'undecoded';
    if (m) { try { p = decodeTrackRef(m[1])?.p || p; } catch { } }
    byProvider[p] = (byProvider[p] || 0) + 1;
  }
  console.log(`${label}: HTTP ${res.status} ${res.ms}ms — ${tracks.length} tracks | ${JSON.stringify(byProvider)}`);
}

await jfetch(`${BASE}/api/config/delete-user/${uuid}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
}, 60000);
console.log('probe account deleted.');
