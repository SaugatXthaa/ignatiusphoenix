#!/usr/bin/env node
// Task 226 unit: per-config-version manifest URL machinery
// - VERSION_URL_RE: every accepted URL form (dot/slash × slug/none × resource)
// - versionSlugOf: slug normalization parity with the configure page
// - findVersionBySlug: first-match order, -2/-3 collision suffixes, id alias
// Run: node scripts/task226_verurl_unit.mjs
import { readFileSync } from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

let pass = 0, fail = 0;
function t(name, cond) { if (cond) { pass++; } else { fail++; console.log('  FAIL: ' + name); } }

// The middleware functions live inside src/index.js (not exported) — extract
// and evaluate the three pure helpers in isolation.
const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const reMatch = src.match(/const VERSION_URL_RE = (\/.+\/i);/);
const slugFn = src.match(/function versionSlugOf\(label\) \{[\s\S]*?\n\}/);
const findFn = src.match(/function findVersionBySlug\(accountConfig, slug\) \{[\s\S]*?\n\}/);
t('helpers present in src/index.js', Boolean(reMatch && slugFn && findFn));

const sandbox = new Function(`
  const VERSION_URL_RE = ${reMatch[1]};
  ${slugFn[0]}
  ${findFn[0]}
  return { VERSION_URL_RE, versionSlugOf, findVersionBySlug };
`)();
const { VERSION_URL_RE, versionSlugOf, findVersionBySlug } = sandbox;

const U = '55057f5a-43f1-42e1-ae5e-165355f80621';

// ── URL form matrix ──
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

// ── slug normalization ──
t('slug AIO', versionSlugOf('AIO') === 'aio');
t('slug Movies & Series', versionSlugOf('Movies & Series') === 'movies-series');
t('slug spaces+dashes', versionSlugOf('  Anime -- Movies  ') === 'anime-movies');
t('slug unicode (combining mark → dash, parity with page)', versionSlugOf('Änime ✦') === 'a-nime');
t('slug empty label → version fallback', versionSlugOf('') === 'version');
t('slug whitespace label → version fallback', versionSlugOf('   ') === 'version');
t('slug empty fallback', versionSlugOf('   ') === 'version');
t('slug trailing dash after slice', versionSlugOf('a'.repeat(41)) === 'a'.repeat(40));

// ── resolution ──
const versions = [
  { id: 'vaio', label: 'AIO', config: { a: 1 } },
  { id: 'vmovies', label: 'Movies & Series', config: { b: 2 } },
  { id: 'vdup', label: 'aio', config: { c: 3 } },
  { id: 'vdup2', label: 'AIO', config: { d: 4 } },
];
t('find AIO (first)', findVersionBySlug({ local_versions: versions }, 'aio') === versions[0]);
t('find Movies slug', findVersionBySlug({ local_versions: versions }, 'movies-series') === versions[1]);
t('find collision -2 → third', findVersionBySlug({ local_versions: versions }, 'aio-2') === versions[2]);
t('find collision -3 → fourth', findVersionBySlug({ local_versions: versions }, 'aio-3') === versions[3]);
t('find by version id alias', findVersionBySlug({ local_versions: versions }, 'vmovies') === versions[1]);
t('find case-insensitive', findVersionBySlug({ local_versions: versions }, 'AIO') === versions[0]);
t('find miss → null', findVersionBySlug({ local_versions: versions }, 'nope') === null);
t('find empty versions → null', findVersionBySlug({}, 'aio') === null);
t('find no local_versions → null', findVersionBySlug(null, 'aio') === null);

console.log(`task226_verurl_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
