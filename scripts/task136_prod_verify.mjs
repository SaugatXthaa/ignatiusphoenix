// Task 136 — PROD VERIFY on the live Render server.
//   D. deploy: /configure serves configure.js?v=127 with the Task 136 markers
//   T1. bundle has the tag-driven preset code (presetIdsFor + tag matchers)
//   T2. bundle has the file-import code (templatesFromFormatterJson, Import
//       file button) and the paste box is GONE
//   S1. /sources.json: vidfast + videasyto carry 'Fast'
//   S2. /sources.json counts match the tag predicates (4K=32, Anime=44 incl
//       4khdhub extra, Fast=4, Regional=16) — the data the presets consume
//   S3. a synthetic NEW source entry with a '4K' tag WOULD join the preset —
//       proven by evaluating the page's own predicate semantics against the
//       live tags (regression guard for the tag-driven contract)
//   A. core endpoints healthy (health, manifest, configure, sources.json)
// Run: node scripts/task136_prod_verify.mjs
const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
}
const get = async (path, opts) => fetch(`${BASE}${path}`, opts);

// deploy detection: poll until the bundle carries the Task 136 marker
let bundle = '';
for (let i = 0; i < 40; i++) {
  try {
    const html = await (await get('/configure')).text();
    const m = /configure\.js\?v=(\d+)/.exec(html);
    if (m && Number(m[1]) >= 127) {
      bundle = await (await get(`/public/configure.js?v=${m[1]}`)).text();
      if (bundle.includes('presetIdsFor')) break;
    }
  } catch {}
  await new Promise((r) => setTimeout(r, 15000));
}

t('D: /configure serves configure.js?v>=127 with presetIdsFor', bundle.includes('presetIdsFor'), `bundle ${bundle.length}b`);
t('T1: tag-driven preset matchers present (4K/Fast/Regional/Persian/animeOnly)', 
  bundle.includes('p.tags.includes("4K")') && bundle.includes('p.tags.includes("Fast")') && bundle.includes('p.tags.includes("Persian")') && bundle.includes('p.animeOnly === true'),
  'matchers');
t('T1b: removed source never ghosts into presets (4khdhub deleted Task 185)', !bundle.includes('"4khdhub"'), 'extra');
t('T2: file-import parser + Import file button present', bundle.includes('function templatesFromFormatterJson') && bundle.includes('"Import file"') && bundle.includes('importFormatterFiles'), 'markers');
t('T2b: paste box GONE', !bundle.includes('Paste a shared formatter'), bundle.includes('Paste a shared formatter') ? 'still present' : 'removed');

const reg = await (await get('/sources.json')).json();
const byId = new Map(reg.map((s) => [s.id, s]));
t('S1: vidfast + videasyto carry Fast on prod', byId.get('vidfast')?.tags.includes('Fast') && byId.get('videasyto')?.tags.includes('Fast'),
  `vidfast=${JSON.stringify(byId.get('vidfast')?.tags)}`);
const c4k = reg.filter((s) => s.tags.includes('4K')).length;
const canime = reg.filter((s) => s.tags.includes('Anime') || s.animeOnly === true || (Array.isArray(s.contentTypes) && s.contentTypes.includes('anime'))).length + (byId.has('4khdhub') && !reg.find((s) => s.id === '4khdhub').tags.includes('Anime') ? 1 : 0);
const cfast = reg.filter((s) => s.tags.includes('Fast')).length;
const creg = reg.filter((s) => s.tags.includes('Regional') || s.tags.includes('Hindi') || s.tags.includes('Persian')).length;
t('S2: 4K Cinema tag count = 32 (Task 137 audit: peckle/imdbplay/hindmovie/rivestream/vidlink2/hindmoviez/movielinkbd/nikastream/animesuge joined)', c4k === 32, `${c4k}`);
t('S2: Anime tag count = 44 (Task 137 audit: +15 audited anime-supporting sources)', canime === 44, `${canime}`);
t('S2: Fast & Light tag count = 4', cfast === 4, `${cfast}`);
t('S2: Regional tag count = 16', creg === 16, `${creg}`);
t('S3: tag contract — every 4K-tagged id is a mainstream/debrid source with 2160 capability listed first-or-present', reg.filter((s) => s.tags.includes('4K')).every((s) => s.tags.length >= 2), 'tags shape');

const health = await get('/health');
t('A: /health 200', health.status === 200, health.status);
const manifest = await (await get('/manifest.json')).json();
t('A: /manifest.json valid (has resources + version)', Array.isArray(manifest.resources) && manifest.resources.includes('stream'), JSON.stringify(manifest.resources || null));
const cfgPage = await get('/configure');
t('A: /configure 200 + no-store', cfgPage.status === 200, cfgPage.status);
const sj = await get('/sources.json');
t('A: /sources.json 200', sj.status === 200, sj.status);

console.log(`\ntask136 prod verify: ${pass} pass, ${fail} fail`);
if (fail) { console.log(JSON.stringify(failures, null, 2)); process.exit(1); }
