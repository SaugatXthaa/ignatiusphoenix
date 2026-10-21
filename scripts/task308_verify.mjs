#!/usr/bin/env node
// Task 308 acceptance probes — run against ANY running instance (local or prod):
//   node scripts/task308_verify.mjs [baseURL]   (default http://localhost:7140)
//
// Checks:
//   1. /health + VERSION 1.9.104
//   2. Aether card titles for Obsession (tt37287335) = movie title, not FemBox branding
//   3. Mapple playlist through /proxy → 200 #EXTM3U (was 403) + child URLs carry nua=1
//   4. One variant playlist followed → still 200 + nua=1 propagated

const base = (process.argv[2] || 'http://localhost:7140').replace(/\/+$/, '');
const OB = 'tt37287335'; // Obsession (2026) — probe title from user screenshot
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
  cond ? pass++ : fail++;
};

const j = async (u) => { const r = await fetch(u, { headers: { accept: 'application/json' } }); return { st: r.status, body: await r.json() }; };

// ---- 1. health + version ----
try {
  const { st, body: health } = await j(`${base}/health`);
  ok('/health 200 ok', st === 200 && health.status === 'ok');
  ok('VERSION 1.9.104', /1\.9\.104/.test(String(health.version || '')), `got ${health.version}`);
} catch (e) { ok('/health reachable', false, e.message); }

// ---- 2. stream round + aether titles ----
let mapple = [], aether = [];
try {
  const { st, body: sj } = await j(`${base}/stream/movie/${OB}.json`);
  const streams = sj.streams || [];
  const isMapple = (s) => /mapple/i.test(s.name || '') || /jordanblackwell|mapple\.fun/i.test(s.url || '');
  const isAether = (s) => /aether/i.test(s.name || '') || /febbox|shegu/i.test(s.url || '') || /febbox|fembox/i.test(s.title || '');
  mapple = streams.filter(isMapple);
  aether = streams.filter(isAether);
  console.log(`stream round: ${st}, streams=${streams.length}, mapple=${mapple.length}, aether=${aether.length}`);
  ok('aether cards present', aether.length > 0, `${aether.length}`);
  for (const s of aether) {
    const t = String(s.title || '').toLowerCase();
    ok(`aether title=movie title: "${t.slice(0, 60)}"`, t.includes('obsession') && !/fembox|femboy|aether •/.test(t));
  }
} catch (e) { ok('/stream round', false, e.message); }

// ---- 3+4. mapple playback through /proxy ----
let probed = 0;
for (const s of mapple.slice(0, 2)) {
  if (!s.url) continue;
  probed++;
  try {
    const r = await fetch(s.url, { redirect: 'follow' });
    const body = await r.text();
    const upId = (s.url.match(/url=([^&]+)/) || [])[1] || '';
    const good = r.status === 200 && body.trimStart().startsWith('#EXTM3U');
    ok(`mapple playlist 200 #EXTM3U (${decodeURIComponent(upId).slice(0, 70)}…, http ${r.status}, ${body.length}B)`, good, r.status === 403 ? 'STILL 403' : '');
    if (good) {
      ok('rewritten child URLs carry nua=1', body.includes('nua=1'));
      const child = (body.split('\n').find((l) => l.trim() && !l.startsWith('#')) || '').trim();
      if (child.startsWith('http')) {
        const r2 = await fetch(child, { redirect: 'follow' });
        const b2 = await r2.text();
        ok(`variant fetch 200 (http ${r2.status}, ${b2.length}B)`, r2.status === 200);
        if (b2.trimStart().startsWith('#EXTM3U')) ok('variant children also nua=1', b2.includes('nua=1'));
      }
    }
  } catch (e) { ok('mapple playlist fetch', false, e.message); }
}
ok('mapple cards present', mapple.length > 0, `${mapple.length} cards, ${probed} probed`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
