#!/usr/bin/env node
// Task 220 — follow the chains: archive.toonworld episode pages, animelover
// watch page + APIs, cinelite api endpoints.
'use strict';
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, opts = {}) => {
  const r = await gotScraping({
    url,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, Accept: '*/*', ...(opts.referer ? { Referer: opts.referer } : {}) },
    throwHttpErrors: false,
    timeout: { request: 25000 },
    followRedirect: true,
    ...opts,
  });
  return { status: r.statusCode, headers: r.headers, body: String(r.body || '') };
};

// ── toonworld archive episode page ──
{
  const r = await g('https://archive.toonworld4all.me/episode/chainsmoker-cat-1x1');
  const b = r.body;
  console.log('archive episode page:', r.status, 'size:', b.length);
  const hrefs = [...new Set([...b.matchAll(/href="(https?:\/\/[^"]+)"/g)].map(m => m[1]))]
    .filter(u => !/archive\.toonworld4all|imgur|iili|telegram|t\.me|youtube|google-analytics|gstatic|wp-content|wp-json|fonts/.test(u));
  console.log('links:', hrefs.slice(0, 14));
  for (const kw of ['drive.google', 'hubcloud', 'gdflix', 'gofile', 'filepress', 'pixeldrain', 'streamwish', 'dood', 'filemoon', 'mega.nz', 'terabox', '1fichier', 'krakenfiles']) {
    const n = [...b.matchAll(new RegExp(kw, 'gi'))].length;
    if (n) console.log(`  ${kw}: ${n}`);
  }
}

// ── animelover: fetch search.js + find watch flow ──
{
  const s = await g('https://animelover.site/js/pages/search.js?v=5a89e46476');
  console.log('\nanimelover search.js:', s.status, s.body.length + 'B');
  const apis = [...new Set([...s.body.matchAll(/["'`](\/api\/[a-zA-Z0-9/_?=&.-]{2,70})["'`]/g)].map(m => m[1]))];
  console.log('apis:', apis);
  console.log('sample:', s.body.slice(0, 300));
  // find a page that plays: look for /js/pages/ list in the app JS
  const al = await g('https://animelover.site/js/al.js?v=fc59a9e615');
  const pages = [...new Set([...al.body.matchAll(/pages\/([a-z0-9_-]+)\.js/g)].map(m => m[1]))];
  console.log('pages referenced in al.js:', pages);
}

// ── cinelite api discovery ──
{
  const j = await g('https://api.cinelite.xyz/');
  console.log('\napi.cinelite.xyz root:', j.status, j.body.slice(0, 200));
  for (const ep of ['/search?q=inception', '/movie/27205', '/health', '/docs', '/api/search?q=inception', '/v1/search?q=inception']) {
    try {
      const r = await g('https://api.cinelite.xyz' + ep);
      console.log(`  ${ep} → ${r.status} ${r.body.slice(0, 120).replace(/\n/g, ' ')}`);
    } catch (e) { console.log(`  ${ep} ERR ${String(e.message).slice(0, 40)}`); }
  }
}
