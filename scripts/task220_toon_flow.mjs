#!/usr/bin/env node
// Task 220 — toonworld4all flow verification: wp-json search → post → episodes
// → redirect landing pages (hubcloud/gdflix codes).
'use strict';
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url) => {
  const r = await gotScraping({
    url,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA },
    throwHttpErrors: false,
    timeout: { request: 25000 },
    followRedirect: true,
  });
  return { status: r.statusCode, body: String(r.body || '') };
};

// 1) wp-json search
const j = await g('https://toonworld4all.me/wp-json/wp/v2/posts?search=frieren&per_page=5&_fields=id,title,link');
console.log('search frieren:', j.status);
let posts = [];
try { posts = JSON.parse(j.body); } catch { }
for (const p of posts) console.log(' -', p.title?.rendered?.slice(0, 70), '|', p.link);

// 2) series post → episode buttons
if (posts.length) {
  const post = posts.find(p => /s?eason|episodes|S0?\d/i.test(p.title?.rendered || '')) || posts[0];
  const hp = await g(post.link);
  console.log('\npost page:', hp.status, hp.body.length);
  const eps = [...new Set([...hp.body.matchAll(/href="(https:\/\/archive\.toonworld4all\.me\/episode\/[a-z0-9-]+)"/g)].map(m => m[1]))];
  console.log('episode links:', eps.length, eps.slice(0, 4));
  // 3) episode page → redirect hashes
  if (eps.length) {
    const ep1 = eps[0];
    const he = await g(ep1);
    console.log('\nepisode page:', he.status, he.body.length);
    const redirs = [...he.body.matchAll(/href="(\/redirect\/[a-f0-9]{30,})"/g)].map(m => m[1]);
    console.log('redirect links:', redirs.length);
    // pair redirect with host label
    const labelled = [...he.body.matchAll(/<h4[^>]*>([A-Za-z]+)<\/h4>[^<]*<p[^>]*>[^<]*<\/p><\/div><\/div><a href="(\/redirect\/[a-f0-9]{30,})"/g)];
    for (const [_, host, path] of labelled.slice(0, 6)) console.log('  ', host, '→', path.slice(0, 50));
    // 4) follow one redirect per host
    const seen = new Map();
    for (const [_, host, path] of labelled) {
      if (seen.has(host)) continue;
      seen.set(host, path);
      if (seen.size >= 3) break;
    }
    for (const [host, path] of seen) {
      const hr = await g('https://archive.toonworld4all.me' + path);
      const codes = [...hr.body.matchAll(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,4}\/video\/[a-z0-9]+|https?:\/\/(?:new\.)?(?:gdflix|filepress)[a-z0-9.-]*\/[a-z0-9.]+/gi)].map(m => m[0]);
      console.log(`  ${host} landing:`, hr.status, 'codes:', [...new Set(codes)].slice(0, 3));
    }
  }
}
