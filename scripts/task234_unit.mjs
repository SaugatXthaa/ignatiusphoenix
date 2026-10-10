// Task 234 unit — version-config consistency (the "test version returns
// cinewave/4khdhub streams + gear lands on aio" root cause).
//
// User reports driving this task:
//   ① "i have created test names config version with just anime sources like
//      animekage,animo,hianime and another aio with every sources. Now test
//      source also returning streams from cinewave, 4khdhub and other sources
//      which i only added test."
//   ② "if i choose and install Aio anime and open using gear configuration and
//      login and checked for account sections its still not selected to test,
//      its selected to aio, for every other config version its selected the
//      default config version, even if i add different configuration version."
//
// Prod evidence: the account's DURABLE library copy of "Test" held 74 sources
// while the version's own store entry held the correct 9 — a DUAL-COPY
// DIVERGENCE. saveChangesToVersion ("Save this change") updated the client
// list + the version's store sid but NEVER the durable library, while the
// gear's auto-activation and the ABSENT-ONLY install seeds read the library.
// Fixes:
//   A) saveChangesToVersion calls persistLibraryToServer (durability),
//   B) server-side bridgeVersionsIntoStore() converges the per-version store
//      sids on EVERY durable account write (save / load / update / library),
//   C) version cards show a "N sources" chip (divergence becomes visible),
//   D) /debug/stream honors the source whitelist (it ran every registry
//      source and lied to the timings).
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };
const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const jsSrc = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const htmlSrc = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

// ── 1) server: the consistency bridge ──
// Task 238: the bridge gains the absentOnly mode — the LOAD route (a READ)
// must seed absent-only and never stomp a live store entry with the account's
// embedded library bytes; the three user-write routes keep full overwrite.
t('bridgeVersionsIntoStore is defined', src.includes('function bridgeVersionsIntoStore(config, { absentOnly = false } = {})'));
t('bridge iterates the embedded local_versions', /function bridgeVersionsIntoStore\(config, \{ absentOnly = false \} = \{\}\) \{[\s\S]*?Array\.isArray\(config\?\.local_versions\)/.test(src));
t('bridge skips entries without an object config', /function bridgeVersionsIntoStore\(config, \{ absentOnly = false \} = \{\}\) \{[\s\S]*?typeof v\.config !== 'object'[\s\S]*?continue/.test(src));
t('bridge normalises the version id into a store sid', /function bridgeVersionsIntoStore\(config, \{ absentOnly = false \} = \{\}\) \{[\s\S]*?configSync\.normaliseSid\(v\.id\)/.test(src));
t('bridge writes the snapshot under its own sid (library → store convergence)', /function bridgeVersionsIntoStore\(config, \{ absentOnly = false \} = \{\}\) \{[\s\S]*?configSync\.setConfig\(sid, \{ \.\.\.v\.config, sync_id: sid \}\)/.test(src));
t('Task 238: bridge absent-only mode skips live store entries', /if \(absentOnly && configSync\.getConfig\(sid\)\) continue;/.test(src));
t('bridge is best-effort (never blocks the response)', /function bridgeVersionsIntoStore\(config, \{ absentOnly = false \} = \{\}\) \{[\s\S]*\} catch \{[\s\S]*?never blocks/.test(src));

// The bridge must be called on ALL FOUR durable account-write routes.
// Task 238: route-bounded slices — the old fixed 4200-char window bled into
// the NEXT route (the save slice would reach the load route's absentOnly
// flag and false-fail the full-overwrite check).
const routeOf = (name) => {
  const i = src.indexOf(name);
  if (i === -1) return '';
  const m = src.slice(i + name.length).match(/\napp\.(get|post|put|delete)\(/);
  return m ? src.slice(i, i + name.length + m.index + 1) : src.slice(i, i + 4200);
};
const saveRoute = routeOf("app.post('/api/config/save'");
const loadRoute = routeOf("app.post('/api/config/load/:userUUID'");
const updateRoute = routeOf("app.put('/api/config/update/:userUUID'");
const libRoute = routeOf("app.put('/api/config/library/:userUUID'");
for (const [name, route] of [['save', saveRoute], ['load', loadRoute], ['update', updateRoute], ['library', libRoute]]) {
  t(`${name} route bridges the account config`, route.includes('configSync.setConfig(userStore.sidForUuid(userUUID)'));
  t(`${name} route bridges the embedded VERSION snapshots too`, route.includes('bridgeVersionsIntoStore('));
}
t('Task 238: the LOAD route bridges ABSENT-ONLY (a login must never stomp the store)', loadRoute.includes('bridgeVersionsIntoStore(config, { absentOnly: true })'));
t('Task 238: save/update/library-PUT keep FULL overwrite (user writes are the truth)',
  !saveRoute.includes('absentOnly: true') && !updateRoute.includes('absentOnly: true') && !libRoute.includes('absentOnly: true'));
t('library route bridge comment names the root cause', libRoute.includes('test version returns cinewave/4khdhub'));

// ── 2) client: saveChangesToVersion durability (the divergence source) ──
t('saveChangesToVersion builds the next list explicitly', jsSrc.includes('const nextList = localVersions.map((v) => (v.id === id ? updated : v));'));
t('saveChangesToVersion persists the list (memory)', /const nextList = localVersions\.map\(\(v\) => \(v\.id === id \? updated : v\)\);[\s\S]{0,120}persistVersions\(nextList\);/.test(jsSrc));
t('saveChangesToVersion POSTs the store sid (live streams follow)', /function saveChangesToVersion\(id\) \{[\s\S]*?fetch\(`\/api\/config\/\$\{version\.id\}`[\s\S]*?method: "POST"/.test(jsSrc));
t('saveChangesToVersion NOW persists the durable library (Task 234 fix)', /function saveChangesToVersion\(id\) \{[\s\S]*?persistLibraryToServer\(nextList, activatedVersionId\)/.test(jsSrc));
t('saveChangesToVersion keeps the Save-Configuration fallback note', jsSrc.includes("press Save Configuration to store this version's new settings on the server copy too."));
t('library PUT payload strips nested libraries (Task 198 kept)', /persistLibraryToServer\(nextList, activatedVersionId\)[\s\S]{0,400}versionUrlsRef\.current\.delete\(version\.id\);/.test(jsSrc));
t('activation stays draft-only (Task 132 contract untouched)', !/function activateVersion\(id\) \{[\s\S]{0,400}persistLibraryToServer/.test(jsSrc));

// ── 3) client: the version card source-count chip ──
t('version cards compute the ON-source count of the snapshot', jsSrc.includes('const versionSourceCount = Object.entries(version.config || {})'));
t('source count only counts explicit on keys', /\.filter\(\(\[k, v\]\) => k\.startsWith\("source_"\) && \(v === "on" \|\| v === true\)\)\.length/.test(jsSrc));
t('the chip renders "N sources" next to the date', jsSrc.includes('${versionSourceCount === 1 ? "" : "s"}`'));
t('the chip tooltip explains what the number means', jsSrc.includes('the same set its addon serves and its gear button activates'));

// ── 4) server: /debug/stream source-whitelist honesty ──
t('debug/stream filters by the resolved source whitelist', /let debugSources = sources;[\s\S]*?if \(Array\.isArray\(ctx\.addonConfig\.sourceIds\)\) \{[\s\S]*?sources\.filter\(s => wanted\.has\(s\.id\)\)/.test(src));
t('debug/stream resolve() runs the FILTERED set', src.includes('streamResolver.resolve(ctx, debugSources, type, parsedId)'));
t('debug/stream reports the FILTERED source count', src.includes('sourceCount: debugSources.length'));
t('debug/stream keeps the fail-open contract (unknown-only → full registry)', /if \(filtered\.length\) debugSources = filtered;/.test(src));

// ── 5) release plumbing ──
t('configure.html references a buster-stamped bundle (de-pinned Task 238)', /public\/configure\.js\?v=[0-9]+/.test(htmlSrc));
t('no stale v=170 reference remains', !htmlSrc.includes('v=170'));
t('manifest version constant untouched (1.8.3, no spurious update nag)', src.includes("const VERSION = '1.8.3';"));

console.log(`task234_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
