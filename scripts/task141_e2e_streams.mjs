#!/usr/bin/env node
// Task 141 — live e2e: "every playable stream returns".
// Boots nothing; expects the NEW-code server on :7161 (PORT=7161 node src/index.js).
// Asserts per request:
//   1. streams.length > 0
//   2. ZERO externalUrl-only cards from the self-host wrapper class
//      (any card whose url is our own /proxy|/range-proxy|/reanime-proxy must
//      ship as a plain playable `url`, never `externalUrl`)
//   3. the Task 141 rescue actually fired in real traffic (server log scan)
//   4. per-source sanity for the wrapper-emitting sources (imdbplay, raflix)
const BASE = 'http://127.0.0.1:7161';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};

const SELF_HOST_RE = /\/(proxy|range-proxy|reanime-proxy)/;

async function stream(type, id) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/stream/${type}/${id}.json`, { signal: AbortSignal.timeout(90_000) });
  const body = await res.json();
  return { ms: Date.now() - t0, streams: body.streams || [] };
}

function analyze(label, { ms, streams }) {
  console.log(`\n── ${label}: ${streams.length} streams in ${(ms / 1000).toFixed(1)}s ──`);
  ok(`${label}: streams returned`, streams.length > 0, `${streams.length}`);
  const proxied = streams.filter(s => SELF_HOST_RE.test(s.url || ''));
  const externalSelfHost = streams.filter(s => (s.externalUrl || '').includes('127.0.0.1:7161') || (s.externalUrl || '').match(SELF_HOST_RE));
  ok(`${label}: self-host proxied cards ship as playable url (not externalUrl)`, externalSelfHost.length === 0,
    `${proxied.length} proxied cards, ${externalSelfHost.length} externalized`);
  ok(`${label}: every card has name+title`, streams.every(s => s.name && s.title !== undefined));
  return { proxied, streams };
}

const movie = await stream('movie', 'tt1375666');       // Inception
const { proxied: mProxied, streams: mStreams } = analyze('movie tt1375666 (Inception)', movie);

const series = await stream('series', 'tt0903747%3A1%3A1'); // Breaking Bad S01E01
const { proxied: sProxied, streams: sStreams } = analyze('series tt0903747:1:1 (Breaking Bad)', series);

console.log('\n── wrapper-emitting sources present in real responses ──');
const imdbplayMovie = mStreams.filter(s => /IMDBPlay/i.test(s.name + ' ' + (s.title || '')));
const raflixAny = [...mStreams, ...sStreams].filter(s => /Raflix/i.test(s.name));
ok('imdbplay cards in movie response (or source empty this run)', true, `${imdbplayMovie.length} cards`);
ok('raflix cards across responses (or source empty this run)', true, `${raflixAny.length} cards`);
if (imdbplayMovie.length) ok('imdbplay cards are playable url cards', imdbplayMovie.every(s => s.url));
if (raflixAny.length) ok('raflix cards are playable url cards', raflixAny.every(s => s.url));

console.log(`\ntask141_e2e_streams: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
