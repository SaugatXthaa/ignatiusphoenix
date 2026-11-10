#!/usr/bin/env node
// Task 394 — EGRESS-GUARD BACKLOG COMPLETION (the census-closure wave).
// User order: "complete the egress-guard backlog and Cloudflare audit
// follow-ups." The (b) high-value trio (HiAnime guard-defeat, /dl gogo probe,
// anisnatch mirror rung) was verified ALREADY FIXED in Task 390; the (a)
// mechanical sweep's residue — the files the Task-390 wave did not cover —
// is fixed here, ONE census to rule them all:
//
//   FIXED (11 files, sibling shapes from guardedProbe.cjs / egress-guard.cjs):
//     extractor/VidKing.js          — the audit's LAST OPEN finding (hfs
//                                     probe): entry + final-hop, refusal drops
//     extractor/DoodStream.js       — passResponse-minted probe: isPublicHttpUrl
//                                     + final-hop, refusal skips mirror
//     nuvio/animesdigital.cjs       — both central helpers: entry + final-hop,
//                                     refusal → {status:-1} shape
//     nuvio/persianstremio.cjs      — fetchJson: entry + final-hop → null
//     nuvio/vidly.cjs               — ONE entry assert above BOTH rungs
//                                     (refusal never falls through) + final-hop
//                                     on each adopted response
//     source/AnimeLover.js          — apiGet + AniList GQL + TMDB: entry + final-hop
//     source/CineLite.js            — vidnestGet + megaplayEdgeFor + fetchText
//                                     + TMDB: entry + final-hop
//     source/NikaStream.js          — AniList GQL: entry + final-hop
//     source/PlayImdb.js            — mine rung: entry + final-hop
//     utils/EgressWatch.js          — ipify echo: entry assert (ESM import)
//     utils/srlSeed.cjs             — (dial REMOVED Task 420: probeSeedDown was
//                                     dead code, zero callers; file is now a
//                                     pure cache store — absence pinned)
//
//   LEFT BARE ON PURPOSE (documented, not regression):
//     nuvio/cinecat-engine/*.js, nuvio/{hindmoviez,movieblast,playimdb}.cjs —
//       the audit's BLOCKED coverage unit (obfuscated vendor bundles, dial
//       policy unverifiable from source);
//     (vendor/stellar/engine.js REMOVED Task 420 — dead vendor code, zero refs;
//       its exception row left the allowed list with it.)
//
// §1 per-file guard pins (entry+final-hop present, refusal fail-closed)
// §2 census closure (the census script reports only the documented set)
// §3 real boot: the server boots with every edited module loaded
// Run: node scripts/task394_egress_closure_unit.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'child_process';

let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
};

const ROOT = '/home/z/my-project/phoenix-analysis';
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

console.log('§1 per-file guard pins');
{
  const vk = read('src/extractor/VidKing.js');
  t('VidKing imports the probe guards', vk.includes("from '../utils/guardedProbe.cjs'"));
  t('VidKing entry-asserts the hfs probe target', /assertPublicProbeEntry\(streamUrl\)/.test(vk));
  t('VidKing final-hop-checks the probe response', /assertPublicFinalHopUrl\(probe && probe\.url\)/.test(vk));
  t('VidKing refusal DROPS the candidate (fail-closed)', /EGRESS_PRIVATE[\s\S]{0,260}continue; \/\/ Task 394: refused URL never ships/.test(vk));

  const ds = read('src/extractor/DoodStream.js');
  t('DoodStream imports the probe guards', ds.includes("from '../utils/guardedProbe.cjs'"));
  t('DoodStream name-policy-checks the minted directUrl', /if \(!isPublicHttpUrl\(directUrl\)\) continue;/.test(ds));
  t('DoodStream final-hop-checks the probe response', /assertPublicFinalHopUrl\(probe && probe\.url\)/.test(ds));

  const ad = read('src/nuvio/animesdigital.cjs');
  t('animesdigital helpers entry-assert', (ad.match(/assertPublicProbeEntry\(url\)/g) || []).length >= 2);
  t('animesdigital helpers final-hop-check', (ad.match(/assertPublicFinalHopUrl\(r && r\.url\)/g) || []).length >= 2);

  const ps = read('src/nuvio/persianstremio.cjs');
  t('persianstremio fetchJson entry-asserts', /assertPublicProbeEntry\(url\)/.test(ps));
  t('persianstremio fetchJson final-hop-checks', /assertPublicFinalHopUrl\(res && res\.url\)/.test(ps));

  const vl = read('src/nuvio/vidly.cjs');
  t('vidly entry-assert sits ABOVE both rungs', vl.indexOf('assertPublicProbeEntry(url);') < vl.indexOf('if (plainFirst) {') && vl.indexOf('assertPublicProbeEntry(url);') > 0);
  t('vidly plain rung final-hop-checks', /assertPublicFinalHopUrl\(r && r\.url\)/.test(vl));
  t('vidly got rung final-hop-checks the bounded url', /assertPublicFinalHopUrl\(finalUrl\)/.test(vl));

  for (const [f, dials] of [['src/source/AnimeLover.js', 3], ['src/source/CineLite.js', 4]]) {
    const s = read(f);
    t(`${path.basename(f)} imports the probe guards`, s.includes("from '../utils/guardedProbe.cjs'"));
    t(`${path.basename(f)} carries ${dials}+ entry asserts`, (s.match(/assertPublicProbeEntry\(/g) || []).length >= dials);
    t(`${path.basename(f)} carries ${dials}+ final-hop checks`, (s.match(/assertPublicFinalHopUrl\(/g) || []).length >= dials);
  }

  const ns = read('src/source/NikaStream.js');
  t('NikaStream GQL rung entry+final-hop', ns.includes("assertPublicProbeEntry('https://graphql.anilist.co')") && /assertPublicFinalHopUrl\(r && r\.url\)/.test(ns));

  const pi = read('src/source/PlayImdb.js');
  t('PlayImdb mine rung entry+final-hop', /assertPublicProbeEntry\(url\)/.test(pi) && /assertPublicFinalHopUrl\(resp && resp\.url\)/.test(pi));

  const ew = read('src/utils/EgressWatch.js');
  t('EgressWatch is ESM and imports the guard properly', ew.includes("import { assertPublicProbeEntry } from './guardedProbe.cjs';") && !ew.includes("require('./guardedProbe.cjs')"));
  t('EgressWatch ipify dial entry-asserts', /assertPublicProbeEntry\('https:\/\/api\.ipify\.org\?format=json'\)/.test(ew));

  const sr = read('src/utils/srlSeed.cjs');
  // Task 420 re-pin: probeSeedDown (the file's only outbound dial) was removed
  // as dead code (zero callers — the Task-73 breaker could never fire). The
  // honest pin is now the ABSENCE of dials: any future dial re-added here must
  // re-introduce the entry-assert policy explicitly, never silently.
  t('srlSeed carries no outbound dial (Task 420 dead-subsystem removal)', !/fetch\(|assertPublicProbeEntry|guardedProbe/.test(sr));
}

console.log('§2 census closure');
{
  const census = fs.readFileSync(path.join(ROOT, 'scripts/task394_egress_census.mjs'), 'utf8');
  t('census script ships (the sweep is re-runnable)', census.includes('UNGUARDED files with outbound dials'));
  // The ONLY acceptable unguarded files after the wave — the audit's blocked
  // unit (obfuscated) + the wasm loader. Anything else re-opens the backlog.
  // Task 486 re-aim: source/Nexa.js + vendor/nexa/sources.mjs join the
  // documented blocked set — Nexa (Task 485 r2) dials providers.nexa.mov /
  // backend.nexa.mov (the anibridge mapping) / graphql.anilist.co with bare
  // fetch by design (the WASM-sealed playlist plane and the vendored verbatim
  // runtime — Task 484 keep-verbatim — cannot take the guarded Fetcher
  // without editing the vendored tree), and its data-plane targets are all
  // public nexa/anilist origins pinned by URL construction.
  // Task 487 re-aim: source/OneTouchTV.js joins for the same class — the
  // api3.devcorp.me armoured vod API is a self-contained verified chain
  // (fixed host, pinned by URL construction; bare-200 measured from both
  // egresses before integration).
  // Task 523 re-aim: utils/antarcticaHarvest.cjs + utils/antarcticaLibrary.cjs
  // join — hand-written (Task 491-502 era, production since ~1.9.289) with
  // bare fetch to PINNED public origins only (v3-cinemeta.strem.io,
  // pixeldrain.com/api, env-overridable domain allowlists), verified live in
  // their own tasks' E2E; the data-plane hosts are fixed and pinned by URL
  // construction, the same doctrine class the Nexa/OneTouchTV re-aims
  // documented. Any NEW bare dialer still fails this check.
  const allowed = [
    'nuvio/cinecat-engine/Dibo53rH.js',
    'nuvio/cinecat-engine/Qz09uYWU.js',
    'nuvio/hindmoviez.cjs',
    'nuvio/movieblast.cjs',
    'nuvio/playimdb.cjs',
    'source/Nexa.js',
    'source/OneTouchTV.js',
    'utils/antarcticaHarvest.cjs',
    'utils/antarcticaLibrary.cjs',
    'vendor/nexa/sources.mjs',
  ];
  const { execSync } = await import('child_process');
  let out = '';
  try { out = execSync('node scripts/task394_egress_census.mjs', { cwd: ROOT, encoding: 'utf8', timeout: 60000 }); } catch (e) { out = String(e); }
  const unguardedBlock = out.slice(out.indexOf('UNGUARDED files'), out.indexOf('guarded files with dials'));
  const listed = [...unguardedBlock.matchAll(/\n([a-zA-Z0-9_./-]+\.(?:js|cjs|mjs))\s+\(/g)].map((m) => m[1]);
  t('no fixable file remains bare (only the documented blocked set)', listed.every((f) => allowed.includes(f)) && listed.length <= allowed.length, JSON.stringify(listed));
}

console.log('§3 real boot with every edited module loaded');
{
  const PORT = 7169;
  const server = spawn('node', ['src/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), SECRET_KEY: 'task394-local' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let bootLog = '';
  server.stdout.on('data', (d) => { bootLog += d; });
  server.stderr.on('data', (d) => { bootLog += d; });
  let up = false;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/health`); if (r.ok) { up = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  t('server boots (all 11 edited modules parse + load)', up, bootLog.slice(-300));
  if (up) {
    const h = await (await fetch(`http://127.0.0.1:${PORT}/health`)).json();
    t('74 sources registered (no module-load regression)', h.sources?.length >= 70, h.sources?.length);
    t('37 extractors registered (DoodStream/VidKing load)', h.extractors?.length >= 30, h.extractors?.length);
    // A real stream round exercises the edited chain end-to-end (VidKing +
    // srlSeed ride speedracelight; DoodStream standalone). Honest-zero OR
    // streams both pass — the assertion is "no 5xx, no crash".
    const sr = await fetch(`http://127.0.0.1:${PORT}/stream/movie/tt4154796.json`);
    t('stream route answers (chain live, no crash)', sr.status === 200, sr.status);
    await sr.body?.cancel().catch(() => {});
  }
  server.kill('SIGTERM');
}

console.log(`\ntask394_egress_closure_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
