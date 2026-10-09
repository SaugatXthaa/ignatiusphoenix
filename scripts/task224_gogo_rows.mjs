// Task 224 — measure gogo Streamwish/Doodstream row → player → iframe → extractor viability.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const BASE = 'https://gogoanime.by';
const EP = process.argv[2] || `${BASE}/one-piece-episode-1-english-subbed/`;

const decode = (s) => String(s || '').replace(/&amp;/g, '&');
async function fetchText(url, headers = {}) {
  const { gotScraping } = await import('got-scraping');
  try {
    const r = await gotScraping({ url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA, ...headers }, throwHttpErrors: false, timeout: { request: 20000 } });
    console.log(`  [fetch ${r.statusCode}] ${url.slice(0, 100)}`);
    return r.statusCode === 200 ? String(r.body || '') : null;
  } catch (e) { console.log(`  [ERR ${e?.code || e?.message}] ${url.slice(0, 100)}`); return null; }
}

const epHtml = await fetchText(EP, { Referer: `${BASE}/` });
if (!epHtml) process.exit(1);
const rows = [...epHtml.matchAll(/<li[^>]*player-type-link[^>]*data-src="([^"]+)"[^>]*>\s*([^<]+?)\s*</g)]
  .map((m) => [m[2].trim(), decode(m[1])]);
console.log('rows:', rows.map(([l]) => l).join(','));

for (const [label, playerUrl] of rows) {
  console.log(`\n== row "${label}" → ${playerUrl.slice(0, 110)}`);
  const playerHtml = await fetchText(playerUrl, { Referer: EP });
  if (!playerHtml) continue;
  const iframe = playerHtml.match(/<iframe[^>]+src="([^"]+)"/)?.[1];
  console.log('   iframe:', iframe || '(none)');
  if (!iframe) continue;
  let u; try { u = new URL(iframe); } catch { console.log('   iframe unparseable'); continue; }
  console.log('   host:', u.host, '| path:', u.pathname.slice(0, 60));
  const wishRe = /wish|filelions|likewise|streamhg|lecteurvideo|dashad|awish| wishes/i;
  const doodRe = /dood|do[0-9]go|doood|dooood|ds2play|ds2video|dsvplay|d0o0d|do0od|d0000d|d000d|myvidplay|vidply|all3do|doply|vide0|vvide0|d-s|playmogo/i;
  console.log('   wish-match:', wishRe.test(u.host) ? 'YES' : 'no', '| dood-match:', doodRe.test(u.host) ? 'YES' : 'no');
}
