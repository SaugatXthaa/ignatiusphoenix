#!/usr/bin/env node
// Task 570 — imdbplay.tech 12-server embed roster census (movie + tv shapes).
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TMDB = 27205; // Inception
const SERVERS = [
  ['vidbolt', `https://vidbolt.xyz/embed/movie/${TMDB}`, `https://vidbolt.xyz/embed/tv/1399/1/1`],
  ['cinezo', `https://player.cinezo.live/embed/movie/${TMDB}`, `https://player.cinezo.live/embed/tv/1399/1/1`],
  ['vidlink', `https://vidlink.pro/movie/${TMDB}?primaryColor=F5C518&autoplay=true`, `https://vidlink.pro/tv/1399/1/1?primaryColor=F5C518&autoplay=true`],
  ['vidstuck', `https://vidstuck.xyz/embed/movie/${TMDB}`, `https://vidstuck.xyz/embed/tv/1399/1/1`],
  ['vaplayer', `https://vaplayer.ru/embed/movie/${TMDB}`, `https://vaplayer.ru/embed/tv/1399/1/1`],
  ['videasy', `https://player.videasy.ws/embed/movie/${TMDB}?color=F5C518&overlay=true`, `https://player.videasy.ws/embed/tv/1399/1/1?color=F5C518&overlay=true`],
  ['vidzee', `https://player.vidzee.wtf/embed/movie/${TMDB}`, `https://player.vidzee.wtf/embed/tv/1399/1/1`],
  ['vidking', `https://player.vidking.ws/embed/movie/${TMDB}?color=F5C518&autoPlay=true`, `https://player.vidking.ws/embed/tv/1399/1/1?color=F5C518&autoPlay=true`],
  ['vidsrc.wiki', `https://vidsrc.wiki/embed/movie/${TMDB}`, `https://vidsrc.wiki/embed/tv/1399/1/1`],
  ['vidfast', `https://vidfast.vc/movie/${TMDB}?autoPlay=true&theme=F5C518`, `https://vidfast.vc/tv/1399/1/1?autoPlay=true&theme=F5C518`],
  ['anyembed', `https://anyembed.xyz/embed/tmdb-movie-${TMDB}`, `https://anyembed.xyz/embed/tmdb-tv-1399/1/1`],
  ['vidsrc2', `https://vidsrc2.ru/embed/movie?tmdb=${TMDB}`, `https://vidsrc2.ru/embed/tv?tmdb=1399&season=1&episode=1`],
];

for (const [name, movie, tv] of SERVERS) {
  for (const [lbl, url] of [['mv', movie], ['tv', tv]]) {
    try {
      const r = await gotScraping({
        url, headers: { 'User-Agent': UA, Accept: 'text/html' },
        headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
        throwHttpErrors: false, timeout: { request: 15000 }, followRedirect: true,
      });
      const b = String(r.body || '');
      const hasPlayer = /jwplayer|player|video|hls|m3u8|<iframe/i.test(b);
      const cfBlocked = /Just a moment|challenge-platform|cf-chl/i.test(b);
      console.log(`${name.padEnd(12)} ${lbl} ${r.statusCode} ${b.length}B player=${hasPlayer ? 'Y' : 'n'} cf=${cfBlocked ? 'Y' : 'n'} ${(r.redirectUrls || []).length}r final=${String(r.url || '').slice(0, 60)}`);
    } catch (e) {
      console.log(`${name.padEnd(12)} ${lbl} ERR ${String(e.message).slice(0, 70)}`);
    }
  }
}
