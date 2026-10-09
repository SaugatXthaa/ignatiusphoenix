#!/usr/bin/env node
// Task 232 unit: version gear auto-activation + install hints + per-version naming.
// User order: "when i open the config version its still selected to aio while i
// copy and added for movies & series. Make it if i copy for movies and series and
// then make it activate movies and series version config. Same for aio ... But
// should be same uuid as like you did already." + "make version cards show which
// ones are currently installed in the app" + "adjust anything about how the
// per-version addons are named".
//
// Contract asserted here (structural, mirrors the shipped source):
//   1. Version manifests advertise configURL /stremio/<uuid>/configure?version=<id>
//      — the gear link carries the version identity (main uuid welding kept).
//   2. The configure resource rewrite appends ?version=<slug> (never duplicates).
//   3. Per-version manifest naming: description says what the addon runs, the
//      version string carries the label slug as semver build metadata.
//   4. Install hints: durable table + throttled fire-and-forget recorder +
//      memory mirror; every app-resource class stamps (main uuid form, compact
//      account form, per-version form); the /api/install-hints/:uuid endpoint
//      answers with ids+timestamps only.
//   5. The dashboard parses ?version=, activates that version after login
//      (id first, label slug second), never touches libraries, and degrades
//      silently on unknown slugs / uuid mismatch.
//   6. Label-slug helper parity: server versionLabelSlugOf ≡ client versionLabelSlug.
// Run: node scripts/task232_unit.mjs
import { readFileSync } from 'fs';

let pass = 0, fail = 0;
function t(name, cond) { if (cond) { pass++; } else { fail++; console.log('  FAIL: ' + name); } }

const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const storeSrc = readFileSync(new URL('../src/utils/userStore.cjs', import.meta.url), 'utf8');
const jsSrc = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const htmlSrc = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

// ── shared helpers evaluated from the real source ──
const serverSlugFn = src.match(/function versionLabelSlugOf\(label\) \{[\s\S]*?\n\}/);
t('server versionLabelSlugOf present', Boolean(serverSlugFn));
const versionLabelSlugOf = new Function(`${serverSlugFn[0]}; return versionLabelSlugOf;`)();
const clientSlugFn = jsSrc.match(/function versionLabelSlug\(label\) \{[\s\S]*?\n\}/);
t('client versionLabelSlug present', Boolean(clientSlugFn));
const versionLabelSlug = new Function(`${clientSlugFn[0]}; return versionLabelSlug;`)();

// 6) helper parity — the dashboard must resolve exactly the slugs the server emits.
for (const label of ['Movies & Series', 'AIO', 'Anime', 'Anime 4K!!', '  My  Version  ', '', '***']) {
  t(`slug parity for "${label}"`, versionLabelSlugOf(label) === versionLabelSlug(label));
}
t('slug sample: "Movies & Series" → movies-series', versionLabelSlugOf('Movies & Series') === 'movies-series');
t('slug sample: "AIO" → aio', versionLabelSlugOf('AIO') === 'aio');

// 3) per-version manifest naming — the version string derivation.
const mwManifest = src.match(/const vi = req\.versionInstall \|\| null;[\s\S]*?res\.json\(\{/);
t('manifest identity block present', Boolean(mwManifest));
const suffixOk = src.includes('const versionSuffix = vi')
  && src.includes('(versionLabelSlugOf(vi.label).slice(0, 16)')
  && src.includes("|| String(vi.versionId || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8))")
  && /const versionSuffix = vi[\s\S]{0,220}const manifestVersion/.test(src);
t('version suffix: label slug first, versionId fallback', suffixOk);
// Simulate the derivation for the user's own version names.
const deriveSuffix = (label, vid) => (versionLabelSlugOf(label).slice(0, 16) || String(vid || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8));
t('suffix "Movies & Series" → movies-series', deriveSuffix('Movies & Series', 'vabc') === 'movies-series');
t('suffix "AIO" → aio', deriveSuffix('AIO', 'vabc') === 'aio');
t('suffix emoji-only label falls back to versionId', deriveSuffix('🎬', 'vabc123') === 'vabc123');
t('manifest version string uses build metadata', src.includes('const manifestVersion = vi && versionSuffix ? `${VERSION}+${versionSuffix}` : VERSION;'));
t('manifest per-version description names the version', src.includes('manifestDescription = vi && vi.label'));
t('description explains the gear contract', src.includes('The gear button opens your main ${ADDON_NAME} dashboard.'));
t('main manifest keeps the classic description', src.includes(': description;'));

// 1) configURL carries the version identity for version installs only.
t('configVersionParam only for version installs', src.includes("const configVersionParam = vi && configUuid ? `?version=${encodeURIComponent(vi.versionId)}` : '';"));
t('configURL appends the param', src.includes('`${hostUrl}/stremio/${configUuid}/configure${configVersionParam}`'));

// 2) configure rewrite appends ?version=<slug> without duplicating.
const mwMatch = src.match(/async function versionInstallMiddleware\(req, res, next\) \{[\s\S]*?\n\}/);
t('versionInstallMiddleware present', Boolean(mwMatch));
const mwSrc = mwMatch[0];
t('configure branch tests for an existing version param', mwSrc.includes('/[?&]version=/.test(query)'));
t('configure branch appends the slug when absent', mwSrc.includes("const versionParam = hasVersionParam ? '' : `${query ? '&' : '?'}version=${encodeURIComponent(slug)}`;"));
t('configure rewrite targets the main uuid with the param', mwSrc.includes('req.url = `/stremio/${uuid}/configure${query}${versionParam}`;'));
t('caller-provided version param wins untouched', mwSrc.includes("const versionParam = hasVersionParam ? '' :"));

// 4) install hints — server recorder, durability, endpoint.
t('userStore exports noteInstallHit', storeSrc.includes('noteInstallHit, getInstallHints, HINT_MAIN,'));
t('install_hints table (uuid + version_id PK)', storeSrc.includes('CREATE TABLE IF NOT EXISTS install_hints'));
t('hints upsert keeps the freshest timestamp', storeSrc.includes('GREATEST(install_hints.last_seen, EXCLUDED.last_seen)'));
t('hints writes are throttled (10 min per key)', storeSrc.includes('HINT_WRITE_THROTTLE_MS = 10 * 60 * 1000'));
t('hints writes are fire-and-forget (never block a manifest)', /initialize\(\)\s*\n\s*\.then\(\(ok\) =>[\s\S]*?\.catch\(\(\) => \{\}\); \/\/ hints are best-effort by design/.test(storeSrc));
t('memory mirror is capped', storeSrc.includes('HINT_MEM_MAX = 20000'));
t('__main__ marks the main addon', storeSrc.includes("const HINT_MAIN = '__main__';"));
t('getInstallHints merges memory over the DB copy', storeSrc.includes('for (const [key, ts] of installSeenMem)'));

// Every app-resource class stamps a hint.
const segSrc = src.match(/async function segmentConfigMiddleware\(req, res, next\) \{[\s\S]*?\n\}/);
t('segmentConfigMiddleware present', Boolean(segSrc));
t('main uuid-form installs stamp __main__', segSrc[0].includes('userStore.noteInstallHit(uuidSegment, userStore.HINT_MAIN)'));
t('configure (dashboard) never stamps', segSrc[0].includes("uuidSegment && m[2] !== '/configure'"));
const authSrc = src.match(/async function stremioUserAuthMiddleware\(req, res, next\) \{[\s\S]*?\n\}/);
t('compact-account installs stamp __main__', authSrc[0].includes("resource !== '/configure'") && authSrc[0].includes('userStore.noteInstallHit(userData.uuid, userStore.HINT_MAIN)'));
t('per-version installs stamp their version id', mwSrc.includes('userStore.noteInstallHit(uuid, version.id)'));

t('endpoint route present', src.includes("app.get('/api/install-hints/:uuid'"));
t('endpoint validates the uuid', /app\.get\('\/api\/install-hints\/:uuid'[\s\S]*?userStore\.isUuid\(uuid\)/.test(src));
t('endpoint never caches', /app\.get\('\/api\/install-hints\/:uuid'[\s\S]*?Cache-Control', 'no-store'/s.test(src));
t('endpoint returns ids + timestamps only', /app\.get\('\/api\/install-hints\/:uuid'[\s\S]*?res\.json\(\{ success: true, versions \}\)/.test(src));

// ── 5) dashboard contract ──
t('dashboard parses the ?version= param', jsSrc.includes('new URLSearchParams(window.location.search).get("version")'));
t('pending activation ref seeds from the URL', jsSrc.includes('const pendingVersionActivateRef = useRef(urlVersionParam || null);'));
const actMatch = jsSrc.match(/const want = pendingVersionActivateRef\.current;[\s\S]*?\}, \[localVersions, sourcesReady, accountTick\]\);/);
t('auto-activation effect present', Boolean(actMatch));
t('activation waits for the library restore', actMatch[0].includes('!localVersions.length'));
t('activation requires the deep-link uuid', actMatch[0].includes('uuid !== urlConfigUuid'));
t('activation matches version id first', actMatch[0].includes('String(v.id || "").toLowerCase() === key'));
t('activation falls back to the label slug', actMatch[0].includes('versionLabelSlug(v.label) === key'));
t('activation applies settings only (never libraries)', /const want = pendingVersionActivateRef\.current;[\s\S]*?applyServerConfig\(version\.config\);\s*\n\s*setActivatedVersionId\(version\.id\);/.test(jsSrc));
t('unknown slug clears the pending ref (silent degrade)', actMatch[0].includes('pendingVersionActivateRef.current = null;'));

t('install hints state present', jsSrc.includes('const [installHints, setInstallHints] = useState(null);'));
t('hints fetched with no-store', /fetch\(`\/api\/install-hints\/\$\{encodeURIComponent\(uuid\)\}`, \{ cache: "no-store" \}\)/.test(jsSrc));
t('hints refresh on login', /accountApplyAuth\(j\.userUUID \|\| uuid, loginPw\);\s*\n\s*refreshInstallHints\(\);/.test(jsSrc));
t('hints refresh on Account-tab visit', /if \(activeTab === "account"\) refreshInstallHints\(\);/.test(jsSrc));
t('sign-out clears the hints', /setLocalVersions\(\[\]\);[\s\S]*?setInstallHints\(null\);/.test(jsSrc));
const badgeMatch = jsSrc.match(/const seenAt = Number\(\(installHints && installHints\[version\.id\]\) \|\| 0\);[\s\S]*?"In app"/);
t('In app badge driven by the version hint', Boolean(badgeMatch));
t('badge freshness window is 30 days', jsSrc.includes('INSTALL_HINT_FRESH_MS = 30 * 24 * 60 * 60 * 1000') && badgeMatch[0].includes('INSTALL_HINT_FRESH_MS'));
t('badge title explains the detection honestly', jsSrc.includes('Installed in your app — Stremio/Nuvio recently used this version'));
t('gear-open note names the activated version', jsSrc.includes('its saved settings are now the active draft'));

// ── release plumbing ──
t('VERSION bumped to 1.8.3', src.includes("const VERSION = '1.8.3';"));
t('configure.html serves the v=168 bundle', htmlSrc.includes('configure.js?v=168'));

console.log(`task232_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
