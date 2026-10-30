#!/usr/bin/env node
// Task 400 — LIVE VERIFICATION of the 4 owner-rotated subtitle provider keys.
// (user: "Here is the subtitles key verify and do what is remaining things to
// do as per your previous work.")
//
// Two independent verdicts per provider:
//   ① GROUND TRUTH — direct provider API call using the EXACT shape the
//     engine's testSubKey() uses (src/utils/subtitleProviders.js:2935-2994):
//       subsource  GET api.subsource.net/api/v1/movies/search?searchType=text&q=inception   X-API-Key
//       subdl      GET api.subdl.com/api/v1/subtitles?api_key=K&imdb_id=tt0111161&type=movie  (200 + status===true)
//       wyzie      GET sub.wyzie.io/search?id=tt0111161&key=K
//       jimaku     GET jimaku.cc/api/entries/search?query=naruto                              Authorization: K (plain)
//   ② ADDON LOGIC — the actual testSubKey() imported from src and driven by a
//     minimal fetcher adapter (fetchWithTimeout semantics), so the verdict the
//     configure UI Test button would show is reproduced verbatim.
//
// Keys are read from .secrets/subtitle_keys.env (600) — NEVER hardcoded here.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEYFILE = process.env.SUBKEYS_FILE || '/home/z/my-project/.secrets/subtitle_keys.env';

const keys = {};
for (const line of readFileSync(KEYFILE, 'utf8').split('\n')) {
  // Task 402 wave 2: parse ANY env name ([A-Za-z0-9_]+) and map by prefix —
  // the .secrets file carries SUBSOURCE_API_KEY / SUBDL_API_KEY /
  // WYZIE_API_KEY / JIMAKU_API_TOKEN; the old ^([A-Z]+) regex stopped at the
  // underscore and matched NOTHING ("MISSING KEYS" on a fully stocked file).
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
const missing = NEED.filter((k) => !keys[k]);
if (missing.length) { console.error('MISSING KEYS IN ' + KEYFILE + ': ' + missing.join(',')); process.exit(2); }

const mask = (k) => (k.length <= 8 ? k.slice(0, 2) + '…' : k.slice(0, 4) + '…' + k.slice(-4));
console.log('Task 400 — subtitle key verification (owner-rotated keys)');
for (const k of NEED) console.log(`  ${k.toLowerCase().padEnd(9)} ${mask(keys[k])} (${keys[k].length} chars)`);

// ── ① ground-truth shapes (mirrors testSubKey exactly) ────────────────────
async function groundTruth() {
  const out = {};
  const jget = async (url, headers = {}) => {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 15000);
    try {
      const res = await fetch(url, { headers, signal: ctl.signal });
      const text = await res.text();
      let body = {}; try { body = JSON.parse(text); } catch { }
      return { status: res.status, body };
    } catch (e) { return { status: 0, body: {}, err: String(e?.message || e).slice(0, 60) }; }
    finally { clearTimeout(to); }
  };
  out.subsource = await jget('https://api.subsource.net/api/v1/movies/search?searchType=text&q=inception', { 'X-API-Key': keys.SUBSOURCE, Accept: 'application/json' });
  out.subdl = await jget(`https://api.subdl.com/api/v1/subtitles?api_key=${encodeURIComponent(keys.SUBDL)}&imdb_id=tt0111161&type=movie`, { Accept: 'application/json' });
  out.wyzie = await jget(`https://sub.wyzie.io/search?id=tt0111161&key=${encodeURIComponent(keys.WYZIE)}`, { Accept: 'application/json' });
  out.jimaku = await jget('https://jimaku.cc/api/entries/search?query=naruto', { Authorization: keys.JIMAKU, Accept: 'application/json' });
  return out;
}

// ── ② addon's own testSubKey with a minimal fetcher adapter ───────────────
async function addonVerdict() {
  const { testSubKey } = await import(path.join(REPO, 'src/utils/subtitleProviders.js'));
  const fetcher = {
    async fetchWithTimeout(ctx, url, { timeout = 15000, headers = {} } = {}) {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
      const data = await res.text();
      return { status: res.status, headers: res.headers, data };
    },
  };
  const ctx = {};
  const out = {};
  for (const [pid, key] of [['subsource', keys.SUBSOURCE], ['subdl', keys.SUBDL], ['wyzie', keys.WYZIE], ['jimaku', keys.JIMAKU]]) {
    out[pid] = await testSubKey(fetcher, ctx, pid, key);
  }
  return out;
}

const [gt, av] = await Promise.all([groundTruth(), addonVerdict()]);

console.log('\nprovider   ground-truth                          addon testSubKey verdict');
console.log('─'.repeat(100));
let allValid = true;
for (const pid of ['subsource', 'subdl', 'wyzie', 'jimaku']) {
  const g = gt[pid] || {};
  const okG = g.status === 200 && (pid !== 'subdl' || g.body?.status === true);
  const a = av[pid] || {};
  if (!okG || a.valid !== true) allValid = false;
  const gTxt = g.status === 0 ? `ERR ${g.err}` : `HTTP ${g.status}${pid === 'subdl' ? ` status=${g.body?.status}` : ''}`;
  console.log(`${pid.padEnd(10)} ${gTxt.padEnd(38)} ${a.valid ? 'VALID' : 'INVALID'} — ${a.message} (${a.latencyMs}ms)`);
}
console.log('─'.repeat(100));
console.log(allValid ? 'VERDICT: ALL 4 KEYS VALID — ready for the dashboard Subtitles tab per account.'
  : 'VERDICT: AT LEAST ONE KEY FAILED — see rows above.');
process.exit(allValid ? 0 : 1);
