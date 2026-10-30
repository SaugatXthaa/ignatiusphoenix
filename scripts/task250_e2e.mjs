#!/usr/bin/env node
// Task 250 — E2E: the rebuilt an!koto chain (anikototv.com) through the REAL
// source + extractor + resolver paths on a fresh local server.
//
//   [1] /debug/source/anikoto — JJK S1E1 → sub+dub megaplay embed rows
//   [2] /debug/source/anikototv — JJK S1E1 → same chain, series-only source
//   [3] /stream JJK S1E1 merged — anikoto cards resolve via the Megaplay
//       extractor into playable /proxy cards WITH subtitle tracks
//   [4] /stream JJK S2E1 merged — season-marker row pick (its own catalog row)
//   [5] anikoto debug — Frieren S1E1 / One Piece S1E1 / Mugen Train (movie)
//   [6] non-anime honesty — anikoto returns ZERO for Breaking Bad S1E1
//   [7] playback proof — anikoto card m3u8 tree + subtitle through /proxy
//   [8] boot log carries zero errors/stack traces
// Run: node scripts/task250_e2e.mjs   (boots its own server on :7250)

import { spawn } from 'child_process';
import { setTimeout as sleep } from 'timers/promises';

const PORT = 7250;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

const server = spawn('node', ['src/index.js'], {
  cwd: '/home/z/my-project/phoenix-analysis',
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const logChunks = [];
server.stdout.on('data', (d) => logChunks.push(d));
server.stderr.on('data', (d) => logChunks.push(d));

let up = false;
for (let i = 0; i < 30; i++) {
  await sleep(1000);
  try {
    const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
    if (r.ok) { up = true; break; }
  } catch { /* not yet */ }
}
t('server booted', up);
if (!up) { console.log([...logChunks].join('').slice(-3000)); process.exit(1); }

async function getJson(url, timeoutMs = 90000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  try { return { status: r.status, json: JSON.parse(text) }; }
  catch { return { status: r.status, text: text.slice(0, 400) }; }
}
const httpify = (u) => String(u || '').replace(`https://127.0.0.1:${PORT}`, `http://127.0.0.1:${PORT}`);

async function debugSource(sourceId, id, type = 'series') {
  const { json } = await getJson(`${BASE}/debug/source/${sourceId}?type=${type}&id=${encodeURIComponent(id)}`);
  return json || {};
}
// /debug/source response: {source,type,id,durationMs,logs,count,results:[{url,meta}]}
const debugRows = (d) => (Array.isArray(d?.results) ? d.results : []);

// ── [1][2] per-source debug probes ───────────────────────────────────────────
console.log('\n[1] anikoto debug — JJK S1E1');
{
  const d = await debugSource('anikoto', 'tt12343534:1:1');
  const rows = debugRows(d);
  const embeds = rows.filter((r) => /megaplay\.buzz\/stream\/s-\d+/.test(r.url || ''));
  const subs = embeds.filter((r) => /\(Sub ·/.test(r.meta?.title || ''));
  const dubs = embeds.filter((r) => /\(Dub ·/.test(r.meta?.title || ''));
  t(`anikoto mints megaplay embeds (${embeds.length}) in ${d.durationMs}ms`, embeds.length >= 1, d.error || '');
  t('anikoto has SUB row(s)', subs.length >= 1);
  t('anikoto has DUB row(s)', dubs.length >= 1);
}

console.log('\n[2] anikototv debug — JJK S1E1');
{
  const d = await debugSource('anikototv', 'tt12343534:1:1');
  const rows = debugRows(d).filter((r) => /megaplay\.buzz\/stream\/s-\d+/.test(r.url || ''));
  t(`anikototv mints megaplay embeds (${rows.length}) in ${d.durationMs}ms`, rows.length >= 1, d.error || '');
}

// ── [3] merged /stream round — extractor + resolver + subs ───────────────────
console.log('\n[3] merged /stream JJK S1E1');
{
  const { json } = await getJson(`${BASE}/stream/series/tt12343534:1:1.json`);
  const streams = json?.streams || [];
  const ours = streams.filter((s) => (s.title || '').includes('· s-') && /JUJUTSU KAISEN/i.test((s.title || '') + (s.name || '')));
  t(`anikoto cards in merged round (${ours.length})`, ours.length >= 2);
  t('cards are /proxy-wrapped', ours.every((s) => (s.url || '').includes('/proxy?')) && ours.length >= 2);
  t('cards carry subtitle tracks', ours.filter((s) => (s.subtitles || []).length > 0).length >= 1);
  const subDub = ours.filter((s) => /Sub|Dub/.test(s.title || ''));
  t('sub+dub labeled', subDub.length >= 2);
}

// ── [4] JJK S2E1 merged — season-marker row ──────────────────────────────────
console.log('\n[4] merged /stream JJK S2E1');
{
  const { json } = await getJson(`${BASE}/stream/series/tt12343534:2:1.json`);
  const streams = json?.streams || [];
  const ours = streams.filter((s) => (s.title || '').includes('S02E01') && (s.title || '').includes('· s-'));
  t(`S2 anikoto cards (${ours.length})`, ours.length >= 2);
  t('S2 cards carry subs', ours.filter((s) => (s.subtitles || []).length > 0).length >= 1);
}

// ── [5] more titles ──────────────────────────────────────────────────────────
console.log('\n[5] Frieren S1E1 / One Piece S1E1 / Mugen Train (movie)');
{
  const fr = await debugSource('anikoto', 'tt22248376:1:1');
  t(`frieren embeds (${debugRows(fr).length})`, debugRows(fr).length >= 1, fr.error || '');
  const op = await debugSource('anikoto', 'tt0388629:1:1');
  t(`one piece embeds (${debugRows(op).length})`, debugRows(op).length >= 1, op.error || '');
  const mt = await debugSource('anikoto', 'tt11032374', 'movie');
  t(`mugen train movie embeds (${debugRows(mt).length})`, debugRows(mt).length >= 1, mt.error || '');
}

// ── [6] non-anime honesty ────────────────────────────────────────────────────
console.log('\n[6] anikoto — Breaking Bad S1E1 (must be zero)');
{
  const d = await debugSource('anikoto', 'tt0903747:1:1');
  t(`breaking bad → honest zero (${debugRows(d).length})`, debugRows(d).length === 0, d.error || '');
}

// ── [7] playback proof through /proxy ────────────────────────────────────────
console.log('\n[7] playback proof (m3u8 tree + subtitle via /proxy)');
{
  const { json } = await getJson(`${BASE}/stream/series/tt12343534:1:1.json`);
  const streams = json?.streams || [];
  const card = streams.find((s) => (s.title || '').includes('Sub · s-') && (s.subtitles || []).length > 3);
  t('found a Sub card with subs', !!card);
  if (card) {
    const m = await fetch(httpify(card.url), { signal: AbortSignal.timeout(30000) });
    const mt = await m.text();
    t(`master m3u8 via /proxy (${m.status})`, m.status === 200 && mt.trimStart().startsWith('#EXTM3U'));
    const variant = mt.split('\n').filter((l) => l && !l.startsWith('#'))[0];
    let okTree = false, segs = 0;
    if (variant) {
      const v = await fetch(httpify(new URL(variant, card.url).href), { signal: AbortSignal.timeout(30000) });
      const vt = await v.text();
      const segLines = vt.split('\n').filter((l) => l && !l.startsWith('#'));
      segs = segLines.length;
      if (segLines[0]) {
        const s0 = await fetch(httpify(new URL(segLines[0], new URL(variant, card.url).href).href), {
          headers: { Range: 'bytes=0-65535' }, signal: AbortSignal.timeout(30000),
        });
        okTree = v.status === 200 && vt.trimStart().startsWith('#EXTM3U') && s0.status === 200;
      }
    }
    t(`variant+segment playable (segments=${segs})`, okTree);
    const sub = await fetch(httpify(card.subtitles[0].url), { signal: AbortSignal.timeout(30000) });
    const st = await sub.text();
    t(`subtitle VTT clean (${sub.status}, ${st.length}B)`, sub.status === 200 && (st.includes('WEBVTT') || st.includes('-->')) && !/visit |hoofoot/i.test(st));
  }
}

// ── [8] boot hygiene ─────────────────────────────────────────────────────────
const logText = logChunks.join('');
t('no unhandled errors in log', !/Unhandled promise rejection|TypeError:|ReferenceError:/.test(logText),
  (logText.match(/(TypeError|ReferenceError)[^\n]*/) || [''])[0].slice(0, 120));

server.kill('SIGKILL');
console.log(`\n==== task250_e2e: ${pass} pass / ${fail} fail ====`);
process.exit(fail === 0 ? 0 : 1);
