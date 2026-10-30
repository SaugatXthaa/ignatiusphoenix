#!/usr/bin/env node
// Task 220 — deep RE: SPA bundles + API discovery for animelover & cinelite,
// WordPress structure for toonworld4all.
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

// ── animelover ──
{
  const r = await g('https://animelover.site/home');
  const b = r.body;
  const scripts = [...b.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
  console.log('animelover scripts:', scripts);
  for (const s of scripts) {
    const u = s.startsWith('http') ? s : 'https://animelover.site' + s;
    const j = await g(u);
    const js = j.body;
    console.log(`  ${s} → ${j.status} ${js.length}B`);
    // hunt API endpoints + player hints
    const apis = [...new Set([...js.matchAll(/["'`](\/api\/[a-zA-Z0-9/_?=&.-]{2,60}|https?:\/\/[a-zA-Z0-9.-]+\.[a-z]{2,10}[^"'`\s]{0,50})["'`]/g)].map(m => m[1]))];
    console.log('    apis:', apis.slice(0, 14));
    for (const kw of ['tmdb', 'gogo', 'm3u8', 'embed', 'player', 'vidsrc', 'consumet', 'anify', 'aniwatch']) {
      const n = [...js.matchAll(new RegExp(kw, 'gi'))].length;
      if (n) console.log(`    ${kw}: ${n}`);
    }
  }
}

// ── cinelite ──
{
  const r = await g('https://cinelite.xyz/');
  const b = r.body;
  const scripts = [...b.matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)].map(m => m[1]);
  console.log('\ncinelite scripts:', scripts);
  // inline module hints
  const inl = [...b.matchAll(/<script[^>]*>([\s\S]{20,}?)<\/script>/g)].map(m => m[1]);
  for (const s of inl) console.log('  inline:', s.slice(0, 200).replace(/\n/g, ' '));
  for (const s of scripts) {
    const u = s.startsWith('http') ? s : 'https://cinelite.xyz' + s;
    const j = await g(u);
    const js = j.body;
    console.log(`  ${s} → ${j.status} ${js.length}B`);
    const apis = [...new Set([...js.matchAll(/["'`](\/api\/[a-zA-Z0-9/_?=&.-]{2,60}|https?:\/\/[a-zA-Z0-9.-]+\.[a-z]{2,10}[^"'`\s]{0,50})["'`]/g)].map(m => m[1]))];
    console.log('    apis:', apis.slice(0, 14));
    for (const kw of ['tmdb', 'm3u8', 'embed', 'player', 'vidsrc', 'server']) {
      const n = [...js.matchAll(new RegExp(kw, 'gi'))].length;
      if (n) console.log(`    ${kw}: ${n}`);
    }
  }
}

// ── toonworld4all: wp-json + one post page ──
{
  const j = await g('https://toonworld4all.me/wp-json/wp/v2/posts?per_page=3&_fields=id,title,link,date,categories');
  console.log('\ntoonworld wp-json posts:', j.status, j.body.slice(0, 300));
  // fetch the all-movies list page to see post markup
  const m = await g('https://toonworld4all.me/all-movies-list_25/');
  console.log('movies list page:', m.status, 'size:', m.body.length);
  const posts = [...new Set([...m.body.matchAll(/href="(https:\/\/toonworld4all\.me\/[a-z0-9-]{6,90}\/)"/g)].map(x => x[1]))].slice(0, 6);
  console.log('post links:', posts);
  if (posts[0]) {
    const p = await g(posts[0]);
    console.log('post page:', p.status, 'size:', p.body.length);
    // link hosting hints
    for (const kw of ['drive.google', 'hubcloud', 'gdflix', 'rkey', 'download', 'hubdrive', 'filepress', 'telegram', 'gofile', 'krakenfiles', 'pixeldrain']) {
      const n = [...p.body.matchAll(new RegExp(kw, 'gi'))].length;
      if (n) console.log(`  ${kw}: ${n}`);
    }
    const dl = [...new Set([...p.body.matchAll(/href="(https?:\/\/[^"]*(?:drive\.google|hubcloud|gdflix|hubdrive|filepress|gofile|pixeldrain)[^"]*)"/gi)].map(x => x[1]))].slice(0, 8);
    console.log('host links:', dl);
  }
}
