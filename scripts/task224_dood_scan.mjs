const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const { gotScraping } = await import('got-scraping');
for (const ep of [1, 3, 5]) {
  const er = await gotScraping({ url: `https://gogoanime.by/one-piece-episode-${ep}-english-subbed/`, headerGeneratorOptions: { browsers: ['chrome'] }, headers: { 'User-Agent': UA, Referer: 'https://gogoanime.by/' }, throwHttpErrors: false, timeout: { request: 20000 } });
  const rows = [...String(er.body || '').matchAll(/<li[^>]*player-type-link[^>]*data-src="([^"]+)"[^>]*>\s*([^<]+?)\s*</g)].map((m) => [m[2].trim(), m[1]]);
  console.log(`\nE${ep} rows: ${rows.map(([l]) => l).join(',')}`);
  for (const [label, purl] of rows.filter(([l]) => /dood/i.test(l)).slice(0, 1)) {
    const pr = await gotScraping({ url: purl, headerGeneratorOptions: { browsers: ['chrome'] }, headers: { 'User-Agent': UA, Referer: er.url }, throwHttpErrors: false, timeout: { request: 20000 } });
    const iframe = String(pr.body || '').match(/<iframe[^>]+src="([^"]+)"/)?.[1];
    console.log(`  dood iframe: ${iframe}`);
    if (iframe) {
      const dr = await gotScraping({ url: iframe, headerGeneratorOptions: { browsers: ['chrome'] }, headers: { 'User-Agent': UA, Referer: 'https://gogoanime.by/' }, throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true });
      const body = String(dr.body || '');
      console.log(`  page ${dr.statusCode} len=${body.length} | notFound=${body.includes('Video not found') || body.includes('Not Found')} | pass_md5=${/pass_md5/.test(body)}`);
    }
  }
}
