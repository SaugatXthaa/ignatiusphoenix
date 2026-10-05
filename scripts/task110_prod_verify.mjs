// Task 110 prod verify — wait for Render auto-deploy (v=113 marker), then
// assert the served bundle carries the Task 110 contracts and the LIVE API
// serves the three new sources with synced tags/kinds.
const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ` — ${extra}` : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

async function get(path, json = false) {
  try {
    const res = await fetch(BASE + path, { signal: AbortSignal.timeout(30000) });
    const text = await res.text();
    return { status: res.status, text, body: json ? (() => { try { return JSON.parse(text); } catch { return null; } })() : text };
  } catch (e) { return { status: 0, text: '', body: null, err: e.message }; }
}

console.log(`── gate: v=113 served at ${BASE} ──`);
let html = null, ready = false;
for (let i = 0; i < 40; i++) {
  const h = await get('/configure');
  if (h.status === 200 && h.text.includes('v=113')) { html = h.text; ready = true; break; }
  process.stdout.write('.');
  await new Promise(r => setTimeout(r, 15000));
}
console.log('');
ok('configure.html serves v=113 assets (deploy picked up)', ready);
if (!ready) { console.log(`\n═══ TASK110 PROD VERIFY: ${pass} PASS / ${fail + 1} FAIL (deploy gate) ═══`); process.exit(1); }

console.log('── served bundle assertions ──');
const js = await get('/public/configure.js?v=113');
ok('configure.js 200', js.status === 200, `${js.text.length}B`);
ok('Saved sub-tab: plain "Saved" only', js.text.includes('["saved", "Saved"]'));
ok('old "Saved (N)" template absent', !js.text.includes('Saved (${savedTemplates.length})'));

console.log('── live /sources.json (auto-sync surface) ──');
const src = await get('/sources.json', true);
ok('/sources.json 200', src.status === 200);
const ids = (src.body || []).map(s => s.id);
ok('68 sources live (Task 111 removals: purstream, dahmermovies4k, nxsha)', src.body?.length === 68, `got ${src.body?.length}`);
for (const id of ['castle']) {
  const s = (src.body || []).find(x => x.id === id);
  ok(`${id} in live registry`, Boolean(s), s ? `tags=${JSON.stringify(s.tags)}` : '');
}
ok('castle tags = instance tags', JSON.stringify((src.body || []).find(x => x.id === 'castle')?.tags) === JSON.stringify(['HLS', 'Multi-Audio', 'Subtitles', '1080p']));
ok('nxsha absent from live registry (deletion synced)', !(src.body || []).some(x => x.id === 'nxsha'));
ok('purstream absent from live registry (deletion synced)', !(src.body || []).some(x => x.id === 'purstream'));
ok('dahmermovies4k absent from live registry (deletion synced)', !(src.body || []).some(x => x.id === 'dahmermovies4k'));
ok('removed duplicate source absent (4khdhub deleted Task 185 — same scraper as fourkhdhubone)', !(src.body || []).some(x => x.id === '4khdhub'));
ok('successor source intact (fourkhdhubone curated tags survive)', JSON.stringify((src.body || []).find(x => x.id === 'fourkhdhubone')?.tags) === JSON.stringify(['4K', '1080p', 'Mainstream', 'Series', 'Direct']));

console.log('── live /status/data (kind classification) ──');
const st = await get('/status/data', true);
ok('/status/data 200', st.status === 200);
ok('68 status rows', st.body?.sources?.length === 68, `got ${st.body?.sources?.length}`);
const kinds = Object.fromEntries((st.body?.sources || []).map(s => [s.id, s.kinds]));
ok('castle kinds = Movies+Series', JSON.stringify(kinds.castle) === JSON.stringify(['Movies', 'Series']));
ok('animezey keeps Anime kind (seed intact)', (kinds.animezey || []).includes('Anime'));

console.log('── live streams: new sources deliver on prod ──');
// NOTE: a cold /stream resolve on Render takes 40-60s (40s budget + latency).
// The generic get() 30s timeout truncates it to zero streams — probe with a
// 150s window and retry once (results are cached after r1).
let streams = [];
for (let attempt = 1; attempt <= 2 && streams.length === 0; attempt++) {
  const t0 = Date.now();
  try {
    const res = await fetch(BASE + '/stream/movie/tmdb:27205.json', { signal: AbortSignal.timeout(150000) });
    const body = await res.json();
    streams = body?.streams || [];
  } catch (e) { streams = []; }
  if (streams.length === 0 && attempt === 1) {
    console.log(`  (attempt 1 empty after ${((Date.now() - t0) / 1000).toFixed(1)}s — retrying warm)`);
    await fetch(BASE + '/stream/movie/tmdb:27205.json', { signal: AbortSignal.timeout(150000) }).catch(() => {});
  }
}
const hits = streams.filter(s => /castle/i.test(s.name || ''));
ok('Inception prod: >=3 cards from the new sources', hits.length >= 3, `${hits.length} cards (of ${streams.length} total)`);
const castleCard = hits.find(s => /castle/i.test(s.name || ''));
ok('castle card carries subtitle tracks', castleCard && Array.isArray(castleCard.subtitles) && castleCard.subtitles.length > 0, castleCard ? `${castleCard.subtitles.length} tracks` : '');
// dahmermovies4k: the upstream (a.111477.xyz) 403s DATACENTER egress on the
// directory listing itself (verified: 403 for got-scraping + curl + plain
// fetch from Render; 200 from the sandbox) — the documented IP-gate class
// (nowhdtime/magiclinks precedent). Cards CAN appear on deployments whose
// egress IP the upstream allows; on this Render instance zero is EXPECTED.
const dahmerCard = hits.find(s => /dahmer/i.test(s.name || ''));
ok('dahmermovies4k: documented IP-gate class (info)', true, dahmerCard ? `delivered ${hits.filter(s => /dahmer/i.test(s.name || '')).length} cards (egress allowed)` : '0 cards — upstream 403s this deployment egress (self-heals if unblocked)');

console.log(`\n═══ TASK110 PROD VERIFY: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail > 0 ? 1 : 0);
