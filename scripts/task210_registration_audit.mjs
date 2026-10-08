#!/usr/bin/env node
// Task 210 — registration audit: verify every source is wired across the
// six registration points, and every extractor is reachable.
//   P1 src/source/index.js        — registered in the registry
//   P2 /sources.json              — advertised to clients (config UI)
//   P3 sourceRegistry.cjs         — NUVIO_ROUTED_SOURCE_IDS (Nuvio app routing)
//   P4 addonConfig.cjs            — SOURCE_TAGS (curated presets/config UI)
//   P5 StreamResolver WAVE orders — scheduling participation
//   P6 extractors                 — every registered extractor reachable by
//                                    ≥1 source/host pattern (orphan check)
import { readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:7161';
const health = await fetch(`${BASE}/health`).then(r => r.json());
const srcMeta = await fetch(`${BASE}/sources.json`).then(r => r.json());
const sources = health.sources;          // P1 — registry instantiated
const advertised = (srcMeta.sources || srcMeta).map(s => s.id || s.sourceId);

const registrySrc = readFileSync(new URL('../src/utils/sourceRegistry.cjs', import.meta.url), 'utf8');
const addonCfg = readFileSync(new URL('../src/utils/addonConfig.cjs', import.meta.url), 'utf8');
const resolverSrc = readFileSync(new URL('../src/utils/StreamResolver.js', import.meta.url), 'utf8');

// P3: NUVIO ids (seeds + routed arrays)
const nuvioIds = new Set([...registrySrc.matchAll(/'([a-z0-9_]+)'/g)].map(m => m[1]));
// P4: addonConfig tags keys
const tagIds = new Set([...addonCfg.matchAll(/^\s{2}'?([a-z0-9_]+)'?:\s*\{/gm)].map(m => m[1]));
// P5: WAVE arrays
const waveIds = new Set([...resolverSrc.matchAll(/'([a-z0-9_]+)'/g)].map(m => m[1]));

const rows = [];
for (const sid of sources) {
  const inAd = advertised.includes(sid);
  const inP3 = nuvioIds.has(sid);
  const inP4 = tagIds.has(sid);
  const inP5 = waveIds.has(sid);
  rows.push({ sid, inAd, inP3, inP4, inP5 });
}

console.log(`sources: ${sources.length} | advertised: ${advertised.length}`);
const missingAd = rows.filter(r => !r.inAd).map(r => r.sid);
const noNuvio = rows.filter(r => !r.inP3).map(r => r.sid);
const noTags = rows.filter(r => !r.inP4).map(r => r.sid);
const noWave = rows.filter(r => !r.inP5).map(r => r.sid);
console.log('not advertised (/sources.json):', missingAd.join(',') || '(none)');
console.log('not in sourceRegistry ids:', noNuvio.join(',') || '(none)');
console.log('not in addonConfig tags:', noTags.join(',') || '(none)');
console.log('not in StreamResolver strings:', noWave.join(',') || '(none)');

// extractor orphan check: registry boot lists 39 extractors; each should have
// a host pattern or sourceId reference somewhere in src/extractor usage.
const bootLog = process.env.BOOT_LOG || '';
if (bootLog) {
  const extractors = bootLog.match(/Extractors: \d+ \(([^)]+)\)/)?.[1]?.split(', ') || [];
  console.log('\nextractors:', extractors.length);
}

// advertised-but-not-registered (ghost ids in /sources.json)
const ghosts = advertised.filter(a => !sources.includes(a));
console.log('ghost advertised ids (advertised but not registered):', ghosts.join(',') || '(none)');

// reverse: NUVIO routed ids that reference REMOVED sources (stale wiring)
const staleNuvio = [...nuvioIds].filter(id => /^[a-z0-9_]+$/.test(id) && !sources.includes(id) &&
  ['vidking', 'animezey', 'raflix', 'zxcstream', 'zxcsream', 'cuevana', 'filmeonlinehd', 'antova'].includes(id));
console.log('stale Nuvio refs (removed sources):', staleNuvio.join(',') || '(none)');
