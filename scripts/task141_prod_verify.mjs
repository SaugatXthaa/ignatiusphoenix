#!/usr/bin/env node
// Task 141 — PROD verify: self-host wrapper rescue live on Render + real
// stream rounds against prod (the user gate: "Make sure every playable
// streams returns" / "check if streams are returning or not").
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';

let pass = 0, fail = 0;
function check(label, ok, detail = '') {
  if (ok) { pass++; console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`  ✗ FAIL: ${label}${detail ? ` — ${detail}` : ''}`); }
}

// ── wait for the new deploy (v=131 assets) ──
console.log(`waiting for deploy at ${BASE} …`);
let deployed = false;
for (let i = 0; i < 40; i++) {
  try {
    const html = await (await fetch(`${BASE}/configure`, { signal: AbortSignal.timeout(20000) })).text();
    if (html.includes('configure.js?v=131')) { deployed = true; break; }
  } catch { /* still restarting */ }
  await new Promise(r => setTimeout(r, 15000));
}
check('deploy live (v=131 assets served)', deployed);
if (!deployed) { console.log('deploy never came up'); process.exit(1); }

const manifest = await (await fetch(`${BASE}/manifest.json`)).json();
check('manifest OK', !!manifest.id, `${manifest.id || ''}`);

const SELF_HOST_RE = /\/(proxy|range-proxy|reanime-proxy)/;

async function streamRound(type, id) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const t0 = Date.now();
      const res = await fetch(`${BASE}/stream/${type}/${id}.json`, { signal: AbortSignal.timeout(120_000) });
      const body = await res.json();
      return { streams: body.streams || [], ms: Date.now() - t0, attempt };
    } catch (e) {
      console.log(`  … attempt ${attempt} failed (${String(e).slice(0, 80)}), retrying`);
      await new Promise(r => setTimeout(r, 10000));
    }
  }
  return { streams: [], ms: 0, attempt: 3 };
}

console.log('\n== real stream rounds against prod ==');
const movie = await streamRound('movie', 'tt1375666');
check('movie streams returned', movie.streams.length > 0, `${movie.streams.length} in ${(movie.ms / 1000).toFixed(1)}s`);
const mProxied = movie.streams.filter(s => SELF_HOST_RE.test(s.url || ''));
const mExtSelfHost = movie.streams.filter(s => SELF_HOST_RE.test(s.externalUrl || ''));
check('movie: ZERO self-host cards externalized', mExtSelfHost.length === 0, `${mProxied.length} proxied playable cards`);
check('movie: every card named', movie.streams.every(s => s.name));

const series = await streamRound('series', 'tt0903747%3A1%3A1');
check('series streams returned', series.streams.length > 0, `${series.streams.length} in ${(series.ms / 1000).toFixed(1)}s`);
const sProxied = series.streams.filter(s => SELF_HOST_RE.test(s.url || ''));
const sExtSelfHost = series.streams.filter(s => SELF_HOST_RE.test(s.externalUrl || ''));
check('series: ZERO self-host cards externalized', sExtSelfHost.length === 0, `${sProxied.length} proxied playable cards`);
check('series: every card named', series.streams.every(s => s.name));

console.log('\n== wrapper-emitting sources on prod ==');
const imdbplayCards = [...movie.streams, ...series.streams].filter(s => /IMDBPlay/i.test(s.name));
check('imdbplay cards playable (not externalUrl)', imdbplayCards.length === 0 || imdbplayCards.every(s => s.url), `${imdbplayCards.length} cards`);

console.log(`\ntask141_prod_verify: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
