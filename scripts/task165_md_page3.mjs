// Task 165: follow the 2160p chain manually, dumping each hop's link census
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const mod = require_('/home/z/my-project/phoenix-analysis/src/nuvio/moviesdrive_v2.cjs');
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = async (url, opts = {}) => {
  const r = await gotScraping.get(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,*/*', Referer: opts.referer }, timeout: { request: 15000 },
    throwHttpErrors: false, followRedirect: opts.follow ?? true,
  });
  return { status: r.statusCode, body: r.body || '', url: r.url };
};
const census = (html, tag) => {
  const hrefs = [...new Set((html.match(/https?:\/\/[^"'\s<>]+/g) || []))]
    .filter(u => !/\.(css|js|png|jpg|svg|ico|woff2?)(\?|$)/i.test(u))
    .filter(u => !/cloudflare|googletagmanager|google-analytics|gstatic|jquery|bootstrap|adservice|doubleclick/i.test(u));
  console.log(`--- ${tag}: ${hrefs.length} refs`);
  hrefs.forEach(u => console.log('  ', u.slice(0, 150)));
};

const results = await mod.searchMoviesdrive('Inception', 10);
const best = results?.[0];
const links = await mod.getDownloadLinks(best.permalink, null, null);
const q4k = links.find(l => /2160|4k/i.test((l.quality || '') + (l.fileName || '')));
console.log('4K link:', q4k?.quality, q4k?.url);

// hop 1: mdrive archive page
const a = await g(q4k.url);
console.log(`\narchive page: ${a.status} len=${a.body.length}`);
census(a.body, 'archive');

// hop 2: hubcloud drive page (first drive link on archive page)
const driveUrl = (a.body.match(/https:\/\/hubcloud\.[a-z]+\/drive\/[A-Za-z0-9_]+/) || [])[0];
console.log('drive url:', driveUrl);
if (driveUrl) {
  const d = await g(driveUrl);
  console.log(`\ndrive page: ${d.status} len=${d.body.length}`);
  census(d.body, 'drive');
  const ids = [...new Set((d.body.match(/[?&]id=[A-Za-z0-9_-]{10,}|drive\.google\.com\/file\/d\/[A-Za-z0-9_-]+|uc\?export=download[^"'\s<]*|drive\.usercontent\.google\.com[^"'\s<]*/g) || []))];
  console.log('google id refs:', ids.slice(0, 8));
  // buttons
  const btns = (d.body.match(/<a[^>]*href="[^"]*"[^>]*>\s*[^<]{2,40}\s*<\/a>/gi) || []);
  btns.slice(0, 15).forEach(b => console.log('  BTN:', b.replace(/\s+/g, ' ').slice(0, 150)));
}
