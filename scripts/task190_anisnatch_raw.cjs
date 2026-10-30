#!/usr/bin/env node
// Task 190d — raw api/loadSVs probe: the title search matches but loadSVs
// comes back empty. Decrypt the RAW server payload to classify:
// empty-server-list vs shape drift vs auth/decrypt rejection vs genuine zero.
const mod = require('../src/nuvio/anisnatch.cjs');
const BASE = 'https://anisnatch.top';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const checksum = (str) => { let r = 0; for (let i = 0; i < str.length; i++) r += str.charCodeAt(i); return String(r); };
const accurateNow = (s) => Date.now() / 1000 + (s.serverTime - s.loadClock + 60);

(async () => {
  const anime = await mod.matchAnime({ title: "Frieren: Beyond Journey's End", wantMovie: false });
  console.log('matchAnime →', anime ? `id=${anime.id} al=${anime.al} title=${anime.title} episodes=${anime.episodes}` : 'NULL');
  if (!anime) process.exit(1);

  const session = await mod.getSession();
  console.log(`session ok: charset=${session.charset?.length} marker=${session.marker?.length}B fetchedAt=${Math.round((Date.now() - session.fetchedAt) / 1000)}s ago`);

  const { buildWireBody, decryptResponse } = mod._internals;
  const gs = (await import('got-scraping')).gotScraping;

  for (const [label, obj] of [
    ['loadSVs ep1', { id: anime.id, ep: 1, token: null }],
    ['loadSVs ep1 (string id)', { id: String(anime.id), ep: 1, token: null }],
  ]) {
    const body = buildWireBody(JSON.stringify(obj), session);
    const auth = checksum(JSON.parse(body).token);
    const url = `${BASE}/api/loadSVs/${Math.floor(accurateNow(session))}`;
    try {
      const res = await gs({
        url, method: 'POST', body,
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Referer: BASE + '/home', 'Accept-Language': 'en-US' },
        timeout: { request: 20000 }, retry: { limit: 0 },
        headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
      });
      console.log(`\n[${label}] HTTP ${res.statusCode} raw ${res.rawBody.length}B`);
      const out = decryptResponse(Buffer.from(res.rawBody), auth, session.marker);
      const s = JSON.stringify(out);
      console.log('decrypted:', s ? s.slice(0, 600) : '(empty/undecryptable)');
      if (out && out.server) {
        for (const [cat, list] of Object.entries(out.server)) {
          console.log(`  cat ${cat}: ${Array.isArray(list) ? list.length + ' server(s)' : typeof list}`);
        }
      }
    } catch (e) {
      console.log(`[${label}] transport error:`, e?.message || e);
    }
  }
  process.exit(0);
})();
