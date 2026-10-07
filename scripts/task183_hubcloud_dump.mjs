// Task 183d: dump every link form on a live moviesdrive→hubcloud drive page.
// Hypothesis: besides the pixel.hubcloud.cx chain, the page carries a direct
// drive.usercontent.google.com/download?id=<FILE_ID> form (hubcloud standard)
// — the google host class that answers 206 + Content-Range (TRUE seek).
import { createRequire } from 'module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HUBCLOUD = 'https://hubcloud.cx';

const gotScraping = (await import('got-scraping')).gotScraping;

// 1. moviesdrive site: find Inception post → hubcloud drive links
// (reuse the site search quickly — but the site may be slow; use the
//  hubcloud search API path from the scraper: token page → api search)
async function fetchText(url, opts = {}) {
  const res = await gotScraping(url, {
    headers: { 'User-Agent': UA, Referer: opts.referer || 'https://moviesdrive.bond/' },
    timeout: { request: 12000 },
    throwHttpErrors: false,
    followRedirect: true,
    http2: true,
  });
  return { status: res.statusCode, body: res.body || '', finalUrl: res.url };
}

// Get a fresh FROM_AC_TOKEN from hubcloud page (scraper semantics: FROM_AC_TOKEN="...")
const tokenPage = await fetchText(`${HUBCLOUD}/drive/search-recover.php`);
const tokenMatch = tokenPage.body.match(/FROM_AC_TOKEN\s*=\s*"([^"]+)"/);
const token = tokenMatch ? tokenMatch[1] : null;
console.log('from_ac_token:', token ? token.slice(0, 20) + '…' : 'NOT FOUND', '| page bytes:', tokenPage.body.length);

if (token) {
  // search API for Inception 2160p (scraper semantics)
  const api = `${HUBCLOUD}/drive/search-recover.php?api=search&q=${encodeURIComponent('Inception 2160p')}&page=1&from_ac=${token}`;
  const sr = await fetchText(api, { referer: `${HUBCLOUD}/drive/search-recover.php?from_ac=${token}` });
  console.log('search status', sr.status, 'bytes', sr.body.length);
  // hits JSON: [{file_name, url}]
  let hits = [];
  try { const j = JSON.parse(sr.body); hits = j.hits || []; } catch (e) {
    console.log('search body head:', sr.body.slice(0, 200));
  }
  console.log('hits:', hits.length);
  const hit = hits.find(h => /2160|4k/i.test(h.file_name)) || hits[0];
  if (hit) {
    console.log('chosen hit:', hit.file_name, hit.url);
    // 2. fetch the hubcloud drive page and dump ALL hrefs
    const dp = await fetchText(hit.url, { referer: HUBCLOUD + '/' });
    const html = dp.body;
    console.log('drive page bytes:', html.length);
    const hrefs = [...html.matchAll(/href="([^"]+)"/gi)].map(m => m[1]);
    const interesting = hrefs.filter(h =>
      /google|drive|pixel|worker|gamerxyt|pixeldrain|dl\.php|fsldownload|gofile|hubcloud/i.test(h));
    console.log('interesting hrefs:');
    for (const h of [...new Set(interesting)]) console.log('  -', h.slice(0, 170));
    // also JS-set urls
    const jsUrls = [...html.matchAll(/(?:url|href|link)\s*[:=]\s*['"](https?:\/\/[^'"]+)['"]/gi)].map(m => m[1]);
    const jsInteresting = jsUrls.filter(h => /google|worker|gamerxyt|pixeldrain/i.test(h));
    console.log('js-embedded urls:');
    for (const h of [...new Set(jsInteresting)]) console.log('  -', h.slice(0, 170));
  }
}
