// Task 575 — the UI label law + status anime-testing floor (offline, deterministic).
//   ① sanitizeDisplayLabel vectors — bare-host labels lose every dot-suffix,
//     plain brand labels pass byte-identical (the never-mangle law).
//   ② live registry law — EVERY created source's label passes the bare-host
//     gate (no UI surface can ever render a domain), kdramain's display
//     label is 'kdrama' (user: "rename this k-drama.in to kdrama only"),
//     and the wire base stays https://k-drama.in (wire-only rename).
//   ③ status-section anime testing (user backlog Task 2) — kdramain carries
//     the 'Anime' instance tag, so SourceMonitor.basketFor rides the
//     Task-316 MIXED basket (5 general + 3 anime probes) instead of the
//     general-only basket; behavioral proof mirrors the Task-566 harness.
//   ④ KDramaIn card-title strings are domain-free ('[kdrama …]' / 'kdrama - …').
//   ⑤ boot-order law — createSources sanitizes labels BEFORE
//     registerSourceCapabilitiesAll, so no observer (/sources.json,
//     manifest descriptors, /api/status records) can see a raw domain label.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);
const registry = require_('../src/utils/sourceRegistry.cjs');
const { sanitizeDisplayLabel } = registry;
const { createSources } = await import('../src/source/index.js');
const { probeSourceBasket } = await import('../src/utils/SourceMonitor.js');

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ FAIL: ${name} ${extra}`); }
};

// ① sanitizeDisplayLabel vectors
const V = [
  ['k-drama.in', 'k-drama'],
  ['anisnatch.cz', 'anisnatch'],
  ['a.111477.xyz', 'a'],
  ['Moflix', 'Moflix'],
  ['2Peckle', '2Peckle'],
  ['Vavoo VOD', 'Vavoo VOD'],
  ['AnimeGG', 'AnimeGG'],
  ['', ''],
  [null, ''],
  ['The Office', 'The Office'],
];
for (const [inp, want] of V) {
  check(`sanitizeDisplayLabel(${JSON.stringify(inp)}) → ${JSON.stringify(want)}`, sanitizeDisplayLabel(inp) === want, `got ${JSON.stringify(sanitizeDisplayLabel(inp))}`);
}

// ② live registry law — labels are clean at the only place every UI reads
const noop = async () => ({});
const sources = createSources(noop);
const BARE_HOST_RE = /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+$/i;
const dirty = sources.filter((s) => BARE_HOST_RE.test(String(s.label || '')));
check('NO source label is a bare domain after boot sanitize', dirty.length === 0, JSON.stringify(dirty.map((s) => `${s.id}:${s.label}`)));
const kdi = sources.find((s) => s.id === 'kdramain');
check('kdramain display label is exactly "kdrama" (user rename)', kdi && kdi.label === 'kdrama', kdi?.label);
check('kdramain wire base stays https://k-drama.in (wire-only rename)', kdi && kdi.baseUrl === 'https://k-drama.in', kdi?.baseUrl);
check('registry count unchanged at 80 (Task 571 floor)', sources.length === 80, sources.length);
check('sanitize never mangles any real label (all labels non-empty)', sources.every((s) => String(s.label || '').length > 0), 'labels');

// ③ status-section anime testing — kdramain rides the mixed basket
const KDRA_TAGS = ['HLS', '1080p', 'Multi-Server', 'Multi-Audio', 'Subtitles', 'Drama', 'Anime'];
check('kdramain instance tags mirror the curated set incl Anime', JSON.stringify(kdi.tags) === JSON.stringify(KDRA_TAGS), JSON.stringify(kdi.tags));
{
  const seen = [];
  const fakeSource = {
    id: 'kdramain-fake', label: 'kdrama', tags: KDRA_TAGS.slice(),
    async handleInternal(_ctx, type, parsedId) {
      seen.push({ type, id: parsedId.id });
      return [{ url: 'https://cdn.example/s1.m3u8', name: 'card' }];
    },
  };
  await probeSourceBasket(fakeSource, false, 0); // isAnimeOnly=false — the TAGS decide
  check('kdramain-shaped source probed with 8 titles (5 general + 3 anime)', seen.length === 8, `got ${seen.length}`);
  const animeIds = [134667, 127532, 209867, 229192, 101172]; // ANIME_PROBES pools
  const animeMovies = [372058, 129, 994631]; // ANIME_MOVIE_PROBES
  const generalIds = [15239678, 1375666, 8178634, 2119532, 10872600, 1396, 1399, 66732, 2316]; // MOVIE+SERIES pools
  const ids = seen.map((s) => s.id);
  check('basket includes anime-pool probes (the site carries anime — Frieren S2E1 delivery-proven Task 571)', ids.some((id) => animeIds.includes(id) || animeMovies.includes(id)), JSON.stringify(ids));
  check('basket still includes mainstream probes (the site carries movies — Dune 2 delivery-proven Task 571)', ids.some((id) => generalIds.includes(id)), JSON.stringify(ids));
}
{
  // control — a tagless source keeps the general-only 5-probe basket
  const seen = [];
  const fakeSource = {
    id: 'plain-fake', label: 'Plain',
    async handleInternal(_ctx, type, parsedId) { seen.push({ type, id: parsedId.id }); return [{ url: 'https://cdn.example/s1.m3u8', name: 'card' }]; },
  };
  await probeSourceBasket(fakeSource, false, 0);
  check('control: tagless source still rides the general-only 5-probe basket (no drift)', seen.length === 5, `got ${seen.length}`);
}
// the Task-566 anime-catalog set is untouched by this task
const MON = readFileSync(new URL('../src/utils/SourceMonitor.js', import.meta.url), 'utf8');
const setBlock = MON.match(/const ANIME_STATUS_SOURCE_IDS = new Set\(\[([\s\S]*?)\]\);/);
const setIds = (setBlock?.[1] || '').match(/'([a-z0-9]+)'/g)?.map((s) => s.replace(/'/g, '')) || [];
check('ANIME_STATUS_SOURCE_IDS still exactly the Task-566 five (kdramain NOT in it — mixed basket, not anime-only)',
  JSON.stringify([...setIds].sort()) === JSON.stringify(['animesalt', 'anisnatch', 'gotaku', 'nekowatch', 'toonworld4all'].sort()), JSON.stringify(setIds));

// ④ KDramaIn card-title strings are domain-free (template strings only —
// comments may still cite the historical domain for the evidence trail)
const KDI_SRC = readFileSync(new URL('../src/source/KDramaIn.js', import.meta.url), 'utf8');
check('KDramaIn card head is [kdrama …]', KDI_SRC.includes('`[kdrama ${label}]`'), 'template');
check('KDramaIn card name is kdrama - …', KDI_SRC.includes('`kdrama - ${label}`'), 'template');
const kdiTemplates = KDI_SRC.match(/`[^`]*`/g) || [];
check('KDramaIn NO template string carries the domain', kdiTemplates.every((t) => !t.includes('k-drama.in')), JSON.stringify(kdiTemplates.filter((t) => t.includes('k-drama.in'))));
const kdiDomainLines = KDI_SRC.split('\n').filter((l) => /k-drama\.in/.test(l));
// code portion = line minus the allowed baseUrl literal, minus any // comment
// (https:// survives because the allowed literal is removed FIRST)
const codePortion = (l) => {
  const s = l.replace("this.baseUrl = 'https://k-drama.in'", '');
  const ci = s.indexOf('//');
  return ci === -1 ? s : s.slice(0, ci);
};
check('KDramaIn domain appears ONLY in comments + the baseUrl wire literal',
  kdiDomainLines.every((l) => !/k-drama\.in/.test(codePortion(l))),
  JSON.stringify(kdiDomainLines.filter((l) => /k-drama\.in/.test(codePortion(l)))));

// ⑤ boot-order law — sanitize runs BEFORE the capability registration
const IDX_SRC = readFileSync(new URL('../src/source/index.js', import.meta.url), 'utf8');
const sanitIdx = IDX_SRC.indexOf('sanitizeDisplayLabel(s.label)');
const regIdx = IDX_SRC.indexOf('registerSourceCapabilitiesAll(sources)');
check('createSources sanitizes labels BEFORE registerSourceCapabilitiesAll (no observer sees a raw domain)', sanitIdx > -1 && regIdx > -1 && sanitIdx < regIdx, `sanit=${sanitIdx} reg=${regIdx}`);
check('sourceRegistry exports sanitizeDisplayLabel', typeof sanitizeDisplayLabel === 'function', typeof sanitizeDisplayLabel);

console.log(`\ntask575_ui_label_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
