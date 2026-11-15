#!/usr/bin/env node
// Follow the real redirect chains with browser headers and report final
// landing status + content shape for each down-source entry URL.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TESTS = [
  ['anisnatch', 'https://anisnatch.top/', 'home page'],
  ['anisnatch', 'https://anisnatch.cz/', 'NEW domain home'],
  ['allwish',   'https://all-wish.me/filter?keyword=frieren', 'search flow'],
  ['allwish',   'https://anirex.to/filter?keyword=frieren', 'NEW domain search'],
  ['kinoger',   'https://kinoger.beer/', 'home page'],
  ['kinoger',   'https://kinoger.uno/', 'NEW domain home'],
  ['hdfilme',   'https://hd-filme.lat/', 'home page'],
  ['hdfilme',   'https://hd-filme.skin/', 'NEW domain home'],
  ['rogmovies', 'https://rogmovies.im/', 'home page'],
  ['rogmovies', 'https://rogmovies.asia/', 'NEW domain home'],
];

for (const [id, url, note] of TESTS) {
  try {
    const r = await gotScraping({
      url, headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
      timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
      maxRedirects: 5,
    });
    const body = String(r.body || '');
    const isChallenge = /just a moment|challenge-platform|cf-challenge|attention required/i.test(body.slice(0, 4000));
    console.log(
      id.padEnd(10), note.padEnd(20),
      'final=' + (r.url || '').replace(/^https?:\/\//, '').slice(0, 40),
      'status=' + r.statusCode,
      'bytes=' + body.length,
      isChallenge ? 'CF_CHALLENGE' : (body.length > 500 ? 'real-content' : 'thin'),
    );
  } catch (e) {
    console.log(id.padEnd(10), note.padEnd(20), 'ERROR', (e.message || '').slice(0, 80));
  }
}
