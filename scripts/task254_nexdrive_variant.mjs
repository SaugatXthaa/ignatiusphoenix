#!/usr/bin/env node
// Task 254 — replicate rogmovies module fetchText exactly to find the variant trigger
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const URL_ = 'https://nexdrive.fit/genxfm784776495505/';

const VARIANTS = [
  ['module-exact', {
    headers: {
      'user-agent': UA,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
      referer: 'https://rogmovies.one/',
    },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  }],
  ['probe-exact', {
    headers: { 'user-agent': UA, referer: 'https://rogmovies.one/' },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  }],
  ['no-hgen', {
    headers: { 'user-agent': UA, referer: 'https://rogmovies.one/' },
  }],
];

for (const [tag, opts] of VARIANTS) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = await gotScraping({ url: URL_, followRedirect: true, timeout: { request: 20000 }, throwHttpErrors: false, ...opts }).catch(e => ({ err: e.message }));
    if (r.err) { console.log(`${tag} #${attempt}: ERR ${r.err}`); continue; }
    const b = String(r.body || '');
    const megaup = (b.match(/megaup\.net/gi) || []).length;
    const gofile = (b.match(/gofile\.io/gi) || []).length;
    console.log(`${tag} #${attempt}: ${r.statusCode} len=${b.length} megaup=${megaup} gofile=${gofile}`);
  }
}
