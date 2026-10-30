#!/usr/bin/env node
// Task 401 — PROD ship-stage verification: a REAL /subtitles round against
// production with the owner-minted keys (jimaku focus), proving the ship
// instrumentation end to end:
//   ① X-Phoenix-Subs-Debug kp= carries the ship segments (jimaku:Nc/Ns+Nd/Mms)
//   ② a REAL jimaku track fetch through /subtitle-file (the materialize leg)
//   ③ a warm second round (search-cache hit — the per-round shape repeatable
//     on Render logs via the [jimaku-ship] lines)
// Keys ride .secrets/subtitle_keys.env (600) — never the repo. Probe account
// deleted at the end.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PW = 'Probe401!ship';

const keys = {};
for (const line of readFileSync('/home/z/my-project/.secrets/subtitle_keys.env', 'utf8').split('\n')) {
  const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(\S+)\s*$/);
  if (m) keys[m[1].toLowerCase() + '_api_key'] = m[2];
}
if (!keys.jimaku_api_key) { console.log('no jimaku key in .secrets — skip'); process.exit(0); }

const { decodeTrackRef } = await import(path.join(REPO, 'src/utils/subtitleProviders.js'));

async function jfetch(url, opts, timeoutMs = 120000) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body, ms: Date.now() - t0, headers: res.headers };
  } catch (e) {
    return { status: 0, body: {}, ms: Date.now() - t0, err: String(e?.message || e).slice(0, 80), headers: new Headers() };
  } finally { clearTimeout(to); }
}

const cfg = {
  max_timeout: 45,
  // Task 401: the config schema's language keys are sub_langs_primary /
  // sub_langs_secondary / sub_dual (addonConfig.cjs normalizes THOSE into
  // ac.subPrimaryLangs / ac.subDual) — the Task-400e probe passed
  // subPrimaryLangs directly and the store silently dropped it, which is
  // why jimaku shipped 0 in-pipeline there (en-only round on an anime
  // provider). Correct shape here.
  sub_langs_primary: ['en', 'ja'],
  sub_langs_secondary: [],
  sub_dual: true,
  subsource_api_key: keys.subsource_api_key,
  subdl_api_key: keys.subdl_api_key,
  wyzie_api_key: keys.wyzie_api_key,
  jimaku_api_key: keys.jimaku_api_key,
};
const cr = await jfetch(`${BASE}/api/user`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: cfg }),
}, 60000);
if (!cr.body?.uuid) { console.log('ACCOUNT CREATE FAILED:', cr.status); process.exit(1); }
const uuid = cr.body.uuid;
console.log(`probe-401 account: ${uuid}`);

for (const round of ['cold', 'warm']) {
  const res = await jfetch(`${BASE}/stremio/${uuid}/subtitles/series/tt0388629:1:1.json`);
  const tracks = Array.isArray(res.body?.subtitles) ? res.body.subtitles : [];
  const byP = {};
  let jimakuTrack = null;
  for (const tr of tracks) {
    const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(tr?.url || ''));
    let p = 'undecoded';
    if (m) { try { p = decodeTrackRef(m[1])?.p || p; } catch { } }
    byP[p] = (byP[p] || 0) + 1;
    if (p === 'jimaku' && !jimakuTrack) jimakuTrack = tr;
  }
  const dbg = res.headers.get('x-phoenix-subs-debug') || '';
  console.log(`[${round}] HTTP ${res.status} ${res.ms}ms — ${tracks.length} tracks | ${JSON.stringify(byP)}`);
  console.log(`[${round}] debug: ${dbg}`);
  if (round === 'cold' && jimakuTrack) {
    console.log(`[cold] jimaku track: "${jimakuTrack.label || jimakuTrack.langName}" → fetching /subtitle-file…`);
    const t0 = Date.now();
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 60000);
    const fr = await fetch(jimakuTrack.url, { signal: ctl.signal }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
    clearTimeout(to);
    const bytes = fr.ok ? (await fr.text()).length : 0;
    console.log(`[cold] /subtitle-file: HTTP ${fr.status} bytes=${bytes} ${Date.now() - t0}ms ${fr.headers.get('x-subtitle-error') ? `(x-subtitle-error: ${fr.headers.get('x-subtitle-error')})` : ''}`);
  }
}

const del = await jfetch(`${BASE}/api/config/delete-user/${uuid}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
}, 60000);
console.log(del.status === 200 ? 'probe account deleted.' : `probe account delete returned ${del.status} (cleanup check)`);
process.exit(0);
