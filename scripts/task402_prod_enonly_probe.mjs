#!/usr/bin/env node
// Task 402 — PROD en-only jimaku probe: the user's exact report is "its anime
// ladder currently answers 0 candidates without ja selected". Naruto
// (tt0388629, the Task-401-proven jimaku title) with sub_langs_primary:['en']
// ONLY — pre-fix this answered ZERO jimaku tracks (all entry files bilingual
// _ja-en → classified 'ja' → filtered). Post-fix the bilingual files ship
// under English with the honest 'Japanese + English' langName. Probe account
// deleted at the end. Keys ride .secrets/subtitle_keys.env (600) — never the repo.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PW = 'Probe402!enonly';

// Task 402 wave 2: the decode helper MUST be synchronous — the previous
// shape (async function called without await, then ?.p on the Promise) read
// undefined off the Promise and classified ALL tracks 'undecoded', masking a
// green round (kp=jimaku:7c/7s/1004ms on prod 1.9.198) as a failure.
const { decodeTrackRef } = await import(path.join(REPO, 'src/utils/subtitleProviders.js'));

const keys = {};
for (const line of readFileSync('/home/z/my-project/.secrets/subtitle_keys.env', 'utf8').split('\n')) {
  const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(\S+)\s*$/);
  if (m) keys[m[1].toLowerCase() + (m[1].toLowerCase().includes('jimaku') ? '' : '_api_key')] = m[2];
}
if (!keys.jimaku_api_token) { console.log('no jimaku token in .secrets — skip'); process.exit(0); }

const jfetch = async (url, opts = {}, timeoutMs = 150000) => {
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
};

const cfg = {
  max_timeout: 45,
  // THE probe: en-only. Schema key names (sub_langs_primary — memory law 72).
  sub_langs_primary: ['en'],
  sub_langs_secondary: [],
  sub_dual: false,
  jimaku_api_key: keys.jimaku_api_token,
};
const cr = await jfetch(`${BASE}/api/user`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: cfg }),
}, 60000);
if (!cr.body?.uuid) { console.log('ACCOUNT CREATE FAILED:', cr.status); process.exit(1); }
const uuid = cr.body.uuid;
console.log(`probe-402 en-only account: ${uuid}`);

let ok = true;
for (const round of ['cold', 'warm']) {
  const res = await jfetch(`${BASE}/stremio/${uuid}/subtitles/series/tt0388629:1:1.json`);
  const tracks = Array.isArray(res.body?.subtitles) ? res.body.subtitles : [];
  const byP = {};
  let jimakuEn = null;
  for (const tr of tracks) {
    const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(tr?.url || ''));
    let p = 'undecoded';
    if (m) { try { p = decodeTrackRef(m[1])?.p || p; } catch { } }
    byP[p] = (byP[p] || 0) + 1;
    if (p === 'jimaku' && !jimakuEn) jimakuEn = tr;
  }
  const dbg = res.headers.get('x-phoenix-subs-debug') || '';
  console.log(`[${round}] HTTP ${res.status} ${res.ms}ms — ${tracks.length} tracks | ${JSON.stringify(byP)}`);
  console.log(`[${round}] debug: ${dbg}`);
  if (round === 'cold' && jimakuEn) {
    console.log(`[cold] jimaku-en track: "${jimakuEn.label || ''}" lang=${jimakuEn.lang} langName="${jimakuEn.langName || ''}" → fetching /subtitle-file…`);
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 60000);
    const fr = await fetch(jimakuEn.url, { signal: ctl.signal }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
    clearTimeout(to);
    const bytes = fr.ok ? (await fr.text()).length : 0;
    console.log(`[cold] /subtitle-file: HTTP ${fr.status} bytes=${bytes}`);
    if (!(fr.ok && bytes > 512)) ok = false;
  }
  if (round === 'cold' && !jimakuEn) { console.log('[cold] NO jimaku track in the en-only round — the fix did not land'); ok = false; }
}

const del = await jfetch(`${BASE}/api/config/delete-user/${uuid}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
}, 60000);
console.log(`cleanup: HTTP ${del.status}`);
console.log(ok ? 'PROBE VERDICT: en-only jimaku SHIPS on prod' : 'PROBE VERDICT: FAILED');
process.exit(ok ? 0 : 1);
