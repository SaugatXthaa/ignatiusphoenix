#!/usr/bin/env node
// Task 210 — imdbplay RE: embed → CFG → player page chain with cookie jar
(async () => {
  const got = (await import('got')).got;
  const { CookieJar } = await import('tough-cookie');
  const jar = new CookieJar();
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const H = { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' };

  // step 1: vs_src
  const r1 = await got('https://proxy.garageband.rocks/vs_src.php?type=movie&id=tt1375666', { headers: { ...H, referer: 'https://proxy.garageband.rocks/' }, throwHttpErrors: false, timeout: { request: 12000 } });
  const embed = JSON.parse(String(r1.body)).src;
  console.log('embed:', embed.slice(0, 70));

  // step 2: embed page (jar catches cookies; vs= is session-bound)
  const r2 = await got(embed, { headers: { ...H, referer: 'https://proxy.garageband.rocks/' }, cookieJar: jar, throwHttpErrors: false, timeout: { request: 15000 } });
  const html = String(r2.body);
  console.log('embed:', r2.statusCode, html.length, 'B');
  const cfgM = html.match(/window\.CFG\s*=\s*(\{[\s\S]*?\});/);
  if (!cfgM) { console.log('no CFG'); return; }
  const cfg = JSON.parse(cfgM[1].replace(/\\u0026/g, '&'));
  console.log('metaApi:', cfg.metaApi);
  const playerUrl = new URL(cfg.playerUrl, embed).href;
  console.log('player:', playerUrl.slice(0, 90));

  // step 3: player page with the SAME session
  const r3 = await got(playerUrl, { headers: { ...H, referer: embed, accept: 'text/html,application/xhtml+xml,*/*' }, cookieJar: jar, throwHttpErrors: false, timeout: { request: 15000 } });
  const phtml = String(r3.body || '');
  console.log('player:', r3.statusCode, phtml.length, 'B');
  require('fs').writeFileSync('/tmp/imdbplay_player2.html', phtml);
  for (const pat of ['api.php', 'stream_urls', 'wasm_url', 'token=', 'api_token', 'file_name']) {
    const i = phtml.indexOf(pat);
    if (i >= 0) console.log(pat, '@' + i, ':', JSON.stringify(phtml.slice(Math.max(0, i - 100), i + 160)));
  }
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
