#!/usr/bin/env node
// Task 460 debug: walk the vegamovies 2160p chain with the scraper's transport.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const fetchText = async (url, referer) => {
  const r = await gotScraping({ url, headers: { 'User-Agent': UA, Referer: referer }, timeout: { request: 15000 } });
  return r.body;
};

const post = process.argv[2] || 'https://new1.vegamovies.lease/download-moana-2026-full-movie-web-dl-480p-720p-1080p-2160p-4k/';
const t = await fetchText(post, 'https://new1.vegamovies.lease/');
console.log('post page', t.length);
const re = /<a[^>]+href="(https:\/\/nexdrive\.[a-z]+\/[A-Za-z0-9]+\/?)"[^>]*>([^<]{0,80})</gi;
let m; const seen = new Set();
const ndLinks = [];
while ((m = re.exec(t)) !== null) {
  if (!seen.has(m[1])) { seen.add(m[1]); ndLinks.push({ label: (m[2] || '').trim(), url: m[1] }); }
}
ndLinks.forEach(l => console.log('nexdrive:', l.label.slice(0, 56), '->', l.url));

// For each nexdrive link: fetch page, extract fastdl ids + vegadrive tokens, try resolveFastdl
for (const l of ndLinks) {
  const nd = await fetchText(l.url, 'https://new1.vegamovies.lease/');
  const fdl = [...nd.matchAll(/https:\/\/fastdl\.(?:beer|zip)\/embed(?:\.php)?\?download=([A-Za-z0-9]+)/g)].map(x => x[1]);
  const vdt = [...nd.matchAll(/https:\/\/(?:one\.)?vegadrive\.(?:app|me)\/s\/([A-Za-z0-9]+)/g)].map(x => x[1]);
  console.log(`\n== ${l.url}`);
  console.log('   fastdl ids:', fdl.join(',') || 'NONE', '| vegadrive tokens:', vdt.join(',') || 'NONE');
  for (const id of fdl.slice(0, 3)) {
    for (const host of ['fastdl.beer', 'fastdl.zip']) {
      for (const path of ['/embed?download=', '/embed.php?download=']) {
        try {
          const html = await fetchText('https://' + host + path + id, 'https://nexdrive.fit/');
          const dm = html.match(/https:\/\/video-downloads\.googleusercontent\.com\/[A-Za-z0-9_-]+/);
          console.log(`   fastdl ${id.slice(0, 8)} ${host}${path} -> ${html.length}B ${dm ? 'HIT ' + dm[0].slice(0, 60) : 'no-direct'}`);
        } catch (e) { console.log(`   fastdl ${id.slice(0, 8)} ${host}${path} -> ERR ${e.message.slice(0, 50)}`); }
      }
    }
  }
}
process.exit(0);
