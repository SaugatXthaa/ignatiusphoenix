#!/usr/bin/env node
// Task 243 unit — the version-sid GHOST contract + freshness-stamped links.
// User (img_5112/5113/5114): "Nothing has fixed still same showing all the
// sources no matter how many times i reinstall new" — probe-proven root
// classes closed here:
//   1. /s<version-sid>/stream on a store MISS failed open to ALL sources
//      (probe: 74 sources / 59 movie cards through a 7-source anime version)
//      → isVersionSid gate + honest empties + owner-map rehydration.
//   2. Reinstall URLs are byte-identical → Stremio's transport cache serves
//      the stored manifest + cached streams without a single server request
//      → every copy/install gesture now stamps a fresh ?r= epoch.
// Run: node scripts/task243_unit.mjs
import { readFileSync } from 'fs';

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) { pass++; } else { fail++; console.log('  FAIL: ' + name + (extra ? ' — ' + extra : '')); } }

const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const csrc = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');

// ── isVersionSid evaluated in isolation ──
const fnMatch = src.match(/const VERSION_SID_EPOCH_MIN = Date\.UTC\(2024, 0, 1\);[\s\S]*?function isVersionSid\(sid\) \{[\s\S]*?\n\}/);
t('isVersionSid present with epoch bounds', Boolean(fnMatch));
if (fnMatch) {
  const isVersionSid = new Function(fnMatch[0] + '; return isVersionSid;')();
  // REAL client-minted ids (v + Date.now().toString(36) + rand):
  t('real 2026-10 id (vmv0pjxrm7mz7) → version', isVersionSid('vmv0pjxrm7mz7') === true);
  t('real 2026-10 id (vmv1hayeo65xx) → version', isVersionSid('vmv1hayeo65xx') === true);
  t('epoch-only id (v' + Date.now().toString(36) + ') → version', isVersionSid('v' + Date.now().toString(36)) === true);
  t('id + 1-char suffix → version', isVersionSid('v' + Date.now().toString(36) + 'z') === true);
  // 2024/2028 boundaries:
  const e2024 = Date.UTC(2024, 2, 1).toString(36);
  const e2028 = Date.UTC(2028, 2, 1).toString(36);
  t('2024-03 epoch id → version', isVersionSid('v' + e2024) === true);
  t('2028-03 epoch id → version', isVersionSid('v' + e2028) === true);
  // NOT version ids:
  t('pre-2024 epoch → not version', isVersionSid('v' + Date.UTC(2020, 0, 1).toString(36)) === false);
  t('arbitrary sid "solo" → not version', isVersionSid('solo') === false);
  t('arbitrary sid "myaddon" → not version', isVersionSid('myaddon') === false);
  t('uuid-ish hex blob → not version', isVersionSid('a1b2c3d4e5f6') === false);
  t('empty → not version', isVersionSid('') === false);
  t('no-v prefix epoch → not version', isVersionSid('mv0pjxrm7mz7') === false);
  t('too long tail → not version', isVersionSid('v' + 'a'.repeat(20)) === false);
  t('non-alnum chars rejected', isVersionSid('vmv0pj!rm7mz7') === false);
}

// ── the ghost contract in segmentConfigMiddleware ──
const segMatch = src.match(/async function segmentConfigMiddleware\(req, res, next\) \{[\s\S]*?\n\}/);
t('segmentConfigMiddleware present', Boolean(segMatch));
const seg = segMatch ? segMatch[0] : '';
t('s-form miss consults the version-sid owner map', seg.includes('userStore.getVersionSidOwner(syncId)'));
t('ghost rehydrates the owner account', seg.includes('rehydrateIntoSyncStore(ownerUuid)'));
t('ghost re-bridges the owner\u2019s versions (library truth, store-entry fast path first)', seg.includes('bridgeVersionsIntoStore(accountConfig') && seg.includes('configSync.getConfig(userStore.sidForUuid(ownerUuid))'));
t('unresolvable ghost marks req.versionGhost', seg.includes('req.versionGhost = true'));
t('ghost gate only fires WITHOUT a uuid segment', /if \(!stored && !uuidSegment && isVersionSid\(syncId\)\)/.test(seg));

// ── stream/subtitles honest empties for ghosts ──
t('stream route serves honest empties for ghosts', /if \(req\.versionGhost\) \{\n    noteVersionTrace\(traceKeyFor\(req\), 'stream', req, 0\);\n    return res\.json\(\{ streams: \[\] \}\);\n  \}/.test(src));
t('subtitles route serves honest empties for ghosts', /if \(req\.versionGhost\) \{ res\.setHeader\('Cache-Control', 'no-store'\); return res\.json\(\{ subtitles: \[\] \}\); \}/.test(src));
t('debug/stream tells the same ghost truth (sourceCount 0 + flag)', /if \(req\.versionGhost\) \{\n    res\.setHeader\('Cache-Control', 'no-store'\);\n    return res\.json\(\{ streams: \[\], debug: \{ sourceCount: 0, ghost: true \}, sourceCount: 0 \}\);\n  \}/.test(src));
t('manifest route has NO ghost gate (install resilience kept)', (src.match(/versionGhost/g) || []).length === 5); // seg comment + seg gate + stream + subtitles + debug

// ── bridge stamps the durable owner map ──
const bridgeMatch = src.match(/function bridgeVersionsIntoStore\(config, \{[\s\S]*?\n\}/);
t('bridgeVersionsIntoStore accepts ownerUuid', Boolean(bridgeMatch && bridgeMatch[0].includes('ownerUuid = null')));
t('bridge stamps noteVersionSidOwner BEFORE the entry-continue', Boolean(bridgeMatch && bridgeMatch[0].indexOf('noteVersionSidOwner') < bridgeMatch[0].indexOf('if (entry)')));
t('all four authed call sites pass ownerUuid', (src.match(/ownerUuid: userUUID \}/g) || []).length === 4);
t('versionInstallMiddleware stamps the proven pairing', src.includes('userStore.noteVersionSidOwner(versionSid, uuid)'));
t('boot eagerly loads the owner map', src.includes('userStore.loadVersionSidOwners()'));

// ── userStore: the durable map ──
const usrc = readFileSync(new URL('../src/utils/userStore.cjs', import.meta.url), 'utf8');
t('version_sids table created', usrc.includes('CREATE TABLE IF NOT EXISTS version_sids'));
t('version_sids covered by RLS (current DB_TABLES incl. upload_chunks + activity_events)', usrc.includes("['user_configs', 'trusted_uuids', 'users', 'uploads', 'upload_chunks', 'install_hints', 'version_sids', 'activity_events']"));
t('noteVersionSidOwner throttled + memory-first', usrc.includes('function noteVersionSidOwner(sid, userUUID)') && usrc.includes('HINT_WRITE_THROTTLE_MS'));
t('getVersionSidOwner falls back to Neon', usrc.includes("SELECT user_uuid FROM version_sids WHERE sid = $1"));
t('boot eager load bounded', usrc.includes('SELECT sid, user_uuid FROM version_sids LIMIT 50000'));
t('account deletion purges ownership rows', usrc.includes("DELETE FROM version_sids WHERE user_uuid = $1"));
t('exports carry the map API', usrc.includes('noteVersionSidOwner, getVersionSidOwner, loadVersionSidOwners'));

// ── client: CLEAN install URLs (Task 244 revision — ?r= stamps REVERTED) ──
// Nuvio-class clients validate/derive from the addon URL: nuvioweb THROWS on
// anything not ending in manifest.json; RN builds append '/manifest.json' to
// whatever they get. Query-stamped URLs broke the user's re-install gesture
// (the app kept its stale stored endpoint) — every install/copy emission is
// CLEAN manifest.json again; only the Diagnose debug link keeps withFreshness.
t('withFreshness helper present (Diagnose link only)', csrc.includes('function withFreshness(urlStr)'));
t('overview install URL CLEAN (no freshness stamp)', /overviewInstallUrl = accountRef\.current\?\.uuid\s*\n\s*\? new URL\(/.test(csrc));
t('version map build (signed-in short URL) CLEAN', /map\.set\(v\.id, new URL\(`\/stremio\/\$\{uuid\}-\$\{v\.id\}\/manifest\.json`/.test(csrc));
t('version map build (anonymous embed) CLEAN', /\.then\(\(path\) => map\.set\(v\.id, new URL\(path, window\.location\.origin\)\.href\)\)/.test(csrc));
t('armed-save map refresh CLEAN', /\.then\(\(path\) => versionUrlsRef\.current\.set\(follow\.version\.id, new URL\(/.test(csrc));
t('create/save-as-new map refresh CLEAN', /\.then\(\(path\) => versionUrlsRef\.current\.set\(version\.id, new URL\(/.test(csrc));
t('copy gesture (signed-in) CLEAN', /const shortUrl = new URL\(`\/stremio\/\$\{accountRef\.current\.uuid\}-\$\{version\.id\}\/manifest\.json`/.test(csrc));
t('install gesture (signed-in) CLEAN', /manifest\.json`;/g.test(csrc) && !/manifest\.json\?r=\$\{Date\.now\(\)\.toString\(36\)\}`;/.test(csrc));
t('install gesture (anonymous embed) CLEAN', !/stremio:\/\/\$\{window\.location\.host\}\$\{path\}\?r=/.test(csrc));
t('copy gesture (anonymous) CLEAN', /const url = new URL\(path, window\.location\.origin\)\.href;/.test(csrc));
t('Diagnose link KEEPS the freshness stamp (debug URL, never installed)', /withFreshness\(new URL\(`\/stremio\/\$\{accountRef\.current\.uuid\}-\$\{version\.id\}\/debug\/stream/.test(csrc));

// ── client: the trace-aware connection line + Diagnose link ──
t('version card shows the trace-aware connection line', csrc.includes('App requested streams') && csrc.includes('Only this dashboard used this version'));
t('stale connection carries the force-close guidance', csrc.includes('force-close the app, then re-add with Copy link'));
t('Diagnose link opens the version debug stream', csrc.includes('/debug/stream?type=movie&id=tt1375666'));
t('help paragraph teaches the force-close reinstall', csrc.includes('swipe it away from recent apps'));
t('help paragraph teaches the fresh-copy rule (Nuvio rejects edited URLs)', csrc.includes('Nuvio rejects edited or stale URLs'));

// ── buster bumped ──
const hsrc = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');
t('asset buster versioned (version-agnostic per r21 rule)', /configure\.js\?v=\d+/.test(hsrc));
t('manifest version is semver (version-agnostic per r21 rule)', /const VERSION = '\d+\.\d+\.\d+';/.test(src));

console.log(`\n  ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
