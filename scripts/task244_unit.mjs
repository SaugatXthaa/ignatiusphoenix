#!/usr/bin/env node
// Task 244 unit — the Nuvio-compat + bare-vid + endpoint-advertisement contracts.
// User (img_5116/5117/5118): "still same issue showing all movie series sources
// again, but diagnose is showing correct" — probe-proven root classes closed:
//   1. The ?r= freshness stamp BROKE the re-install gesture in Nuvio-class
//      clients (nuvioweb throws "Invalid manifest URL (must end with
//      manifest.json)"; RN builds append '/manifest.json' to whatever they
//      get) — the user's re-add never landed and the app kept its stale
//      stored endpoint. Every install/copy emission is CLEAN manifest.json
//      again; only the Diagnose debug link keeps withFreshness.
//   2. The bare version-sid form (/<versionId>/stream/…) resolved syncId null
//      → rawConfig {} → the all-on no-config default THROUGH a version
//      identity. Now it feeds the Task 243 owner-map/ghost gate.
//   3. No manifest advertised its `url` endpoint (protocol gap; Cinemeta does)
//      — clients that honor manifest.url (the origin-fallback class) now get
//      the version's OWN base.
//   4. The per-install REQUEST TRACE (app vs browser UA + served card count)
//      exposed via /api/install-hints — the end of "App connected 1 min ago"
//      ambiguity (the user's own Diagnose press stamped the same hint).
// Run: node scripts/task244_unit.mjs
import { readFileSync } from 'fs';

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) { pass++; } else { fail++; console.log('  FAIL: ' + name + (extra ? ' — ' + extra : '')); } }

const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const csrc = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const hsrc = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

// ── 1. the bare version-sid resolution in segmentConfigMiddleware ──
const segMatch = src.match(/async function segmentConfigMiddleware\(req, res, next\) \{[\s\S]*?\n\}/);
t('segmentConfigMiddleware present', Boolean(segMatch));
const seg = segMatch ? segMatch[0] : '';
t('bare version-sid form resolves syncId = the segment itself', seg.includes("else if (!raw && !underStremio && isVersionSid(m[1])) syncId = m[1];"));
t('bare-vid branch sits BEFORE the uuid branch (no shadowing)', seg.indexOf('isVersionSid(m[1])') >= 0 && seg.indexOf('isVersionSid(m[1])') < seg.indexOf('userStore.isUuid(m[1])'));

// ── 2. the manifest url field (endpoint advertisement) ──
t('manifest emits url: manifestUrlField', src.includes('url: manifestUrlField,'));
const urlFieldMatch = src.match(/const manifestUrlField = vi && configUuid\s*\n\s*\? `\$\{hostUrl\}\/stremio\/\$\{configUuid\}-\$\{vi\.versionId\}`\s*\n\s*: configUuid\s*\n\s*\? `\$\{hostUrl\}\/stremio\/\$\{configUuid\}`\s*\n\s*: hostUrl;/);
t('url field: version → /stremio/<uuid>-<versionId>, account → /stremio/<uuid>, generic → root', Boolean(urlFieldMatch));
t('url field derives from the install URL only (byte-stable per install)', src.includes('the field derives from the install URL'));

// ── 3. the request trace ──
t('versionTraceMem ring + VERSION_TRACE_MAX bound', src.includes('const versionTraceMem = new Map()') && src.includes('const VERSION_TRACE_MAX = 12;'));
t('uaIsApp classifies app UAs and rejects plain browsers', src.includes('function uaIsApp(ua)') && src.includes('/Mozilla|Chrome\\/|Safari\\/|Firefox|Edge\\//.test(s) && !/Stremio|Nuvio/i.test(s)'));
t('trace stamps the manifest route', /noteVersionTrace\(traceKeyFor\(req\), 'manifest', req\);/.test(src));
t('trace stamps the stream route with the served card count', /noteVersionTrace\(traceKeyFor\(req\), 'stream', req, streams\.length\);/.test(src));
t('trace stamps the ghost early-return with served 0', /noteVersionTrace\(traceKeyFor\(req\), 'stream', req, 0\);/.test(src));
t('trace key = uuid|versionId (versions) / uuid|main (account)', src.includes('`${req.accountUUID || \'?\'}` + \'|\' + vi.versionId') || /return `\$\{req\.accountUUID \|\| '\?'\}\|\$\{vi\.versionId\}`;/.test(src));
t('hints endpoint carries the per-account trace payload (Task 400: full 12-event ring)', src.includes('trace[shortKey] = events.slice(-VERSION_TRACE_MAX);') && /res\.json\(\{ success: true, versions, manifests: userStore\.getManifestHints\(uuid\), trace \}\);/.test(src));

// ── 4. client: clean install URLs (the Nuvio-compat revert) ──
t('NO ?r= stamp on any install/copy emission', !/manifest\.json\?r=\$\{Date\.now\(\)/.test(csrc) && !/\$\{path\}\?r=/.test(csrc) && !/withFreshness\(new URL\(`\/stremio\/\$\{uuid\}-\$\{v\.id\}\/manifest\.json`/.test(csrc) && !/withFreshness\(new URL\(`\/stremio\/\$\{accountRef\.current\.uuid\}-\$\{version\.id\}\/manifest\.json`/.test(csrc));
t('withFreshness survives ONLY on the Diagnose debug link', /withFreshness\(new URL\(`\/stremio\/\$\{accountRef\.current\.uuid\}-\$\{version\.id\}\/debug\/stream/.test(csrc));
t('withFreshness has exactly one call site left', (csrc.match(/withFreshness\(/g) || []).length === 2); // definition + the Diagnose call
t('the revision doctrine is documented in the client', csrc.includes('Task 243→244 REVISION'));

// ── 5. client: the trace-aware connection line ──
t('card reads installHints.trace[version.id]', csrc.includes('installHints.trace ? (installHints.trace[version.id] || [])'));
t('card distinguishes app stream hits with the served count', csrc.includes('App requested streams') && csrc.includes('server served'));
t('card calls out dashboard-only traffic honestly', csrc.includes('Only this dashboard used this version'));
t('card keeps the stale-endpoint remedy (remove + force-close + re-add)', csrc.includes('remove the addon, force-close the app, re-add with Copy link'));
t('help paragraph teaches the fresh-copy Nuvio rule', csrc.includes('Nuvio rejects edited or stale URLs'));

// ── 6. buster + version stability ──
// Task 254: version-agnostic per rule 72 — the suite pins the CONTRACT
// (a buster param exists; the VERSION constant literal exists), not the
// era's exact values (they were v=182 / 1.8.4 at Task 244 time).
t('asset buster param present (any version)', /configure\.js\?v=\d+/.test(hsrc));
t('manifest VERSION constant present (no update nag)', /const VERSION = '[\d.]+';/.test(src));

// ── 7. isVersionSid still strict (regression guard) ──
const fnMatch = src.match(/const VERSION_SID_EPOCH_MIN = Date\.UTC\(2024, 0, 1\);[\s\S]*?function isVersionSid\(sid\) \{[\s\S]*?\n\}/);
if (fnMatch) {
  const isVersionSid = new Function(fnMatch[0] + '; return isVersionSid;')();
  t('real 2026-10 id (vmv1hayeo65xx) → version', isVersionSid('vmv1hayeo65xx') === true);
  t('arbitrary sid "solo" → not version', isVersionSid('solo') === false);
  t('uuid-ish hex blob → not version', isVersionSid('a1b2c3d4e5f6') === false);
  t('empty → not version', isVersionSid('') === false);
} else {
  t('isVersionSid present', false);
}

console.log(`\n  ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
