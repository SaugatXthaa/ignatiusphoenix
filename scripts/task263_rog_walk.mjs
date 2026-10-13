// Task 263 — rogmovies RE walk: find the rotation.
//   1. search (ts-search.php?q=Dhamaal 4) → post permalink
//   2. post page → quality headers + nexdrive links (h5/h3 shape still?)
//   3. nexdrive page → mirror buttons NOW (vegadrive TLD? megaup? fastdl? vcloud?)
//   4. vegadrive /s/ page → /d/ links → follow → final
// Run: node scripts/task263_rog_walk.mjs
import { gotScraping } from 'got-scraping';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const cheerio = require_('cheerio');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const log = (...a) => console.log(...a);

async function get(url, opts = {}) {
  try {
    const res = await gotScraping({
      url,
      headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9', ...(opts.headers || {}) },
      timeout: { request: opts.timeoutMs || 20000 },
      throwHttpErrors: false,
      followRedirect: opts.followRedirect !== false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : '', finalUrl: res.url };
  } catch (e) { return { status: 0, body: '', err: String(e?.cause?.code || e?.code || e).slice(0, 40) }; }
}

// 1. search
const s = await get('https://rogmovies.one/ts-search.php?q=' + encodeURIComponent('Dhamaal 4'));
log('1) search status', s.status, 'len', s.body.length);
let permalink = null;
try {
  const hits = JSON.parse(s.body).hits || [];
  log('   hits:', hits.length);
  for (const h of hits.slice(0, 5)) log('   ·', h.document?.post_title, '→', h.document?.permalink);
  const dh = hits.find((h) => /dhamaal\s*4/i.test(h.document?.post_title || ''));
  permalink = dh?.document?.permalink;
} catch { log('   parse fail:', s.body.slice(0, 150)); }
log('   permalink:', permalink);
if (!permalink) { log('STOP: no post'); process.exit(0); }

// 2. post page
const p = await get('https://rogmovies.one' + permalink);
log('2) post status', p.status, 'len', p.body.length);
const $ = cheerio.load(p.body);
const headers = [];
$('h5, h3').each((i, el) => {
  const text = $(el).text().trim();
  if (/480p|720p|1080p|2160p|4[kK]/i.test(text)) {
    let link = null, n = $(el).next(), hops = 0;
    while (n.length && hops < 4) {
      link = n.find('a[href*="nexdrive"]').attr('href') || (n.is('a[href*="nexdrive"]') ? n.attr('href') : null);
      if (link) break;
      // also catch ANY outbound link near the header (new locker hosts?)
      n = n.next(); hops++;
    }
    headers.push({ text: text.slice(0, 70), link });
  }
});
log('   quality headers:', headers.length);
headers.slice(0, 6).forEach((h) => log('   ·', h.text, '→', h.link));
// all outbound hrefs on the post page (domain census)
const hrefs = {};
$('a[href^="http"]').each((i, el) => {
  try { const d = new URL($(el).attr('href')).hostname; hrefs[d] = (hrefs[d] || 0) + 1; } catch {}
});
log('   post-page link domains:', JSON.stringify(hrefs));

// 3. follow the first nexdrive link
const nex = headers.find((h) => h.link)?.link;
if (nex) {
  const nd = await get(nex, { headers: { referer: 'https://rogmovies.one/' } });
  log('3) nexdrive', nex.slice(0, 60), '→ status', nd.status, 'final', (nd.finalUrl || '').slice(0, 60), 'len', nd.body.length);
  const $2 = cheerio.load(nd.body);
  const mlinks = {};
  $2('a[href^="http"]').each((i, el) => {
    const href = $2(el).attr('href') || '';
    const label = ($2(el).text() || '').trim().slice(0, 30);
    try { const d = new URL(href).hostname; if (!mlinks[d]) mlinks[d] = []; mlinks[d].push(label + ' | ' + href.slice(0, 90)); } catch {}
  });
  for (const [d, v] of Object.entries(mlinks)) { log('   domain', d + ':'); v.slice(0, 4).forEach((x) => log('     ·', x)); }
  // 4. vegadrive hop if present
  const vega = Object.entries(mlinks).find(([d]) => /vegadrive/.test(d));
  if (vega) {
    const vpage = vega[1][0].split(' | ')[1];
    const v = await get(vpage, { headers: { referer: 'https://nexdrive.beer/' } });
    log('4) vegadrive', vpage.slice(0, 60), '→ status', v.status, 'final', (v.finalUrl || '').slice(0, 60), 'len', v.body.length);
    const $3 = cheerio.load(v.body);
    const dlinks = [];
    $3('a[href]').each((i, el) => { const h = $3(el).attr('href') || ''; if (/\/d\//.test(h) && !/__vega_bridge|terms|dmca|contact/.test(h)) dlinks.push(new URL(h, v.finalUrl || vpage).href + ' [' + ($3(el).text() || '').trim().slice(0, 25) + ']'); });
    log('   /d/ links:', dlinks.length); dlinks.slice(0, 8).forEach((x) => log('   ·', x));
    for (const dl of dlinks.slice(0, 6).map((x) => x.split(' [')[0])) {
      const f = await get(dl, { headers: { referer: vpage } });
      log('   follow', dl.slice(0, 70), '→', f.status, (f.finalUrl || f.err || '').slice(0, 90));
    }
  } else log('4) NO vegadrive link on nexdrive page');
}
