// Task 574 — embed-layer census driver for SnatchCDN / Vidwish / Megaplay.
// Dumps the live loadSVs roster, then walks each target provider's
// /video/ page → iframe → embed page → blob → stream probe, printing the
// exact shape of every layer (evidence for the deeper embed extraction).
'use strict';
const lane = require('../src/nuvio/anisnatch.cjs');
const { apiCall, getSnatchToken, resolveServerSourceFresh, extractIframe, parseSourceBlob } = lane._internals;
const { fetchWithReferer } = lane._internals;
const { matchAnime } = lane;
const BASE = 'https://anisnatch.cz';

(async () => {
  const token = await getSnatchToken();
  console.log('snatchToken:', token ? token.slice(0, 16) + '…' : String(token));
  const anime = await matchAnime({ title: 'Frieren: Beyond Journey\'s End', anilistId: 52991, wantMovie: false });
  if (!anime) { console.log('NO MATCH'); process.exit(1); }
  console.log('matched:', anime.id, anime.title_en || anime.title);
  const ep = 1;
  const svs = await apiCall('api/loadSVs', { id: anime.id, ep, token });
  if (!svs || !svs.success || !svs.server) { console.log('loadSVs FAIL:', JSON.stringify(svs).slice(0, 300)); process.exit(1); }
  for (const cat of ['sub', 'dub', 'soft-sub']) {
    const list = Array.isArray(svs.server[cat]) ? svs.server[cat] : [];
    console.log(`\n== ${cat} (${list.length}) ==`);
    for (const s of list) console.log(`  p${s.priority} ${s.title} server=${s.server} source=${String(s.source).slice(0, 60)}`);
  }

  // per-provider embed walk for the three targets
  for (const cat of ['sub', 'dub', 'soft-sub']) {
    for (const s of (svs.server[cat] || [])) {
      const t = String(s.title || '').toLowerCase();
      if (!/snatchcdn|snatch-cdn|vidwish|megaplay/.test(t)) continue;
      const key = `${cat}_${s.title}`;
      console.log(`\n=== ${key} source=${s.source} ===`);
      const ctx = { snatchToken: token, animeId: anime.id };
      const r = await resolveServerSourceFresh(s.source, ctx).catch(e => ({ __err: e.message }));
      if (r && r.__err) { console.log('  resolve THREW:', r.__err); continue; }
      if (!r) {
        console.log('  resolve → null (shape dump follows)');
        const pageRef = BASE + '/home';
        const page = await fetchWithReferer(BASE + '/video/' + s.source, pageRef);
        console.log('  /video/ status:', page.status, 'len:', page.body.length);
        const html = page.body.toString('utf8');
        console.log('  challenge?', /Wait a moment/.test(html), '| blob?', !!parseSourceBlob(html));
        const ifr = extractIframe(html);
        console.log('  iframe:', ifr ? ifr.slice(0, 90) : null);
        if (ifr) {
          const ipage = await fetchWithReferer(ifr, pageRef);
          console.log('  embed page status:', ipage.status, 'len:', ipage.body.length);
          if (ipage.body.length) {
            const ihtml = ipage.body.toString('utf8');
            console.log('  embed blob?', !!parseSourceBlob(ihtml));
            console.log('  embed head:', ihtml.replace(/\s+/g, ' ').slice(0, 300));
          }
        }
        continue;
      }
      console.log('  sources:', JSON.stringify(r.sources.map(x => ({ t: x.type, u: x.url.slice(0, 90) }))));
      console.log('  referer shipped:', r.referer);
      console.log('  subtitles:', JSON.stringify((r.subtitles || []).map(x => x.label)));
    }
  }
  process.exit(0);
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
