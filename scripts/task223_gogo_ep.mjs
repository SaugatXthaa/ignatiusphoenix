// Task 223 B1d — episode page anatomy + theme player JS.
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, referer) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return { status: r.statusCode, body: String(r.body || '') };
};

// 1. category page → episode list links
const cat = await g('https://gogoanime.by/category/one-piece-1/');
fs.writeFileSync('/tmp/gogo_cat.html', cat.body);
console.log('category page:', cat.status, cat.body.length);
const epLinks = [...new Set([...cat.body.matchAll(/href=["'](https?:\/\/gogoanime\.by\/[^"']*episode-\d+[^"']*)["']/g)].map((m) => m[1]))];
console.log('episode links:', epLinks.length, 'first:', epLinks[0], 'last:', epLinks[epLinks.length - 1]);

// 2. episode page
const epUrl = epLinks.find((u) => /episode-1100[^0-9]/.test(u)) || epLinks[0];
const ep = await g(epUrl, 'https://gogoanime.by/category/one-piece-1/');
fs.writeFileSync('/tmp/gogo_ep.html', ep.body);
console.log('episode page:', epUrl, ep.status, ep.body.length);

// player region + ajax hints
const ajaxHints = [...new Set([...ep.body.matchAll(/["']([^"']*(?:admin-ajax|ajax|load-list|encrypt|embed)[^"']*)["']/gi)].map((m) => m[1]))];
console.log('ajax hints:', ajaxHints.slice(0, 12).join(' | ') || '(none)');
const ifr = [...new Set([...ep.body.matchAll(/iframe[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]))];
console.log('iframes:', ifr.slice(0, 5).join(' | ') || '(none)');
const dataAttrs = [...new Set([...ep.body.matchAll(/data-([a-z-]+)=["']([^"']{1,60})["']/gi)].map((m) => `${m[1]}=${m[2]}`))];
console.log('data attrs:', dataAttrs.slice(0, 20).join(' '));
const iframesDiv = ep.body.match(/<div[^>]*(?:player|iframe)[^>]*>[\s\S]{0,700}/i);
if (iframesDiv) console.log('player region:', iframesDiv[0].replace(/\s+/g, ' ').slice(0, 600));

// 3. theme player js
for (const js of ['https://gogoanime.by/wp-content/themes/dramastream/assets/js/tsfn.js?ver=2.2.2']) {
  const r = await g(js, epUrl);
  fs.writeFileSync('/tmp/gogo_tsfn.js', r.body);
  console.log('tsfn.js:', r.status, r.body.length);
}
