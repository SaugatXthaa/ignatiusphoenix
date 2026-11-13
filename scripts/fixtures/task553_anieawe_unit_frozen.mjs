// ═══ FROZEN ERA RECORD — Task 553 (2026-11-13) — NOT IN THE FLOOR/BATTERY ═══
// Self-boot unit for the UNREGISTERED Anieawe implementation (frozen verbatim
// as written before the no-ship revert). Its 83-source roster pins describe a
// state that NEVER SHIPPED, so the suite is intentionally not runnable against
// the tree (it expects src/source/Anieawe.js, which is frozen beside it). The
// shipped state (82 sources, no anieawe row) is guarded by task408's pins.
// Verdict + evidence: docs/task553_eawe_geo_fence_verdict.md.
//
// (#!/usr/bin/env node — shebang commented: the frozen banner above it made it a mid-file token)
// Task 553 — ani.eawe.me (Anieawe) source unit: the registry-sync laws and the
// wire contract the source ships under. The LIVE resolve/playability vectors
// are recorded in the worklog + scripts/anieawe_probe*.mjs (master 200, variant
// 200 with hls=1 propagation, segment MPEG-TS 0x47, /subfix WebVTT 200).
//
// A31-class note: the roster pins here ride the CURRENT truthful count
// (83 — anieawe joined); future joins re-aim them the same way.
//
// Self-boots its own instance on :7159 (the task408 pattern) so the suite is
// harness-independent: floor (7331), battery (7163) and standalone all run it
// byte-identically.

import { spawn } from 'child_process';

const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = 7159;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
const t = (name, cond, extra) => {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { fail++; console.log(`  FAIL ${name} — ${extra ?? ''}`); }
};

const server = spawn('node', ['src/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'ignore',
  detached: true,
});
let up = false;
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  try {
    const h = await (await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) })).json();
    if (h?.status === 'ok') { up = true; break; }
  } catch { /* boot wait */ }
}
if (!up) {
  console.error('FATAL: self-boot failed');
  try { process.kill(-server.pid); } catch {}
  process.exit(1);
}
try {
  const health = await (await fetch(`${BASE}/health`)).json();
  t('health: 83 sources (anieawe joined Task 553)', (health.sources || []).length === 83, (health.sources || []).length);
t('health: anieawe in boot roster', (health.sources || []).includes('anieawe'), 'roster');

const sj = await (await fetch(`${BASE}/sources.json`)).json();
const rows = sj.sources || sj;
const arr = Array.isArray(rows) ? rows : Object.values(rows);
t('/sources.json: 83 rows', arr.length === 83, arr.length);
const row = arr.find((s) => s.id === 'anieawe');
t('/sources.json: anieawe row present', !!row, 'row');
t('/sources.json: label Anieawe', row?.label === 'Anieawe', row?.label);
t('/sources.json: contentTypes movie+series', Array.isArray(row?.contentTypes) && row.contentTypes.includes('movie') && row.contentTypes.includes('series'), JSON.stringify(row?.contentTypes));
t('/sources.json: animeOnly true (auto-registered Task 110)', row?.animeOnly === true, row?.animeOnly);
t('/sources.json: tags ride the instance declaration', Array.isArray(row?.tags) && row.tags.includes('Anime') && row.tags.includes('Sub+Dub') && row.tags.includes('Subtitles'), JSON.stringify(row?.tags));

// Wire-contract pins: the source module's ship laws (grepped source — the
// same needle style the A31/A44 roster pins ride).
const { readFileSync } = await import('fs');
const src = readFileSync(new URL('../src/source/Anieawe.js', import.meta.url), 'utf8');
t('source: rides the Task-60 self-host wrapper (hls=1)', src.includes("searchParams.set('hls', '1')"), 'wrap');
t('source: /v2 engine endpoints pinned', src.includes("'/streams'") && src.includes("'/subtitles'"), 'endpoints');
t('source: audioAvailable not trusted (both legs probed)', src.includes("audio: 'sub'") && src.includes("audio: 'dub'"), 'legs');
t('source: embed rows dropped (the site law)', src.includes("format === 'embed'"), 'embed');
t('source: sub-lang thumbnail/sprite tracks filtered', src.includes('NON_SUB_TRACK'), 'filter');
t('source: AniList scoring guards the wrong-show class', src.includes('bestScore < 35') && src.includes('seasonYear'), 'scoring');
t('source: relay rows deduped sub-first', src.includes('seenRelay'), 'dedupe');
t('source: card cap + sub cap present', src.includes('CARD_CAP') && src.includes('SUB_CAP'), 'caps');
t('source: guardedProbe entry+final-hop asserts on scraper rungs', src.includes('assertPublicProbeEntry') && src.includes('assertPublicFinalHopUrl'), 'egress');
t('source: honest-zero on engine coverage gaps (no throw)', src.includes('return null; // 404 (engine coverage gap)'), 'zero');

console.log(`\ntask553_anieawe_unit: ${pass} pass, ${fail} fail`);
} finally {
  try { process.kill(-server.pid); } catch { /* already gone */ }
}
process.exit(fail ? 1 : 0);
