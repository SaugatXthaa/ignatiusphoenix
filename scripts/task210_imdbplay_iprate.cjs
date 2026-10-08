#!/usr/bin/env node
// Task 210 — measure imdbplay api_token acceptance vs IP match across attempts
(async () => {
  const { gotScraping } = await import('got-scraping');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const H = { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' };
  const ip = async () => (await gotScraping('https://api.ipify.org', { throwHttpErrors: false, timeout: { request: 6000 } })).body.trim();

  for (let round = 1; round <= 5; round++) {
    const r1 = await gotScraping('https://proxy.garageband.rocks/vs_src.php?type=movie&id=tt1375666', { headers: { ...H, referer: 'https://proxy.garageband.rocks/' }, throwHttpErrors: false, http2: true, timeout: { request: 12000 } });
    const embed = JSON.parse(String(r1.body)).src;
    const r2 = await gotScraping(embed, { headers: { ...H, referer: 'https://proxy.garageband.rocks/' }, throwHttpErrors: false, http2: true, timeout: { request: 15000 } });
    const html = String(r2.body || '');
    const cfgM = html.match(/window\.CFG\s*=\s*(\{[\s\S]*?\});/);
    if (!cfgM) { console.log(round, 'embed gated'); continue; }
    const cfg = JSON.parse(cfgM[1].replace(/\\u0026/g, '&'));
    const playerUrl = new URL(cfg.playerUrl, embed).href;
    const r3 = await gotScraping(playerUrl, { headers: { ...H, referer: embed, accept: 'text/html' }, throwHttpErrors: false, http2: true, timeout: { request: 15000 } });
    const phtml = String(r3.body || '');
    const tokM = phtml.match(/"apiToken":"([^"]+)"/);
    const apiM = phtml.match(/"api":"([^"]+)"/);
    if (!tokM || !apiM) { console.log(round, 'no token/api'); continue; }
    const tok = tokM[1];
    const api = apiM[1].replace(/\\u0026/g, '&');
    const jwt = JSON.parse(Buffer.from(tok.split('.')[0], 'base64url').toString('utf8'));
    const before = await ip();
    const r4 = await gotScraping(api + '&api_token=' + encodeURIComponent(tok), { headers: { 'user-agent': UA, 'Accept': 'application/json', 'Referer': playerUrl }, throwHttpErrors: false, http2: true, timeout: { request: 15000 } });
    const body = String(r4.body || '');
    const after = await ip();
    console.log(round, 'jwt.ip=' + jwt.ip, 'before=' + before, 'after=' + after, 'API=' + r4.statusCode, body.slice(0, 60));
  }
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
