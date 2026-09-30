#!/usr/bin/env node
// Task 147 prod verify — behavioral checks on the deployed instance.
// WAIT-FOR-DEPLOY: pass --wait to poll /debug/env's version marker + bootAt.
const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
const WAIT = process.argv.includes('--wait');

async function waitDeploy() {
  // The Task 147 commit redeploys Render; poll manifest version + a
  // /debug/source round for anisuge movie (only the new contract answers it).
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/debug/source/animesuge?type=movie&id=tt5311514`, { signal: AbortSignal.timeout(75000) });
      const j = await r.json();
      if (j.count > 0) { console.log(`deploy marker: animesuge movie n=${j.count} (new contract live)`); return true; }
    } catch { /* render waking */ }
    console.log(`wait ${i + 1}/40...`);
    await new Promise(r => setTimeout(r, 30000));
  }
  return false;
}

if (WAIT) { const ok = await waitDeploy(); if (!ok) console.log('WARN: deploy marker not seen, verifying anyway'); }

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

async function probe(sid, type, id) {
  try {
    const r = await fetch(`${BASE}/debug/source/${sid}?type=${type}&id=${id}`, { signal: AbortSignal.timeout(75000) });
    return r.json();
  } catch (e) { return { error: e.message }; }
}

// 1. animesuge movie contract (was always zero)
const asMovie = await probe('animesuge', 'movie', 'tt5311514');
check('animesuge movie revived', (asMovie.count || 0) > 0, `n=${asMovie.count}`);

// 2. moviesdrivev2 (was "No confident match" zero)
const md = await probe('moviesdrivev2', 'movie', 'tt1375666');
check('moviesdrivev2 revived', (md.count || 0) > 0, `n=${md.count}`);

// 3. zxcstream (was token 404/302 zero)
const zxc = await probe('zxcstream', 'movie', 'tt1375666');
check('zxcstream revived', (zxc.count || 0) > 0, `n=${zxc.count}`);

// 4. imdbplay (was universal 403 drop)
const imp = await probe('imdbplay', 'movie', 'tt1375666');
check('imdbplay revived', (imp.count || 0) > 0, `n=${imp.count}`);

// 5. pantyflix (was silent zero)
const pf = await probe('pantyflix', 'movie', 'tt1375666');
check('pantyflix revived', (pf.count || 0) > 0, `n=${pf.count}`);

// 6. verhdlink down-cache (fast honest zero, no hang)
{
  const t0 = Date.now();
  await probe('verhdlink', 'movie', 'tt1375666');
  const dt = Date.now() - t0;
  check('verhdlink fast-fail', dt < 12000, `${(dt / 1000).toFixed(1)}s (was 8-16s hang every resolve)`);
}

// 7. full movie round carries the revived sources + _src attribution
{
  const r = await fetch(`${BASE}/stream/movie/tt32820897.json`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(180000) });
  const j = await r.json();
  const st = j.streams || [];
  const bySrc = new Map();
  for (const s of st) bySrc.set(s._src || '(none)', (bySrc.get(s._src || '(none)') || 0) + 1);
  check('movie round returns streams', st.length > 20, `${st.length} cards, ${bySrc.size} sources`);
  check('cards carry _src attribution', st.filter(s => s._src).length === st.length, `${st.filter(s => s._src).length}/${st.length}`);
}

// 8. series round (anime sources wired)
{
  const r = await fetch(`${BASE}/stream/series/tt22248376:1:1.json`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(180000) });
  const j = await r.json();
  const st = j.streams || [];
  const srcs = new Set(st.map(s => s._src));
  const animeOk = ['anikage', 'animo', 'anichan', 'animegg', 'reanime', 'hianime'].filter(s => srcs.has(s));
  check('series round returns streams', st.length > 20, `${st.length} cards, ${srcs.size} sources`);
  check('anime sources wired in series round', animeOk.length >= 4, `${animeOk.length}: ${animeOk.join(',')}`);
}

console.log(`\n=== TASK 147 PROD VERIFY: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
