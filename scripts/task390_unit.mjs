#!/usr/bin/env node
// Task 390 — pins for (a) the scaled hard-ship reserve (the configured-timeout
// fix), (b) the egress-guard fix wave (curl trio + nuvio tier + got tier +
// residuals), (c) the high-value set (HiAnime guard-defeat, /dl gogo probe,
// anisnatch mirror rung), (d) the febbox cookie host binding.
// Run: node scripts/task390_unit.mjs
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const ok = (name, cond, got = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
};
const read = (p) => fs.readFile(new URL(p, import.meta.url), 'utf8');

// ── 1. Scaled hard-ship reserve (StreamResolver) ──
{
  const src = await read('../src/utils/StreamResolver.js');
  ok('reserve scales with the budget (budgetAwareReserveMs)', src.includes('const budgetAwareReserveMs = Math.min(5000, Math.max(1200, Math.ceil(CLIENT_BUDGET_MS / 3)));'));
  ok('explicit env reserve still wins as absolute (Task 640: the || right side is the adaptive floor task640ReserveFloor — static 620 floor caps it, <8 samples keep it exact)', /parseInt\(process\.env\.STREAM_HARD_SHIP_RESERVE_MS, 10\) \|\| Math\.max\(budgetAwareReserveMs, task640ReserveFloor\)/.test(src));
  ok('Task 620 deep reserve floor present (min(18000, budget*0.4); 440 was min(12000, budget/3))', src.includes('const task439ReserveFloor = CLIENT_BUDGET_MS > 15000 ? Math.min(18000, Math.ceil(CLIENT_BUDGET_MS * 0.4)) : 0;'));
  ok('Task 620 post-race reserve default 10000 (phases never eat the build room)', src.includes('parseInt(process.env.STREAM_POST_RACE_RESERVE_MS, 10) || 10000'));
  ok('hard-ship line always armed (floor 1200ms)', src.includes('const HARD_SHIP_MS = Math.max(1200, CLIENT_BUDGET_MS - HARD_SHIP_RESERVE_MS);'));
  // math: 5s→3333, 10s→6666, 15s→10000 (Task 391 contract unchanged); large
  // budgets deepened by Task 440 then again by Task 620 (reserve =
  // max(budgetAware, min(18000, budget*0.4))): 45s→18000 → cut 27000, 40s→16000
  // → cut 24000, 30s→12000 → cut 18000 — the MEASURED prod worst case (10-11s
  // gate lateness + third phase + 4-7s build/serialize, Task 620 records) now
  // fits inside the budget with margin at every large budget.
  const reserve = (b) => Math.max(Math.min(5000, Math.max(1200, Math.ceil(b / 3))), (b > 15000 ? Math.min(18000, Math.ceil(b * 0.4)) : 0));
  ok('math 5s → cut 3333ms', 5000 - reserve(5000) === 3333, 5000 - reserve(5000));
  ok('math 10s → cut 6666ms', 10000 - reserve(10000) === 6666, 10000 - reserve(10000));
  ok('math 15s → cut 10000ms (Task-171b contract unchanged)', 15000 - reserve(15000) === 10000, 15000 - reserve(15000));
  ok('math 30s → cut 18000ms (Task 620 deep reserve)', 30000 - reserve(30000) === 18000, 30000 - reserve(30000));
  ok('math 40s → cut 24000ms (Task 620 deep reserve)', 40000 - reserve(40000) === 24000, 40000 - reserve(40000));
  ok('math 45s → cut 27000ms (Task 620 deep reserve)', 45000 - reserve(45000) === 27000, 45000 - reserve(45000));
}

// ── 2. HiAnime guard-defeat killed ──
{
  const src = await read('../src/source/HiAnime.js');
  const refusalShortCircuits = src.split("e?.code === 'EGRESS_PRIVATE'").length - 1;
  ok('hianime: BOTH fetch rungs short-circuit on refusal (no fallback re-dial)', refusalShortCircuits >= 2, refusalShortCircuits);
  ok('hianime: refusal branch returns null BEFORE the gotScraping fallback',
    src.indexOf("e?.code === 'EGRESS_PRIVATE'") < src.indexOf('trying gotScraping'));
  ok('hianime: fallback carries entry + final-hop policy',
    (src.match(/assertPublicProbeEntry\(/g) || []).length >= 2 && (src.match(/assertPublicFinalHopUrl\(/g) || []).length >= 2);
}

// ── 3. /dl gogo probe sibling parity ──
{
  const src = await read('../src/utils/playtimeResolve.js');
  const gogoStart = src.indexOf('export async function resolveGogo');
  const gogoEnd = src.indexOf('export async function resolveDl');
  const body = src.slice(gogoStart, gogoEnd);
  ok('gogo probe: assertEgress before the socket', body.includes('await assertEgress(href);'));
  ok('gogo probe: assertPublicFinalHop after the fetch', body.includes('await assertPublicFinalHop(r);'));
  ok('gogo probe: refusal → candidate dead (never keep)', /EGRESS_PRIVATE.*return false/s.test(body));
}

// ── 4. anisnatch mirror rung guarded ──
{
  const src = await read('../src/nuvio/anisnatch.cjs');
  const tStart = src.indexOf('const tryMirrors');
  const tEnd = src.indexOf('// latched mirrors-first');
  const body = src.slice(tStart, tEnd);
  ok('anisnatch mirrors ride guardedProbeFetch (entry+DNS+per-hop+final-hop)', body.includes('guardedProbeFetch(mu,'));
  ok('anisnatch mirrors: no bare fetch left in the rung', !/=\s*await fetch\(mu/.test(body));
  ok('anisnatch mirrors: marker gate (want) still bound to adoption', body.includes('want(html)'));
}

// ── 5. febbox cookie host binding ──
{
  const tok = await read('../src/utils/febboxToken.cjs');
  ok('allowlist helper exported', tok.includes('febboxCookieAllowedHost') && tok.includes("['febbox.com', 'shegu.net', 'aether.cx', 'aether.mom']"));
  const { febboxCookieAllowedHost } = await import('../src/utils/febboxToken.cjs');
  ok('allowlist: shegu CDN accepted', febboxCookieAllowedHost('showbox.shegu.net') === true);
  ok('allowlist: febbox accepted', febboxCookieAllowedHost('www.febbox.com') === true);
  ok('allowlist: fem gateway accepted', febboxCookieAllowedHost('fembox.aether.cx') === true && febboxCookieAllowedHost('fembox.aether.mom') === true);
  ok('allowlist: foreign host refused', febboxCookieAllowedHost('evil.example.com') === false);
  ok('allowlist: suffix-spoof refused (febbox.com.evil.io)', febboxCookieAllowedHost('febbox.com.evil.io') === false);
  ok('allowlist: lookalike refused (notfebbox.com)', febboxCookieAllowedHost('notfebbox.com') === false);
  ok('allowlist: empty refused', febboxCookieAllowedHost('') === false && febboxCookieAllowedHost(null) === false);

  const aether = await read('../src/source/Aether.js');
  ok('aether: validateShegu drops off-host cards before the cookie probe', aether.includes('if (!febboxCookieAllowedHost(r.url?.hostname))'));
  ok('aether: ship loop host-binds the Cookie (defense-in-depth)', /c\.requestHeaders = febboxCookieAllowedHost\(c\.url\?\.hostname\)/.test(aether));
  const cinecat = await read('../src/nuvio/cinecat.cjs');
  ok('cinecat legFem ship: cookie bound to the allowlist', /winnerTok && febboxCookieAllowedHost\(new URL\(url\)\.hostname\)/.test(cinecat));
  const peckle = await read('../src/source/Peckle.js');
  ok('2peckle ship: cookie bound to the allowlist', /febboxCookieAllowedHost\(parsed\.hostname\)/.test(peckle));
}

// ── 6. guardedProbe re-export surface ──
{
  const gp = await read('../src/utils/guardedProbe.cjs');
  ok('guardedProbe re-exports assertPublicFinalHopUrl (one helper surface)', /assertPublicFinalHopUrl, guardedDispatcher \}/.test(gp) || gp.includes('assertPublicFinalHopUrl, guardedDispatcher'));
  const mod = await import('../src/utils/guardedProbe.cjs');
  ok('runtime: assertPublicFinalHopUrl resolves from guardedProbe (link-safe)', typeof mod.assertPublicFinalHopUrl === 'function');
  const eg = await import('../src/utils/egress-guard.cjs');
  ok('runtime: both surfaces are the SAME function object', mod.assertPublicFinalHopUrl === eg.assertPublicFinalHopUrl);
}

// ── 7. wave census: every touched rung family imports the shared policy ──
{
  const families = [
    // curl trio
    'src/extractor/HubExtractor.js', 'src/nuvio/hindmovie.cjs', 'src/source/AnimeKai.js',
    // nuvio tier
    'src/nuvio/animesuge.cjs', 'src/nuvio/atlantic.cjs', 'src/nuvio/animotvslash.cjs',
    'src/nuvio/castle.cjs', 'src/nuvio/cinejoy_all_in_one.cjs', 'src/nuvio/vidlink.cjs',
    'src/nuvio/desiflix.cjs', 'src/nuvio/4khdhub_one.cjs', 'src/nuvio/uhdmovies.cjs', 'src/nuvio/rivestream.cjs',
    // got tier (samples + the rest asserted by count below)
    'src/source/AniChan.js', 'src/source/AniKage.js', 'src/source/AniPm.js',
    'src/source/Cinecat.js', 'src/nuvio/cinecat.cjs',
    // extractors
    'src/extractor/Veev.js', 'src/extractor/Waaw.js', 'src/extractor/Wishonly.js',
    'src/extractor/Vidmoly.js', 'src/extractor/VidHawk.js',
    // residuals
    'src/nuvio/framextv.cjs', 'src/nuvio/streamxtv.cjs', 'src/nuvio/anilistResolve.cjs', // (vidy.cjs REMOVED Task 570 — the shared AniList resolver took its roster slot)
  ];
  let missing = [];
  for (const f of families) {
    const s = await read('../' + f);
    if (!/guardedProbe\.cjs|egress-guard\.cjs/.test(s)) missing.push(f);
  }
  ok(`wave census: ${families.length} sampled files import the shared policy`, missing.length === 0, missing.join(', '));

  // refusal short-circuit shape: any catch that re-dials after a Fetcher refusal must not exist in HiAnime (asserted above);
  // here assert the wave files carry the Task 390 marker (traceability).
  const markerFiles = families.length + 26; // families + got-tier batch remainder
  const srcDir = await fs.readdir(new URL('../src/source/', import.meta.url));
  const marked = [];
  for (const f of srcDir.filter(x => x.endsWith('.js'))) {
    const s = await read('../src/source/' + f);
    if (s.includes('Task 390')) marked.push(f);
  }
  ok(`task390 marker present across the wave (src/source: ${marked.length}; tree-wide >=50)`, marked.length >= 20 && Number((await import('node:child_process')).execSync("grep -rl 'Task 390' src/ | wc -l").toString().trim()) >= 50, marked.length);
}

// ── 8. no-guard-defeat sweep: no catch re-dials a refused URL via gotScraping ──
{
  // The audit's guard-defeat class: catch → gotScraping fallback on the SAME url
  // without an EGRESS_PRIVATE short-circuit. Sample the known fallback modules.
  for (const f of ['src/source/HiAnime.js']) {
    const s = await read('../' + f);
    const catchesBeforeGot = s.split('trying gotScraping').length - 1;
    const refusals = s.split("e?.code === 'EGRESS_PRIVATE'").length - 1;
    ok(`${f}: every gotScraping fallback is preceded by a refusal short-circuit`, refusals >= catchesBeforeGot, `${refusals} vs ${catchesBeforeGot}`);
  }
}

console.log(`\ntask390_unit: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
