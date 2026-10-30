#!/usr/bin/env node
// Task 220 — recon the 3 new sites: structure, search, player patterns.
'use strict';
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, opts = {}) => {
  const r = await gotScraping({
    url,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*' },
    throwHttpErrors: false,
    timeout: { request: 25000 },
    followRedirect: true,
    ...opts,
  });
  return { status: r.statusCode, headers: r.headers, body: String(r.body || '') };
};

const SITES = [
  ['animelover', 'https://animelover.site/home'],
  ['cinelite', 'https://cinelite.xyz/'],
  ['toonworld4all', 'https://toonworld4all.me/'],
];

for (const [name, url] of SITES) {
  try {
    const r = await g(url);
    const b = r.body;
    console.log(`\n===== ${name} ${url} → ${r.status} size=${b.length} =====`);
    console.log('challenge:', b.includes('Just a moment') ? 'CF' : (b.includes('One moment') ? 'wsidchk' : 'none'));
    const title = (b.match(/<title>([^<]*)<\/title>/) || [])[1];
    console.log('title:', (title || '').trim().slice(0, 80));
    // framework hints
    for (const kw of ['wp-content', 'wordpress', 'livewire', 'next', 'nuxt', 'react', 'vue', 'laravel', 'tmdb', 'gogo', 'player', 'jwplayer', 'artplayer', 'vidsrc']) {
      const n = [...b.matchAll(new RegExp(kw, 'gi'))].length;
      if (n) console.log(`  ${kw}: ${n}`);
    }
    // nav links
    const links = [...new Set([...b.matchAll(/href="([^"]{2,70})"/g)].map(m => m[1]))]
      .filter(h => !/\.(css|js|png|jpg|ico|svg|woff)/.test(h) && !h.includes('javascript:'))
      .slice(0, 18);
    console.log('links:', links);
  } catch (e) {
    console.log(`\n===== ${name} ERR: ${String(e?.cause?.code || e?.message).slice(0, 80)} =====`);
  }
}
