#!/usr/bin/env node
// Task 648 — transport-ladder measurement for the two new sites (rules §7).
// Ladder: plain fetch (done: CF challenge) → got-scraping → fetchWithCurl(curl TLS) → SHORT_UA.
import { fetchWithCurl } from '../src/utils/cf-fetch.cjs';

async function tryGot(url, headers) {
  try {
    const { gotScraping } = await import('got-scraping');
    const res = await gotScraping({ url, headers, timeout: { request: 25000 }, responseType: 'text' });
    return { status: res.statusCode, text: String(res.body || ''), via: 'got-scraping' };
  } catch (e) { return { status: 0, text: '', via: 'got-scraping', err: String(e?.message || e).slice(0, 100) }; }
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TARGETS = [
  ['bingebang-search', 'https://bingebang.sx/api/search/multi?query=Inception', { 'User-Agent': UA, Accept: 'application/json', Referer: 'https://bingebang.sx/' }],
  ['fli-sources', 'https://fli.cx/api/sources/tt1375666', { 'User-Agent': UA, Origin: 'https://fli.cx', Referer: 'https://fli.cx/' }],
];

for (const [name, url, headers] of TARGETS) {
  console.log(`\n== ${name} ==`);
  const g = await tryGot(url, headers);
  const cf = g.status === 403 || g.status === 0 ? (/Just a moment|challenge|cf-/i.test(g.text) ? 'challenge-page' : (g.err || '')) : '';
  console.log('got-scraping:', g.status, `${g.text.length}b`, cf ? `(CF:${cf.slice(0, 40)})` : (g.err || ''));
  if (g.status !== 200) {
    const c = await fetchWithCurl(url, { headers, maxTimeSec: 30 });
    const ct = c ? String(c).slice(0, 120) : 'null';
    console.log('fetchWithCurl:', c ? `${String(c).length}b` : 'null', '| head:', ct.replace(/\n/g, ' ').slice(0, 100));
  }
}
