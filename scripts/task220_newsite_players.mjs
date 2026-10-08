#!/usr/bin/env node
// Task 220 — find the actual player/stream APIs of animelover + cinelite,
// and the download-link structure of toonworld4all posts.
'use strict';
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, opts = {}) => {
  const r = await gotScraping({
    url,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, Accept: '*/*' },
    throwHttpErrors: false,
    timeout: { request: 25000 },
    followRedirect: true,
    ...opts,
  });
  return { status: r.statusCode, headers: r.headers, body: String(r.body || '') };
};

// ── cinelite: hunt player backend in the react bundle ──
{
  const j = await g('https://cinelite.xyz/assets/index-C5qCBwr8.js');
  const js = j.body;
  // find template-literal fetch URLs / axios bases
  const urls = [...new Set(
    [...js.matchAll(/["'`](https?:\/\/[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-z]{2,10}(?:\/[a-zA-Z0-9._?=&/-]{0,60})?)["'`]/g)]
      .map(m => m[1])
  )].filter(u => !/google|gstatic|facebook|youtube|w3\.org|reactjs|schema\.org|trakt|simkl|metahub|themoviedb|ads|doubleclick|gtm|cast|fonts/.test(u));
  console.log('cinelite candidate hosts:', [...new Set(urls)].slice(0, 25));
  // player-related snippets
  for (const kw of ['vidsrc', 'embed.su', 'autoembed', 'superembed', 'multiembed', '2embed', 'vidlink', 'videasy', 'spenjax', 'player.videasy', 'moviesapi', 'embed\.su', 'vidora', 'filemoon']) {
    const i = js.toLowerCase().indexOf(kw.toLowerCase());
    if (i >= 0) console.log(`  ${kw} @${i}:`, JSON.stringify(js.slice(Math.max(0, i - 80), i + 120)));
  }
  // find "server" list logic
  const si = js.indexOf('servers');
  if (si > 0) console.log('  servers ctx:', JSON.stringify(js.slice(si - 100, si + 200)));
}

// ── animelover: find the catalog/watch pages ──
{
  const h = await g('https://animelover.site/home');
  // find nav routes in html
  const routes = [...new Set([...h.body.matchAll(/(?:href|to)="(\/[a-z0-9/_-]{2,50})"/g)].map(m => m[1]))];
  console.log('\nanimelover routes:', routes);
  // try common SPA pages
  for (const p of ['/browse', '/search', '/anime', '/watch', '/trending']) {
    const r = await g('https://animelover.site' + p);
    if (r.status === 200 && r.body.length > 1000) {
      const s = [...r.body.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
      console.log(`  page ${p}: 200 size=${r.body.length} scripts:`, s.filter(x => x.includes('pages')));
    }
  }
}

// ── toonworld4all: post page link structure ──
{
  const j = await g('https://toonworld4all.me/wp-json/wp/v2/posts?per_page=5&_fields=id,title,link');
  const posts = JSON.parse(j.body);
  const p = await g(posts[0].link);
  const b = p.body;
  console.log('\ntoonworld post:', posts[0].title.rendered.slice(0, 70));
  console.log('size:', b.length);
  // all outbound hrefs
  const hrefs = [...new Set([...b.matchAll(/href="(https?:\/\/[^"]+)"/g)].map(m => m[1]))]
    .filter(u => !/toonworld4all|wp-json|gmpg|fonts|xmlrpc|feed|google|schema/.test(u));
  console.log('outbound hrefs:', hrefs.slice(0, 15));
  // download-button patterns
  const btns = [...b.matchAll(/<a[^>]+class="[^"]*(?:download|btn|button)[^"]*"[^>]*href="([^"]+)"/gi)].map(m => m[1]);
  console.log('button hrefs:', [...new Set(btns)].slice(0, 10));
}
