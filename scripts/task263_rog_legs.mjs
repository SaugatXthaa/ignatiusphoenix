// Task 263 — rogmovies leg tests: which resolver step works TODAY?
//   A) megaup full URL match against the code's MEGAUP_RE + direct fetch test
//   B) fastdl embed → reurl → direct (the code's resolveFastdl pattern)
//   C) gofile page-direct code → the SHARED katdrama resolveGofile (real flow)
// Run: node scripts/task263_rog_legs.mjs
import { gotScraping } from 'got-scraping';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const cheerio = require_('cheerio');
const { resolveGofile } = require_('../src/nuvio/katdrama.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const log = (...a) => console.log(...a);

async function get(url, opts = {}) {
  try {
    const res = await gotScraping({
      url,
      headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8', referer: opts.referer || 'https://rogmovies.one/', 'accept-language': 'en-US,en;q=0.9' },
      timeout: { request: opts.timeoutMs || 20000 },
      throwHttpErrors: false,
      followRedirect: opts.followRedirect !== false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : '', finalUrl: res.url };
  } catch (e) { return { status: 0, body: '', err: String(e?.cause?.code || e?.code || e).slice(0, 40) }; }
}

const MEGAUP_RE = /https?:\/\/megaup\.net\/[^"'<>\s]+\.mkv/i;
const FASTDL_RE = /https?:\/\/(?:fastdl\.[a-z]+)\/embed\.php\?download=[A-Za-z0-9]+/i;
const GOFILE_LINK_RE = /https?:\/\/gofile\.io\/d\/([A-Za-z0-9]+)/i;

// fetch the 480p nexdrive page (the walk's URL) fresh
const nd = await get('https://nexdrive.fit/genxfm784776495505/', { referer: 'https://rogmovies.one/' });
log('nexdrive status', nd.status, 'final', (nd.finalUrl || '').slice(0, 50), 'len', nd.body.length);
const $ = cheerio.load(nd.body);
let megaup = null, fastdl = null, gofile = null;
$('a[href]').each((i, el) => {
  const h = $(el).attr('href') || '';
  if (!megaup && MEGAUP_RE.test(h)) megaup = h;
  else if (!fastdl && FASTDL_RE.test(h)) fastdl = h;
  else if (!gofile) { const m = h.match(GOFILE_LINK_RE); if (m) gofile = m[1]; }
});
log('A) megaup match:', megaup);
log('B) fastdl match:', fastdl);
log('C) gofile code:', gofile);

// also collect ALL megaup hrefs raw (maybe they don't end .mkv → RE miss)
const rawMega = [];
$('a[href*="megaup"]').each((i, el) => rawMega.push($(el).attr('href')));
log('   raw megaup hrefs:', JSON.stringify(rawMega));

if (megaup) {
  const t0 = Date.now();
  const r = await get(megaup, { referer: 'https://megaup.net/', timeoutMs: 20000, followRedirect: true });
  log('   megaup fetch:', r.status, `@${Date.now() - t0}ms`, 'ct:', String(r.headers?.['content-type'] || ''), 'final:', (r.finalUrl || '').slice(0, 80));
}

if (fastdl) {
  const e = await get(fastdl, { referer: 'https://nexdrive.beer/' });
  const reurl = e.body && e.body.match(/reurl\s*=\s*["']([^"']+)["']/i);
  log('   fastdl embed:', e.status, 'len', e.body.length, 'reurl:', reurl ? reurl[1].slice(0, 120) : 'NONE');
  if (reurl) {
    try {
      const u = new URL(reurl[1]);
      const link = u.searchParams.get('link');
      log('   fastdl link param:', link ? link.slice(0, 120) : 'none');
      if (link) {
        const t0 = Date.now();
        const r2 = await get(link, { referer: 'https://fastdl.beer/', timeoutMs: 15000 });
        log('   link fetch:', r2.status, `@${Date.now() - t0}ms`, 'ct:', String(r2.headers?.['content-type'] || ''));
      }
    } catch (err) { log('   reurl parse fail:', String(err).slice(0, 60)); }
  }
}

if (gofile) {
  const t0 = Date.now();
  try {
    const direct = await resolveGofile(gofile, '');
    log('   resolveGofile:', direct ? `OK ${String(direct).slice(0, 100)}` : 'NULL', `@${Date.now() - t0}ms`);
  } catch (e) { log('   resolveGofile threw:', String(e?.message || e).slice(0, 100)); }
}
