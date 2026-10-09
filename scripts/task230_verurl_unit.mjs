#!/usr/bin/env node
// Task 230 unit: config-version install URLs = MAIN-ACCOUNT ALIASES
// (supersedes the Task 226 per-version snapshot machinery)
// - VERSION_URL_RE: every accepted URL form (dot/slash × slug/none × resource)
// - versionInstallMiddleware: pure rewriter — ANY slug form rewrites into the
//   canonical /stremio/<uuid>/<resource> account form (slug is cosmetic);
//   unknown/renamed slugs can never 404 a manifest again
// - manifest identity: ONE main addon id/name for every install form
// Run: node scripts/task230_verurl_unit.mjs
import { readFileSync } from 'fs';

let pass = 0, fail = 0;
function t(name, cond) { if (cond) { pass++; } else { fail++; console.log('  FAIL: ' + name); } }

// The middleware lives inside src/index.js (not exported) — extract the pure
// regex + middleware source and evaluate the regex in isolation; the
// middleware is asserted against its own source text (structural contract).
const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const reMatch = src.match(/const VERSION_URL_RE = (\/.+\/i);/);
const mwMatch = src.match(/function versionInstallMiddleware\(req, res, next\) \{[\s\S]*?\n\}/);
t('VERSION_URL_RE present', Boolean(reMatch));
t('versionInstallMiddleware present', Boolean(mwMatch));

const VERSION_URL_RE = new Function(`return ${reMatch[1]};`)();
const mwSrc = mwMatch[0];

const U = '55057f5a-43f1-42e1-ae5e-165355f80621';

// ── URL form matrix (unchanged acceptance — legacy links keep resolving) ──
const forms = [
  [`/stremio/${U}/manifest.json`, null, '/', 'manifest.json'],          // plain account slash → pass-through
  [`/stremio/${U}.manifest.json`, null, '.', 'manifest.json'],          // dot alias
  [`/${U}.manifest.json`, null, '.', 'manifest.json'],                  // dot alias without /stremio/
  [`/stremio/${U}-aio.manifest.json`, 'aio', '.', 'manifest.json'],     // version dot
  [`/stremio/${U}-aio/manifest.json`, 'aio', '/', 'manifest.json'],     // version slash
  [`/stremio/${U}-AIO.MANIFEST.json`, 'AIO', '.', 'MANIFEST.json'],     // case-insensitive
  [`/stremio/${U}-aio/stream/series/tmdb:37854:1:1.json`, 'aio', '/', 'stream/series/tmdb:37854:1:1.json'],
  [`/stremio/${U}-aio/subtitles/movie/tt1.json`, 'aio', '/', 'subtitles/movie/tt1.json'],
  [`/stremio/${U}-aio/debug/stream`, 'aio', '/', 'debug/stream'],
  [`/stremio/${U}-aio/configure`, 'aio', '/', 'configure'],
  [`/stremio/${U}-movies-series.manifest.json`, 'movies-series', '.', 'manifest.json'],
  [`/stremio/${U}-aio-2.manifest.json`, 'aio-2', '.', 'manifest.json'],
  [`/stremio/${U}-totally-renamed-or-unknown.manifest.json`, 'totally-renamed-or-unknown', '.', 'manifest.json'], // slug drift = still accepted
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
  `/stremio/${U}-aio/unknown-resource`,
  `/stremio/${U}-aio/manifest.jsonx`,
  `/configure`,
  `/public/logo.png`,
];
for (const url of rejects) t(`reject ${url}`, !VERSION_URL_RE.exec(url));

// ── middleware contract: pure alias rewriter ──
// No-slug slash form passes through untouched (the account path owns it).
t('pass-through: plain account slash form', mwSrc.includes("if (!slug && sep === '/') return next();"));
// EVERY slug form (and both dot aliases) lands on the canonical account URL.
t('rewrite target is the canonical account form', mwSrc.includes('req.url = `/stremio/${uuid}/${resourceRaw}${query}`;'));
t('falls through after rewrite (no app.handle re-entry)', !mwSrc.includes('app.handle'));
t('falls through after rewrite (next, not response)', !mwSrc.includes('res.status') && !mwSrc.includes('res.json'));
// The snapshot machinery is GONE: no slug→version resolution, no per-version
// store seeding, no version identity stamping, no "Unknown addon version".
t('no slug→version resolution left', !/findVersionBySlug|versionSlugOf/.test(src.split('app.use(versionInstallMiddleware)')[0].split('// ──────────── Task 230')[1] || ''));
t('no version snapshot seeding in middleware', !mwSrc.includes('configSync.setConfig'));
t('no req.versionInstall stamping anywhere', !src.includes('req.versionInstall'));
t('no "Unknown addon version" 404 response in code', !/res\.status\(404\)\.json\(\{ error: [^}]*version/i.test(src));

// ── manifest identity contract ──
t('manifest emits the ONE main addon id', src.includes("const manifestId = 'community.phoenix.addon';"));
t('manifest emits the ONE main addon name', src.includes('const manifestName = ADDON_NAME;'));
t('no per-version addon id interpolation', !src.includes('community.phoenix.addon.${'));
t('configURL derives from req.accountUUID only', src.includes('const configUuid = req.accountUUID || null;'));

console.log(`task230_verurl_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
