// Task 363 — moviesmod stage-by-stage live diagnosis (sandbox egress).
// Stage 1: getBaseUrl (domains tracker)  Stage 2: search  Stage 3: article links
// Stage 4: locker legs per row (ladder/driveseed/modrefer), timed individually.
'use strict';
const path = require('path');
const PROVIDER_PATH = path.join(__dirname, '..', 'src', 'nuvio', 'moviesmod.cjs');
const mod = require(PROVIDER_PATH);

const T0 = Date.now();
const ts = () => `[${((Date.now() - T0) / 1000).toFixed(1)}s]`;
const log = (...a) => console.log(ts(), ...a);

(async () => {
  // Stage 1: live domain
  let base = null;
  try { base = await Promise.race([mod.getBaseUrl(), new Promise(r => setTimeout(() => r(null), 20000))]); } catch (e) { log('getBaseUrl ERR', e.message); }
  log('stage1 baseUrl:', base);
  if (!base) process.exit(1);

  // Stage 2: search
  const q = 'Inception 2010';
  let results = [];
  try { results = await Promise.race([mod.search(base, q), new Promise(r => setTimeout(() => r([]), 25000))]); } catch (e) { log('search ERR', e.message); }
  log('stage2 search results:', results.length);
  for (const r of results.slice(0, 5)) log('  -', (r.title || '').slice(0, 70), '|', r.url);
  if (!results.length) process.exit(2);

  // Stage 3: article + download links
  const best = results.find(r => /inception/i.test(r.title || '')) || results[0];
  log('stage3 article:', best.url);
  const { fetchText } = (() => {
    // fetchText is module-private; re-derive via extractDownloadLinks on raw html
    return { fetchText: null };
  })();
  const html = await (async () => {
    const { loadGotScraping } = require(path.join(__dirname, '..', 'src', 'nuvio', 'got_scraping_helper.cjs'));
    const gs = await loadGotScraping();
    const res = await gs({
      url: best.url, headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', referer: base + '/' },
      timeout: { request: 25000 }, throwHttpErrors: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    return String(res.body || '');
  })();
  log('stage3 html bytes:', html.length, '| status-shape check:', /download/i.test(html));
  const links = mod.extractDownloadLinks(html);
  log('stage3 downloadLinks:', links.length);
  for (const l of links.slice(0, 10)) log('  row:', (l.quality || '').slice(0, 60), '→', (l.url || '').slice(0, 110));

  // Stage 4: one row end-to-end through the private resolver chain
  if (links.length) {
    const row = links.find(l => /modpro\.blog/.test(l.url)) || links.find(l => /modrefer\.in/.test(l.url)) || links[0];
    log('stage4 resolving row:', (row.url || '').slice(0, 110));
    try {
      const direct = await Promise.race([
        mod.resolveLinkToDirect(row.url, best.url, 'https://ignatiusphoenix-7u20.onrender.com'),
        new Promise(r => setTimeout(() => r(['TIMEOUT']), 30000)),
      ]);
      log('stage4 result:', JSON.stringify(direct).slice(0, 400));
    } catch (e) { log('stage4 ERR', e.message); }
  }
  log('done in', ((Date.now() - T0) / 1000).toFixed(1) + 's');
})();
