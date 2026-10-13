#!/usr/bin/env node
// Task 262 — upstream deep-probes for triaged suspects (got-scraping, Chrome).
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function get(url, referer) {
  try {
    const res = await gotScraping.get(url, {
      headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', ...(referer ? { Referer: referer } : {}) },
      timeout: { request: 20000 }, throwHttpErrors: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
      followRedirect: true,
    });
    return { status: res.statusCode, text: res.body.toString() };
  } catch (e) { return { status: -1, text: String(e.message || e).slice(0, 100) }; }
}

// 1. vegamovies.enterprises — root + the Inception post the addon matched
let r = await get('https://vegamovies.enterprises/');
console.log(`vegamovies root → ${r.status} (${r.text.length}b)`);
if (r.status === 200) {
  r = await get('https://vegamovies.enterprises/inception-2010-hindi-dubbed-full-hd/');
  console.log(`vegamovies inception post → ${r.status} (${r.text.length}b)`);
  const links = [...r.text.matchAll(/https?:\/\/[^\s"'<>]*(?:nexdrive|fastdl|driveseed|gdflix|hubcloud)[^\s"'<>]*/gi)].map(m => m[0]).slice(0, 6);
  console.log('  locker-ish links:', links.length ? links : 'NONE');
}

// 2. rogmovies.one — root marker + search for Inception
r = await get('https://rogmovies.one/');
console.log(`\nrogmovies root → ${r.status} (${r.text.length}b) marker:${/rogmovies/i.test(r.text)}`);
r = await get('https://rogmovies.one/?s=inception');
console.log(`rogmovies search?s=inception → ${r.status} (${r.text.length}b) posts:${(r.text.match(/class="post|article|entry-title/g) || []).length}`);

// 3. anisnatch.top — root + search
r = await get('https://anisnatch.top/');
console.log(`\nanisnatch root → ${r.status} (${r.text.length}b) marker:${/anisnatch/i.test(r.text)}`);

// 4. vidy.st — follow redirect
r = await get('https://vidy.st/');
console.log(`\nvidy.st → ${r.status} (${r.text.length}b) final-url marker:${r.text.slice(0, 120).replace(/\s+/g, ' ')}`);

// 5. dexter.pw — root + marker
r = await get('https://dexter.pw/');
console.log(`\ndexter.pw root → ${r.status} (${r.text.length}b)`);
