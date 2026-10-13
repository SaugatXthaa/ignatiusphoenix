// Task 263 — vegamovies2 post RE from sandbox (egress-split healed today):
// census the Inception post's download links + walk the new chain.
import { gotScraping } from 'got-scraping';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const log = (...a) => console.log(...a);

async function get(url, opts = {}) {
  try {
    const res = await gotScraping({
      url,
      headers: { 'User-Agent': UA, Accept: 'text/html,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', ...(opts.referer ? { Referer: opts.referer } : {}) },
      timeout: { request: opts.timeoutMs || 20000 },
      throwHttpErrors: false,
      followRedirect: opts.followRedirect !== false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : '', finalUrl: res.url };
  } catch (e) { return { status: 0, body: '', err: String(e?.cause?.code || e?.code || e).slice(0, 50) }; }
}

const post = await get('https://vegamovies.gallery/inception-2010-hindi-dubbed-full-hd/', { referer: 'https://vegamovies.gallery/' });
log('post status', post.status, 'len', post.body.length, 'final', (post.finalUrl || '').slice(0, 70));
const html = post.body;

// link census
const domains = {};
for (const m of html.matchAll(/https?:\/\/[a-z0-9.-]+/gi)) {
  const d = m[0].replace(/^https?:\/\//, '');
  domains[d] = (domains[d] || 0) + 1;
}
const interesting = Object.entries(domains).filter(([d]) => !/vegamovies|wp-content|wp-includes|schema\.org|google\.com\/search|gstatic|w3\.org|yoast|gravatar|jquery|cloudflare|static\.|fonts|jsdelivr|cdn\.|emoji|amp\.|www\.google/.test(d));
log('non-template domains:', JSON.stringify(interesting));

// every anchor href (dedup by prefix)
const hrefs = [...html.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"/gi)].map((m) => m[1]);
const seen = new Set();
const uniq = hrefs.filter((h) => { const k = h.split('?')[0]; if (seen.has(k)) return false; seen.add(k); return true; });
log('unique hrefs:', uniq.length);
uniq.filter((h) => !/vegamovies\.g|imdb|t\.me|telegram|facebook|twitter|x\.com|instagram|whatsapp|wp-content|category|tag|page|#/.test(h)).slice(0, 25).forEach((h) => log('  ·', h.slice(0, 110)));

// quality headers near links
const nex = html.match(/nexdrive/g);
log('nexdrive mentions:', nex ? nex.length : 0);
// look for download-page patterns (the 2026 locker family)
for (const pat of ['hubcloud', 'gdflix', 'vegadrive', 'vcloud', 'fastdl', 'filebee', 'droplink', 'linksly', 'olamovies', 'moviesdrive', 'nexdrive', 'drive-', 'hubdrive', '1fichier', 'pixeldrain', 'gofile']) {
  const n = (html.match(new RegExp(pat, 'gi')) || []).length;
  if (n) log(`  pattern ${pat}: ${n}`);
}
