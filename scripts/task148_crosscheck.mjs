#!/usr/bin/env node
// Task 148 — second-method cross-check (got-scraping) of mirror ladders for
// the sources whose wrapper baseUrl is dead, + vidking deep-dive (HTTP/1.1,
// port 80, subdomains) + animezey worker.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TARGETS = [
  // mirror ladders (wrapper baseUrl dead — these are what the scrapers hit)
  'https://uhdmovies.my',
  'https://uhdmovies.autos',
  'https://driveseed.org',
  'https://en.thenaukriadda.in',
  'https://hshare.lol',
  'https://mvlink.blog',
  'https://hshare.ink',
  'https://nextgencloudfabric.com',
  'https://streamdata.vaplayer.ru',
  'https://movielinkbd.pw',
  'https://cdn.dramalinkbd.tv',
  // vidking family deep-dive
  'https://www.vidking.net',
  'http://www.vidking.net',
  'http://vidking.net',
  // animezey worker (host from Task 62 note)
  'https://animezey16082023.workers.dev',
];

async function probe(url) {
  const t0 = Date.now();
  try {
    const r = await gotScraping({
      url, method: 'GET', headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8' },
      http2: true, timeout: { request: 20000 }, retry: { limit: 0 },
      throwHttpErrors: false, maxRedirects: 4, responseType: 'text',
    });
    const body = String(r.body || '').slice(0, 400).toLowerCase();
    const parked = /domain is for sale|buy this domain|sedoparking|afternic/.test(body);
    return `${r.statusCode}${parked ? ' PARKED' : ''} ${Date.now() - t0}ms len=${(r.body || '').length} server=${r.headers['server'] || '-'}`;
  } catch (e) {
    return `ERR ${String(e?.code || e?.message || e).slice(0, 60)} ${Date.now() - t0}ms`;
  }
}

for (const t of TARGETS) {
  const res = await probe(t);
  console.log(t.padEnd(46), '→', res);
}
