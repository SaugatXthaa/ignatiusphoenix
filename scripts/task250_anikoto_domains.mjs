// Task 250 probe 4 — anikoto.cz + anikototv.com via curl AND got-scraping variants.
// User: the site plays in-browser (SUB HD-1/Vidstream-1/2/HD-2) and the proper
// anikototv browse URL is /home/. Find a working chain from our egress.
import { gotScraping } from 'got-scraping';
import { execFileSync } from 'child_process';

const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const UA_MOBILE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

const isCF = (b) => /Just a moment|challenge-platform|cf-chl|_cf_chl_opt/i.test(b || '');

function curlGet(url, referer, ua) {
  try {
    const args = [
      'curl', '-s', '-o', '-', '-w', '\n__STATUS__%{http_code}__LEN__%{size_download}',
      '--max-time', '20', '-L', '--compressed',
      '-A', ua || UA_DESKTOP,
      '-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      '-H', 'Accept-Language: en-US,en;q=0.9',
    ];
    if (referer) args.push('-H', `Referer: ${referer}`);
    args.push(url);
    const out = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024 });
    const m = out.match(/\n__STATUS__(\d+)__LEN__(\d+)$/);
    const body = out.replace(/\n__STATUS__\d+__LEN__\d+$/, '');
    return { status: m ? +m[1] : 0, body, cf: isCF(body) };
  } catch (e) { return { status: 0, body: '', error: String(e.message || e).slice(0, 120) }; }
}

async function gsGet(url, { ua, http2, referer, headerGen } = {}) {
  try {
    const res = await gotScraping.get(url, {
      headers: {
        'User-Agent': ua || UA_DESKTOP,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(referer && { Referer: referer }),
      },
      timeout: { request: 20000 }, throwHttpErrors: false,
      http2: http2 !== false,
      ...(headerGen && { headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: ['desktop'], locale: 'en-US' } }),
    });
    return { status: res.statusCode, body: String(res.body || ''), cf: isCF(String(res.body || '')) };
  } catch (e) { return { status: 0, body: '', error: String(e.message || e).slice(0, 120) }; }
}

const rows = [];
function log(tool, label, r) {
  rows.push({ tool, label, status: r.status, len: (r.body || '').length, cf: !!r.cf, err: r.error });
  console.log(`[${tool}] ${label}: HTTP ${r.status} len=${(r.body || '').length}${r.cf ? ' [CF]' : ''}${r.error ? ' ERR=' + r.error : ''}`);
}

console.log('=== A. anikoto.cz home ===');
log('curl', 'cz / desktop', curlGet('https://anikoto.cz/'));
log('curl', 'cz / mobile', curlGet('https://anikoto.cz/', null, UA_MOBILE));
log('gs', 'cz / desktop http2=on', await gsGet('https://anikoto.cz/', { headerGen: true }));
log('gs', 'cz / desktop http2=off', await gsGet('https://anikoto.cz/', { http2: false }));

console.log('\n=== B. anikoto.cz search page ===');
log('curl', 'cz /filter?keyword=jujutsu', curlGet('https://anikoto.cz/filter?keyword=jujutsu%20kaisen', 'https://anikoto.cz/'));
const czSearch = curlGet('https://anikoto.cz/filter?keyword=jujutsu%20kaisen', 'https://anikoto.cz/');
if (!czSearch.cf && czSearch.status === 200) {
  const cards = [...czSearch.body.matchAll(/href="(\/watch\/[^"]+)"/g)].slice(0, 8).map((m) => m[1]);
  console.log('  cz watch links:', JSON.stringify(cards));
}

console.log('\n=== C. anikototv.com /home/ ===');
log('curl', 'tv /home/', curlGet('https://anikototv.com/home/'));
const home = curlGet('https://anikototv.com/home/');
if (home.status === 200) {
  // find search form / api hints
  const forms = [...home.body.matchAll(/<form[^>]*>/g)].map((m) => m[0]);
  console.log('  forms:', JSON.stringify(forms.slice(0, 3)));
  const actions = [...new Set([...home.body.matchAll(/(?:action|href|src)="([^"]*(?:search|filter|ajax)[^"]*)"/gi)].map((m) => m[1]))];
  console.log('  search/filter/ajax refs:', JSON.stringify(actions.slice(0, 12)));
}

console.log('\n=== D. anikototv.com search attempts ===');
for (const u of [
  'https://anikototv.com/home/?keyword=jujutsu',
  'https://anikototv.com/search?keyword=jujutsu',
  'https://anikototv.com/filter?keyword=jujutsu',
  'https://anikototv.com/ajax/search?keyword=jujutsu',
]) {
  const r = curlGet(u, 'https://anikototv.com/home/');
  const links = [...new Set([...(r.body || '').matchAll(/href="(\/watch\/[^"]+)"/g)].map((m) => m[1]))].slice(0, 4);
  log('curl', u.replace('https://anikototv.com', ''), r);
  if (links.length) console.log('    watch links:', JSON.stringify(links));
}

console.log('\n=== E. anikotv watch page structure (first /watch link) ===');
// take a watch link from earlier home/search results
const wl = [...new Set([...(home.body || '').matchAll(/href="(\/watch\/[^"]+)"/g)].map((m) => m[1]))].slice(0, 2);
console.log('home watch links:', JSON.stringify(wl));
if (wl.length) {
  const w = curlGet(`https://anikototv.com${wl[0]}`, 'https://anikototv.com/home/');
  log('curl', `watch ${wl[0]}`, w);
  if (w.status === 200) {
    const dataId = w.body.match(/data-id="(\d+)"/);
    console.log('  data-id:', dataId ? dataId[1] : null);
    const ajaxRefs = [...new Set([...w.body.matchAll(/(\/ajax\/[a-z/-]+)/g)].map((m) => m[1]))];
    console.log('  ajax refs:', JSON.stringify(ajaxRefs.slice(0, 8)));
    const vrfRefs = [...new Set([...w.body.matchAll(/(vrf[^,;)"']{0,40})/g)].map((m) => m[1]))];
    console.log('  vrf refs:', JSON.stringify(vrfRefs.slice(0, 5)));
  }
}
console.log('\nDONE');
