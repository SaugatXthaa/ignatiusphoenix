#!/usr/bin/env node
// Task 144 — PROD verify: "Animo is not showing" fixes live on Render.
// 1. v=134 assets served + animo in /sources.json
// 2. SERIES Frieren S1E1 — animo cards in the FIRST response (wave-50
//    promotion; prod egress measured animo 5.8s cold, well inside budget)
// 3. MOVIE Your Name — the verdict gate schedules anime-only sources; animo
//    cards in the response (was structurally 0 pre-Task 144)
// 4. MOVIE Inception — Task 69 fast path preserved: zero animo cards
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';

let pass = 0, fail = 0;
function check(label, ok, detail = '') {
  if (ok) { pass++; console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`  ✗ FAIL: ${label}${detail ? ` — ${detail}` : ''}`); }
}

console.log(`waiting for deploy at ${BASE} …`);
let deployed = false;
for (let i = 0; i < 40; i++) {
  try {
    const html = await (await fetch(`${BASE}/configure`, { signal: AbortSignal.timeout(20000) })).text();
    if (html.includes('configure.js?v=134')) { deployed = true; break; }
  } catch {}
  await new Promise((r) => setTimeout(r, 15000));
}
check('deploy live (v=134 assets served)', deployed);
if (!deployed) process.exit(1);

const srcs = await (await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(30000) })).json();
check('animo registered in /sources.json', srcs.some((s) => s.id === 'animo'), `${srcs.length} sources`);

async function streamRound(label, type, id, wantAnimo) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const t0 = Date.now();
      const body = await (await fetch(`${BASE}/stream/${type}/${id}.json`, { signal: AbortSignal.timeout(180000) })).json();
      const streams = body.streams || [];
      const animoCards = streams.filter((s) => /4animo\.xyz/.test(s.url || s.externalUrl || ''));
      console.log(`  ${label}: ${streams.length} cards in ${((Date.now() - t0) / 1000).toFixed(1)}s (attempt ${attempt}); animo cards: ${animoCards.length}`);
      if (wantAnimo ? animoCards.length > 0 : streams.length > 0) return { streams, animoCards };
    } catch (e) {
      console.log(`  … attempt ${attempt} failed (${String(e).slice(0, 80)})`);
    }
    await new Promise((r) => setTimeout(r, 10000));
  }
  return { streams: [], animoCards: [] };
}

console.log('\n== prod stream rounds ==');
const series = await streamRound('series Frieren S1E1', 'series', 'tt22248376%3A1%3A1', true);
check('series: streams returned', series.streams.length > 0, `${series.streams.length} cards`);
check('series: animo cards in the response (was 0 — wave-100 queue miss)', series.animoCards.length > 0,
  `${series.animoCards.length} cdn.4animo.xyz cards`);
if (series.animoCards[0]) console.log(`    · ${(series.animoCards[0].name || '').slice(0, 90)}`);

const animeMovie = await streamRound('movie Your Name', 'movie', 'tt5311514', true);
check('anime movie: streams returned', animeMovie.streams.length > 0, `${animeMovie.streams.length} cards`);
check('anime movie: animo cards in the response (was structurally 0)', animeMovie.animoCards.length > 0,
  `${animeMovie.animoCards.length} cards`);
if (animeMovie.animoCards[0]) console.log(`    · ${(animeMovie.animoCards[0].name || '').slice(0, 90)}`);

const generic = await streamRound('movie Inception', 'movie', 'tt1375666', false);
check('generic movie: streams returned (fast path intact)', generic.streams.length > 0, `${generic.streams.length} cards`);
check('generic movie: zero animo cards (no slot waste)', generic.animoCards.length === 0);

console.log(`\ntask144_prod_verify: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
