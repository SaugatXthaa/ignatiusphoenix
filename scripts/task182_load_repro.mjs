// Task 182 — reproduce mlbd page-fetch hang under concurrent load (merged-round simulation)
import { createRequire } from 'node:module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');

const MLBD_PAGE = 'https://4njk4c.movielinkbd.pw/movie/mKs_333qd2atdh4v3rqft2bjgit5ee';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

// 40 background loads across unrelated hosts (like a merged round)
const bgHosts = [];
for (let i = 0; i < 40; i++) {
  bgHosts.push(`https://api.themoviedb.org/3/movie/27205?api_key=439c478a771f35c05022f9feabcca01c&page=${i}`);
}

const bg = (async () => {
  const gs = await import('got-scraping');
  await Promise.allSettled(bgHosts.map((u, i) =>
    gs.gotScraping.get(u, { headers: { 'User-Agent': UA }, timeout: { request: 20000 }, throwHttpErrors: false })
      .then(r => `${i}:${r.statusCode}`).catch(e => `${i}:E`)
  ));
})();

const gs = await import('got-scraping');
const t0 = Date.now();
console.log('mlbd page fetch starting under load...');
try {
  const resp = await gs.gotScraping.get(MLBD_PAGE, {
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
    timeout: { request: 12000 },
    throwHttpErrors: false,
    followRedirect: true,
  });
  const body = typeof resp.body === 'string' ? resp.body : String(resp.body);
  console.log(`mlbd page: status=${resp.statusCode} bytes=${body.length} in ${Date.now() - t0}ms`);
} catch (e) {
  console.log(`mlbd page: ERROR after ${Date.now() - t0}ms: ${String(e?.message || e).slice(0, 140)}`);
}
await bg;
console.log('done');
process.exit(0);
