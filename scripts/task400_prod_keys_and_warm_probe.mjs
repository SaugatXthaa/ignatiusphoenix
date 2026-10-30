#!/usr/bin/env node
// Task 400 — PRODUCTION combined probe on live 1.9.195:
//   ① SUBTITLE-KEYS E2E: a throwaway account configured with the 4 NEW
//     owner-rotated keys (SubSource/SubDL/Wyzie/Jimaku) — real /subtitles
//     rounds, every track ref decoded (decodeTrackRef) and attributed to its
//     provider — the proof the rotated keys work INSIDE the addon pipeline,
//     not just against the provider APIs.
//   ② WARM-CACHE CONVERGENCE RE-RUN (user: "Do re-run the convergence probe
//     after your next real usage to confirm warm-cache behavior"): the
//     Task-399 4-round ladder per title on the SAME account — the round-1
//     subtitle+stream traffic above IS the real usage that warms the cache.
//   Cleanup: the probe account is deleted at the end (Task-399 doctrine).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PW = 'Probe400!live';
const TITLES = [
  { label: 'Obsession 2026', id: 'tt37287335', type: 'movie' },
  { label: 'Spider-Man (2002)', id: 'tt0145487', type: 'movie' },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// keys from .secrets (never hardcoded)
const keys = {};
for (const line of readFileSync('/home/z/my-project/.secrets/subtitle_keys.env', 'utf8').split('\n')) {
  // Task 402 wave 2: same parser fix as task400_verify_subkeys — accept the
  // *_API_KEY / *_API_TOKEN names and map by prefix; ^([A-Z]+) matched
  // nothing on the current .secrets shape.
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

// decodeTrackRef from the engine — attributes each track to its provider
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

const summarize = (body) => {
  const streams = Array.isArray(body?.streams) ? body.streams : [];
  const sources = new Set(streams.map((s) => s?.behaviorsHints?.indexer || s?.indexer || s?.name?.split('•')[0]?.trim() || '?'));
  return { count: streams.length, sources: sources.size };
};

// ── probe account: fail-open all sources + 45s + the 4 NEW keys ───────────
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
console.log(`probe account: ${uuid} (all-sources fail-open, max_timeout=45, 4 NEW keys installed)`);

const up = await jfetch(`${BASE}/api/config/update/${uuid}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: keyCfg }),
}, 90000);
console.log(`config publish (keys live): HTTP ${up.status}`);

// ── ① subtitle-keys E2E: real /subtitles rounds, refs → provider counts ──
console.log('\n=== ① subtitle-keys E2E (keyed providers through the live pipeline) ===');
const providerTotals = {};
for (const title of TITLES) {
  const res = await jfetch(`${BASE}/stremio/${uuid}/subtitles/${title.type}/${title.id}.json`);
  const tracks = Array.isArray(res.body?.subtitles) ? res.body.subtitles : [];
  const byProvider = {};
  let undecoded = 0;
  for (const tr of tracks) {
    const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(tr?.url || ''));
    let p = null;
    if (m) { try { p = decodeTrackRef(m[1])?.p || null; } catch { } }
    if (!p) p = 'undecoded';
    if (p === 'undecoded') undecoded++;
    byProvider[p] = (byProvider[p] || 0) + 1;
  }
  for (const [p, n] of Object.entries(byProvider)) providerTotals[p] = (providerTotals[p] || 0) + n;
  console.log(`${title.label}: HTTP ${res.status} ${res.ms}ms — ${tracks.length} tracks | by provider: ${JSON.stringify(byProvider)}${undecoded ? ` (${undecoded} undecoded)` : ''}`);
  await sleep(2000);
}
const keyed = ['subsource', 'subdl', 'wyzie', 'jimaku'];
const keyedHits = keyed.filter((p) => (providerTotals[p] || 0) > 0);
console.log(`\nKEYED-PROVIDER VERDICT: ${keyedHits.length}/4 keyed providers delivered tracks through the live pipeline: ${keyedHits.join(', ') || 'NONE'} | keyless totals: ${JSON.stringify(Object.fromEntries(Object.entries(providerTotals).filter(([p]) => !keyed.includes(p) && p !== 'undecoded')))}`);

// ── ② warm-cache convergence ladder (the Task-399 re-run) ────────────────
console.log('\n=== ② warm-cache convergence re-run (4-round ladder per title) ===');
const results = [];
for (const title of TITLES) {
  console.log(`\n=== ${title.label} (${title.id}) — 4-round ladder ===`);
  const rounds = [];
  for (let r = 1; r <= 4; r++) {
    const res = await jfetch(`${BASE}/stremio/${uuid}/stream/${title.type}/${title.id}.json`);
    const s = summarize(res.body);
    rounds.push({ r, ms: res.ms, ...s });
    console.log(`  R${r}: ${res.ms}ms wall | ${s.count} streams | ${s.sources} distinct sources`);
    await sleep(3000);
  }
  results.push({ title: title.label, rounds });
}

// cleanup
await jfetch(`${BASE}/api/config/delete-user/${uuid}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
}, 60000);
console.log('\nprobe account deleted.');

console.log('\n=== VERDICT LINES ===');
for (const { title, rounds } of results) {
  const c = rounds[0], w = rounds[rounds.length - 1];
  const over = rounds.filter((r) => r.ms > 47000).length;
  const best = Math.max(...rounds.map((r) => r.sources));
  console.log(`${title}: cold ${c.count}/${c.sources}src @${(c.ms / 1000).toFixed(1)}s → warm ${w.count}/${w.sources}src @${(w.ms / 1000).toFixed(1)}s | peak ${best} src | rounds over 47s: ${over}/4 ${over === 0 ? '(budget respected)' : '(overshoot)'}`);
  console.log(`  curve: ${rounds.map((r) => `R${r.r}=${r.sources}src/${(r.ms / 1000).toFixed(0)}s`).join(' → ')}`);
}
