#!/usr/bin/env node
// Task 570 — upstream census of the owner-supplied new domains:
//   imdb.su (playimdb?), www.imdbplay.tech (imdbplay), anime.hideout.rip
//   (animelover), anirex.to (allwish). Fetch home + key routes, report
//   status/shape. Read-only reconnaissance — no code change yet.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TARGETS = [
  ['imdb.su', 'https://imdb.su/', null],
  ['imdb.su search-ish', 'https://imdb.su/?s=inception', null],
  ['imdbplay.tech', 'https://www.imdbplay.tech/', null],
  ['imdbplay.tech movie embed', 'https://www.imdbplay.tech/movie/tt1375666', null],
  ['anime.hideout.rip', 'https://anime.hideout.rip/home', null],
  ['anime.hideout.rip check api', 'https://anime.hideout.rip/api/stream/check/151807/1', null],
  ['anirex.to', 'https://anirex.to/home', null],
  ['anirex.to old filter', 'https://anirex.to/filter?keyword=solo+leveling', null],
];

for (const [name, url] of TARGETS) {
  const t0 = Date.now();
  try {
    const r = await gotScraping({
      url,
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*' },
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      throwHttpErrors: false,
      timeout: { request: 20000 },
      followRedirect: true,
    });
    const body = String(r.body || '');
    const title = (body.match(/<title[^>]*>([^<]{0,90})/i) || [])[1] || '(no title)';
    console.log(`${name.padEnd(28)} ${r.statusCode} ${String(r.statusCode === 200 ? body.length : 0).padStart(7)}B ${Date.now() - t0}ms  title="${title.trim().slice(0, 80)}"  final=${(r.url || '').slice(0, 80)}`);
  } catch (e) {
    console.log(`${name.padEnd(28)} ERR ${String(e.message).slice(0, 90)} ${Date.now() - t0}ms`);
  }
}
