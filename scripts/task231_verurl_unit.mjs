#!/usr/bin/env node
// Task 231 unit: config-version install URLs = SEPARATE ADDONS
// (direct user order, superseding the Task 230 alias doctrine; keeps Task
// 230's gear welding and never-404 fallback)
// - VERSION_URL_RE: every accepted URL form (dot/slash × slug/none × resource)
// - versionInstallMiddleware: version-aware — the version's OWN snapshot is
//   seeded into the store under its sid (ABSENT-ONLY, never clobbers the
//   dashboard's POSTs) and the URL rewrites into the proven s-form; unknown
//   uuid / unknown-renamed slug / any failure falls back to the canonical
//   account alias; configure always rewrites to the MAIN dashboard
// - manifest identity: per-version id (community.phoenix.addon.<versionId>)
//   + "PhoeniX <label>" name (Task 233 dropped the ·), configURL welded to the MAIN uuid
// - segmentConfigMiddleware must PRESERVE a previous req.accountUUID stamp
//   (the s-form rewrite would otherwise null it)
// Run: node scripts/task231_verurl_unit.mjs
import { readFileSync } from 'fs';

let pass = 0, fail = 0;
function t(name, cond) { if (cond) { pass++; } else { fail++; console.log('  FAIL: ' + name); } }

// The middleware lives inside src/index.js (not exported) — extract the pure
// regex + helpers source and evaluate the regex in isolation; the
// middleware is asserted against its own source text (structural contract).
const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const reMatch = src.match(/const VERSION_URL_RE = (\/.+\/i);/);
const mwMatch = src.match(/async function versionInstallMiddleware\(req, res, next\) \{[\s\S]*?\n\}/);
t('VERSION_URL_RE present', Boolean(reMatch));
t('versionInstallMiddleware present (async)', Boolean(mwMatch));

const VERSION_URL_RE = new Function(`return ${reMatch[1]};`)();
const mwSrc = mwMatch[0];

const U = '55057f5a-43f1-42e1-ae5e-165355f80621';

// ── URL form matrix (acceptance unchanged since Task 226/230) ──
const forms = [
  [`/stremio/${U}/manifest.json`, null, '/', 'manifest.json'],          // plain account slash → pass-through
  [`/stremio/${U}.manifest.json`, null, '.', 'manifest.json'],          // dot alias
  [`/${U}.manifest.json`, null, '.', 'manifest.json'],                  // dot alias without /stremio/
  [`/stremio/${U}-vmz3k2abx1.manifest.json`, 'vmz3k2abx1', '.', 'manifest.json'], // version dot (version-id slug)
  [`/stremio/${U}-vmz3k2abx1/manifest.json`, 'vmz3k2abx1', '/', 'manifest.json'], // version slash
  [`/stremio/${U}-AIO.MANIFEST.json`, 'AIO', '.', 'MANIFEST.json'],     // case-insensitive
  [`/stremio/${U}-vmz3k2abx1/stream/series/tmdb:37854:1:1.json`, 'vmz3k2abx1', '/', 'stream/series/tmdb:37854:1:1.json'],
  [`/stremio/${U}-vmz3k2abx1/subtitles/movie/tt1.json`, 'vmz3k2abx1', '/', 'subtitles/movie/tt1.json'],
  [`/stremio/${U}-vmz3k2abx1/debug/stream`, 'vmz3k2abx1', '/', 'debug/stream'],
  [`/stremio/${U}-vmz3k2abx1/configure`, 'vmz3k2abx1', '/', 'configure'],
  [`/stremio/${U}-aio.manifest.json`, 'aio', '.', 'manifest.json'],     // Task 226-era label slug — still accepted
  [`/stremio/${U}-movies-series.manifest.json`, 'movies-series', '.', 'manifest.json'],
  [`/stremio/${U}-totally-renamed-or-unknown.manifest.json`, 'totally-renamed-or-unknown', '.', 'manifest.json'], // slug drift = alias fallback, never 404
];
for (const [url, slug, sep, resource] of forms) {
  const m = VERSION_URL_RE.exec(url);
  t(`match ${url}`, Boolean(m));
  if (m) t(`  groups(${url})`, (m[2] || null) === slug && m[3] === sep && m[4].toLowerCase() === resource.toLowerCase());
}
// Must NOT match (stream/.+ is intentionally greedy — unknown stream paths
// match the segment form and 400/404 downstream, same as the classic middleware)
const rejects = [
  `/stremio/not-a-uuid/manifest.json`,
  `/stremio/${U}-vmz3k2abx1/unknown-resource`,
  `/stremio/${U}-vmz3k2abx1/manifest.jsonx`,
  `/configure`,
  `/public/logo.png`,
];
for (const url of rejects) t(`reject ${url}`, !VERSION_URL_RE.exec(url));

// ── middleware contract: version-aware, never-404, main-welded gear ──
// Plain account slash form passes through untouched (the account path owns it).
t('pass-through: plain account slash form', mwSrc.includes("if (sep === '/') return next();"));
// Dot alias (no slug) lands on the canonical account form.
t('dot alias → canonical account form', mwSrc.includes('req.url = `/stremio/${uuid}/${resourceRaw}${query}`;'));
// Gear deep link is welded to the MAIN uuid BEFORE any version resolution.
// Task 232: the version's identity rides along as ?version=<slug> so the
// dashboard auto-activates THAT version's config after the main-uuid login.
t('configure → main uuid deep link (+ version param)', mwSrc.includes('req.url = `/stremio/${uuid}/configure${query}${versionParam}`;'));
t('configure rewrite appends the version param only when absent', mwSrc.includes("const versionParam = hasVersionParam ? '' : `${query ? '&' : '?'}version=${encodeURIComponent(slug)}`;"));
t('configure rewrite never duplicates an existing version param', mwSrc.includes('/[?&]version=/.test(query)'));
// Version path: Task 242 self-healing seed — the store entry is usable only
// when VERIFIED-and-fresh (the user's own password-proved write) or when an
// unverified copy already MATCHES the durable library embed (content key);
// anything else re-aligns to the library embed right here. + s-form rewrite.
t('version snapshot seeding is verified-or-aligned (Task 242, re-pinned for r22 owner-stamp + r5 subtitle-inherit)', /const existing = configSync\.getEntry\(versionSid\);[\s\S]*?storeUsable = [\s\S]*?versionEmbedKey\(existing\.config\) === versionEmbedKey\([\s\S]*?\);[\s\S]*?if \(!storeUsable\) \{[\s\S]*?configSync\.setConfig\(versionSid/.test(mwSrc));
t('verified entries win by freshness over the account entry', mwSrc.includes('Number(existing.updatedAt) >= Number((accountEntry && accountEntry.updatedAt) || 0)'));
t('unverified re-alignment writes the embed with sync_id stamped', /configSync\.setConfig\(versionSid, \{ \.\.\.\w+\(versionCfg, account\), sync_id: versionSid \}, \{ verified: false \}\)/.test(mwSrc) || mwSrc.includes('configSync.setConfig(versionSid, { ...version.config, sync_id: versionSid }, { verified: false })'));
t('rewrite target is the proven s-form', mwSrc.includes('req.url = `/s${versionSid}/${resourceRaw}${query}`;'));
t('stamps req.versionInstall identity', mwSrc.includes('req.versionInstall = { uuid, versionId: version.id, label: version.label || \'\' }'));
t('welds req.accountUUID to the MAIN uuid', mwSrc.includes('req.accountUUID = uuid;'));
// Unknown version / resolution failure → Task 240 contract: stream/subtitles/
// debug serve honest EMPTIES (never the main install's config); the manifest
// keeps the account alias (install resilience, never 404).
t('resolution failure → honest empty streams (never the main alias)', /if \(!version\) \{[\s\S]*?res\.json\(\{ streams: \[\] \}\);[\s\S]*?req\.url = `\/stremio\/\$\{uuid\}\/\$\{resourceRaw\}\$\{query\}`;[\s\S]*?return next\(\);/.test(mwSrc));
t('resolution failure → honest empty subtitles', /if \(!version\) \{[\s\S]*?res\.json\(\{ subtitles: \[\] \}\);/.test(mwSrc));
t('middleware responds ONLY with the honest empties (no status responses)', !mwSrc.includes('res.status'));
// Version resolution helpers exist and match label slugs for Task 226-era links.
t('resolveAccountVersion helper present', src.includes('async function resolveAccountVersion(uuid, slug)'));
t('versionLabelSlugOf helper present', src.includes('function versionLabelSlugOf(label)'));
t('resolver matches version id first, label slug second', /versions\.find\(\(v\) => v && typeof v\.id === 'string' && v\.id === slug\)\s*\n\s*\|\| versions\.find\(\(v\) => v && versionLabelSlugOf\(v\.label\) === slug\)/.test(src));
t('resolver rehydrates the account on a store miss', src.includes('await userStore.rehydrateIntoSyncStore(uuid)'));
// versionSid guard: an unsuitable version id can never rewrite to /snull/.
t('unsuitable versionSid → alias fallback', /if \(!versionSid\) \{[\s\S]*?req\.url = `\/stremio\/\$\{uuid\}\/\$\{resourceRaw\}\$\{query\}`;/.test(mwSrc));

// ── segmentConfigMiddleware must preserve a previous accountUUID stamp ──
// (the s-form rewrite has no uuid segment; overwriting with null would
// strand the version addon's gear on the generic dashboard)
t('accountUUID stamp preserved on s-form rewrite', src.includes('req.accountUUID = uuidSegment || req.accountUUID || null;'));

// ── manifest identity contract ──
t('manifest emits the per-version addon id', src.includes('const manifestId = vi ? `community.phoenix.addon.${vi.versionId}` : \'community.phoenix.addon\';'));
t('manifest emits the version label name (Task 233: "PhoeniX <label>")', src.includes("const manifestName = vi && vi.label ? `${ADDON_NAME} ${vi.label}` : ADDON_NAME;"));
t('configURL derives from req.accountUUID only', src.includes('const configUuid = req.accountUUID || null;'));
t('no "Unknown addon version" 404 response in code', !/res\.status\(404\)\.json\(\{ error: [^}]*version/i.test(src));
// Task 232: per-version naming — distinct description + semver build metadata
// + the gear link carrying the version identity.
t('manifest per-version description (Task 232)', src.includes('manifestDescription = vi && vi.label'));
t('manifest version string plain (Task 233 supersedes the 232 suffix)', src.includes('const manifestVersion = VERSION;'));
// Task 238: the gear link now stamps ?version=<id>&label=<slug> (the
// delete+re-create class) — the param stays version-install-only.
t('version gear configURL carries ?version=<versionId> (Task 232; +label Task 238)',
  src.includes('const configVersionParam = vi && configUuid') && src.includes('?version=${encodeURIComponent(vi.versionId)}') && src.includes('&label=${encodeURIComponent(labelSlug)}'));
t('version gear configURL appends the param (Task 232)', src.includes('`${hostUrl}/stremio/${configUuid}/configure${configVersionParam}`'));

console.log(`task231_verurl_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
