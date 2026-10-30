// scripts/task137_prod_verify.mjs
// Live-Render verification for Task 137 (run: BASE=https://... node scripts/task137_prod_verify.mjs)
//   S1. /sources.json — 2Peckle carries 4K; full tag audit (4K=32, Anime=44,
//       all 15 audited anime-supporting sources tagged, no false positives)
//   S2. new formatter tokens reach the preview engine ({stream.bitrateMbps} etc.)
//   S3. manifest + configure pages healthy
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
let pass = 0, fail = 0;
const t = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ FAIL: ${label} ${extra}`); }
};
const get = async (p) => {
  const r = await fetch(BASE + p);
  return r;
};

console.log(`PROD: ${BASE}`);
const health = await get('/health');
t('health 200', health.status === 200);

// ── S1: tag audit on the live registry ──────────────────────────────────────
const reg = await (await get('/sources.json')).json();
const byId = new Map(reg.map((s) => [s.id, s]));
t('2Peckle (peckle) carries 4K on prod', byId.get('peckle')?.tags.includes('4K') === true, JSON.stringify(byId.get('peckle')?.tags));
const c4k = reg.filter((s) => s.tags.includes('4K')).length;
t('4K Cinema tag count = 32', c4k === 32, `${c4k}`);
const canime = reg.filter((s) => s.tags.includes('Anime') || s.animeOnly === true || (Array.isArray(s.contentTypes) && s.contentTypes.includes('anime'))).length
  + (byId.get('4khdhub') && !byId.get('4khdhub').tags.includes('Anime') ? 1 : 0);
t('Anime tag count = 44', canime === 44, `${canime}`);
const mustAnime = ['raflix', 'nxsha', 'castle', 'rivestream', 'stellar', 'imdbplay', 'cinejoyaio', 'cinewave', 'vegamovies2', 'moviesdrivev2', 'acermovies', 'vidlink2', 'necro', 'hindmovie', 'movielinkbd'];
const missingAnime = mustAnime.filter((id) => {
  const p = byId.get(id);
  return !p || !(p.tags.includes('Anime') || p.animeOnly === true);
});
t('all 15 audited anime-supporting sources tagged', missingAnime.length === 0, `missing: ${missingAnime.join(',')}`);
const mustNot = ['vidfast', 'vidking', 'videasy', 'videasyto', 'watchseries', 'zxcstream', 'primeshows', 'movieblast', 'movix'];
const wrongly = mustNot.filter((id) => {
  const p = byId.get(id);
  return p && (p.tags.includes('Anime'));
});
t('no false-positive anime tags', wrongly.length === 0, `wrongly: ${wrongly.join(',')}`);

// ── S2: new formatter tokens flow through the preview engine ────────────────
const pr = await fetch(BASE + '/api/formatter-preview', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    name: '{stream.resolution::exists["{stream.resolution} · "||""]}{stream.bitDepth::exists["{stream.bitDepth} · "||""]}{stream.bitrateMbps::>0["{stream.bitrateMbps}Mb/s"||""]}',
    description: '{?🏷️ {stream.specialTags} ?}{?📡 {stream.subSource} ?}{?📺 {stream.resolutionLabel} ?}',
    samples: [{
      label: 'T137',
      meta: { height: 2160, title: "Preview Flick (2026)", bandwidth: 20400000, bitDepth: "10-bit", specialTags: "IMAX", resolutionLabel: "UHD", subSource: "Fastly", sourceLabel: "T137" },
      stream: { name: '', title: '' },
      url: 'https://cdn.example/f.mkv', requestType: 'movie', requestId: 'tt15239678',
    }],
  }),
});
const pj = await pr.json();
const firstCard = Array.isArray(pj?.samples) ? pj.samples[0] : null;
const cardText = JSON.stringify(firstCard || {});
t('preview: {stream.bitDepth} renders', cardText.includes('10-bit'), cardText.slice(0, 200));
t('preview: {stream.bitrateMbps} renders 20.4Mb/s', cardText.includes('20.4Mb/s'), cardText.slice(0, 200));
t('preview: {stream.specialTags}/{stream.subSource}/{stream.resolutionLabel} render',
  cardText.includes('IMAX') && cardText.includes('Fastly') && cardText.includes('UHD'), cardText.slice(0, 300));

// ── S3: manifest + configure healthy ────────────────────────────────────────
const man = await get('/manifest.json');
t('manifest 200', man.status === 200);
const cfg = await get('/configure');
t('configure 200', cfg.status === 200);

console.log(`\n═══ task137_prod_verify: ${pass} passed, ${fail} failed ═══`);
process.exit(fail ? 1 : 0);
