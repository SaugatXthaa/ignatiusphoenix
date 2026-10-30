// Task 221: verify toonworld movie-link page → redirect → landing end-to-end
(async () => {
  const { gotScraping } = await import('got-scraping');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const g = async (url) => {
    const r = await gotScraping({ url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: { 'User-Agent': UA, Referer: 'https://toonworld4all.me/' }, throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true });
    return { status: r.statusCode, body: String(r.body || ''), finalUrl: r.url };
  };

  // 1) movie-link page
  const ml = await g('https://archive.toonworld4all.me/movie/movie-link-00070');
  console.log('movie-link page:', ml.status, ml.body.length, '| final:', ml.finalUrl);
  const labelled = [...ml.body.matchAll(/<h4[^>]*>([^<]+)<\/h4>[\s\S]{0,200}?href="(\/redirect\/[a-f0-9]{20,})"/g)];
  labelled.slice(0, 10).forEach(m => console.log('  ', m[1].trim(), '→', m[2].slice(0, 50)));
  // quality info near labels?
  const qctx = [...ml.body.matchAll(/(\d{3,4}p|4K)[\s\S]{0,160}?\/redirect\//gi)].length;
  console.log('quality markers:', qctx);

  // 2) resolve first hubcloud redirect → landing
  const hub = labelled.find(m => /hubcloud/i.test(m[1]));
  if (hub) {
    const landing = await g('https://archive.toonworld4all.me' + hub[2]);
    console.log('\nhubcloud landing:', landing.status, '| final URL:', landing.finalUrl);
    console.log('  body size:', landing.body.length);
  }
  // 3) gdflix
  const gd = labelled.find(m => /gdflix/i.test(m[1]));
  if (gd) {
    const landing = await g('https://archive.toonworld4all.me' + gd[2]);
    console.log('gdflix landing:', landing.status, '| final URL:', landing.finalUrl);
  }
})();
