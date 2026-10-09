// Diagnostic: got-scraping h2 vs h1 against gogoanime.by
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const { gotScraping } = await import('got-scraping');

async function tryFetch(label, opts) {
  const t0 = Date.now();
  try {
    const r = await gotScraping({
      url: 'https://gogoanime.by/series/one-piece-online/',
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA, Referer: 'https://gogoanime.by/' },
      throwHttpErrors: false,
      timeout: { request: 15000 },
      followRedirect: false,
      ...opts,
    });
    console.log(`${label}: ${r.statusCode} in ${Date.now() - t0}ms, body ${(r.body || '').length}B, loc=${r.headers.location || '-'}`);
    return r;
  } catch (e) {
    console.log(`${label}: ERR ${e?.code || e?.message} in ${Date.now() - t0}ms`);
    return null;
  }
}

await tryFetch('default (h2 auto)', {});
await tryFetch('http2:false', { http2: false });
const r2 = await tryFetch('target /series/one-piece-1/', { http2: false, url: 'https://gogoanime.by/series/one-piece-1/' });
const r3 = await tryFetch('target h2', { url: 'https://gogoanime.by/series/one-piece-1/' });
