import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const url = process.argv[2] || 'https://gogoanime.by/sousou-no-frieren-2nd-season-episode-10-english-subbed/';
try {
  const r = await gotScraping({
    url, http2: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, Referer: 'https://gogoanime.by/' },
    throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: false,
  });
  const body = String(r.body || '');
  console.log('status:', r.statusCode, 'len:', body.length, 'playerRows:', (body.match(/player-type-link/g) || []).length);
  console.log('location:', r.headers.location || '-');
} catch (e) { console.log('ERR', e.code || e.message); }
