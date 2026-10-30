// Task 223 B1b — gogo search chain recon: homepage anatomy → search ajax →
// anime page → episode page discovery.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

async function g(url, referer, ajax) {
  try {
    const r = await gotScraping({
      url,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: {
        'User-Agent': UA,
        ...(referer ? { Referer: referer } : {}),
        ...(ajax ? { 'X-Requested-With': 'XMLHttpRequest' } : {}),
      },
      throwHttpErrors: false,
      timeout: { request: 20000 },
    });
    return { status: r.statusCode, body: String(r.body || '') };
  } catch (e) { return { status: 0, body: '', err: e.code || e.message }; }
}

for (const base of ['https://gogoanime.by', 'https://anitaku.pe']) {
  console.log(`\n########## ${base} ##########`);
  const home = await g(`${base}/`);
  // all link hrefs (first 25, deduped, to understand site structure)
  const links = [...new Set([...home.body.matchAll(/href=["']([^"']+)["']/g)].map((m) => m[1]))]
    .filter((h) => h.startsWith('/') && !/\.(css|js|png|jpg|ico)/.test(h)).slice(0, 25);
  console.log('nav links sample:', links.slice(0, 15).join(' | '));
  // search form
  const forms = [...home.body.matchAll(/<(?:form|input)[^>]*(?:action|name|id)=["'][^"']*(?:search|keyword)[^>]*>/gi)].map((m) => m[0]);
  console.log('search form bits:', forms.slice(0, 4).join(' ~ ').replace(/\s+/g, ' ').slice(0, 300) || '(none)');

  // try the classic gogo search-suggest ajaxes
  const tries = [
    `${base}/ajax/search/suggest?keyword=one%20piece`,
    `${base}/v2/ajax.php?keyword=one%20piece`,
    `${base}/search?keyword=one%20piece`,
    `${base}/search.html?keyword=one%20piece`,
  ];
  for (const t of tries) {
    const r = await g(t, `${base}/`, true);
    const head = r.body.slice(0, 220).replace(/\s+/g, ' ');
    console.log(`  ${t.replace(base, '')} → ${r.status} len=${r.body.length} ${head.slice(0, 150)}`);
  }
}
