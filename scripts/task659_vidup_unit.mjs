#!/usr/bin/env node
// Task 659 unit suite — the vidup.to verdict: MEASURED ALIVE, SHIPPED, THEN
// REMOVED per the dead-source audit law (Task-570 vidy class).
//
// The full story (owner: EncDecEndpoints toolkit — github.com/smy778/EncDecEndpoints):
//   1. SANDBOX-ALIVE: the 4-hop chain implemented + verified end to end
//      (commit 9e3d4eca, deployed 1.9.477): got-scraping page → enc-dec.app
//      enc-vidup ×2 → site POSTs (CSRF+cookie) → dec-vidup → per-server
//      stream POSTs. Measured: 2160p/1080p/720p/480p ladder on
//      moon.goldenkite.top (GOT S1E1), goldenkite Referer-required (403
//      without), subtitle tracks delivered (Inception English vtt 137KB),
//      TMDB-id anime (JUJUTSU KAISEN delivered; Frieren honest-empty).
//   2. PROD-DEAD: vidup.to CF-blocks the Render egress at the FIRST hop —
//      page GET 403 x6/6 across 3+ minutes (cf-ray HKG), got-scraping AND
//      plain fetch, on the deployed 1.9.477 (every /debug/source/vidup round
//      count=0). Free CORS relays measured dead in this repo (AniChan
//      Task-301: cors.eu.org 429 / corsproxy.io 401 / codetabs 522); no
//      operator proxy; no alternate domains resolve.
//   3. REMOVED per the Task-570 law ("Only add if it works" — the owner's
//      own order; a never-delivering slot is the wasted-round-budget class
//      Task-637-r4 removed for vidfast-series). The protocol implementation
//      is preserved in git history (9e3d4eca) for a future re-port.
//
// This suite pins the REMOVAL shape: no dead slot re-registered, no orphan
// imports, the removal note documents the measured verdict.
import { readFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log(`ok    ${label}`); }
  else { fail++; console.log(`FAIL  ${label}`); }
}

const registrySrc = readFileSync(path.join(ROOT, 'src/source/index.js'), 'utf8');

// ─── 1. removal shape ───
ok(!existsSync(path.join(ROOT, 'src/source/VidUp.js')), 'A1 src/source/VidUp.js removed');
ok(!existsSync(path.join(ROOT, 'src/nuvio/vidup.cjs')), 'A2 src/nuvio/vidup.cjs removed');
ok(!/from '\.\/VidUp\.js'/.test(registrySrc), 'A3 no VidUp import left in the registry');
ok(!/new VidUp\(/.test(registrySrc), 'A4 no VidUp registration left in the registry');
ok(/vidup REMOVED Task 659/.test(registrySrc), 'A5 the removal note documents the verdict');
ok(/Render egress/.test(registrySrc) && /403 x6\/6|403 x6\/6/.test(registrySrc.replace(/\s+/g, ' ')) || /CF-blocks the Render egress/.test(registrySrc), 'A6 the note carries the measured prod evidence');
ok(/9e3d4eca/.test(registrySrc), 'A7 the note points at the preserved implementation commit');

// ─── 2. no other source touched (additive-then-removed, zero collateral) ───
ok(!/VidUp/.test(readFileSync(path.join(ROOT, 'src/source/VidLink.js'), 'utf8')), 'B1 VidLink.js untouched');
ok(!/VidUp/.test(readFileSync(path.join(ROOT, 'src/source/VidFast.js'), 'utf8')), 'B2 VidFast.js untouched');
ok(!/vidup/.test(readFileSync(path.join(ROOT, 'src/utils/sourceRegistry.cjs'), 'utf8')), 'B3 sourceRegistry.cjs carries no vidup entry');

// ─── 3. the registry still loads clean ───
const { createSources } = await import(path.join(ROOT, 'src/source/index.js'));
const sources = createSources(null);
ok(sources.filter(s => s.id === 'vidup').length === 0, 'C1 no vidup in the live registry');
ok(sources.length === 85, `C2 registry back to 85 sources (got ${sources.length})`);
ok(sources.filter(s => s.id === 'vidlink2').length === 1, 'C3 vidlink2 (the surviving enc-dec lane) intact');

// ─── 4. version pair ───
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const indexSrc = readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
ok(pkg.version === '1.9.478', `D1 package.json 1.9.478 (got ${pkg.version})`);
ok(/const VERSION = '1\.9\.478';/.test(indexSrc), 'D2 src/index.js VERSION 1.9.478');

console.log(`\ntask659_vidup_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
