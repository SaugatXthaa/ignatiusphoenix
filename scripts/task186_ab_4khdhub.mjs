#!/usr/bin/env node
/**
 * Task 186: A/B playability comparison
 *   A = FourKHDHub  (id '4khdhub', label '4KHDHub')     — REMOVED in Task 185 (9f21ca8), temp-restored unregistered
 *   B = FourKHDHubOne (id 'fourkhdhubone', label '4KHDHub.one') — live source
 *
 * Measures, per test title:
 *   1. raw stream count + URL-set equality (both call the same shared scraper 4khdhub_one.cjs)
 *   2. resolved-card count through the ESM HubExtractor (same code production runs)
 *   3. PLAYABLE count — Range-probe of each final URL, mirroring production
 *      StreamResolver filters (pixel/gpdl.hubcloud.*, hubcloud /tg/ paths, pixeldrain negn6f)
 */
import { Fetcher } from '../src/utils/Fetcher.js';
import { FourKHDHubOne } from '../src/source/FourKHDHubOne.js';
import { FourKHDHub } from '../src/source/FourKHDHub.js';
import { HubExtractor } from '../src/extractor/HubExtractor.js';
import { HubCloud } from '../src/extractor/HubCloud.js';
import { ImdbId } from '../src/utils/index.js';

const fetcher = new Fetcher(console);
const quiet = { log: () => {}, info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
const ctx = { hostUrl: new URL('http://localhost:7000/'), id: 'task186-local', ip: '127.0.0.1', config: { multi: 'on', en: 'on' } };

const hub = new HubExtractor(fetcher, quiet, new HubCloud(fetcher, quiet));

const TESTS = [
  { name: 'Inception 2010 (movie)', type: 'movie', id: ImdbId.fromString('tt1375666') },
  { name: 'Endgame 2019 (movie)', type: 'movie', id: ImdbId.fromString('tt4154796') },
  { name: 'Frieren S1E1 (series)', type: 'series', id: ImdbId.fromString('tt22248376:1:1') },
];

// ---- production-mirroring filters (StreamResolver.js:1704-1723) ----
const isFilteredHost = (host, path) =>
  /^(pixel|gpdl|gpdl2)\.hubcloud\.(cx|ist|net)$/.test(host) ||
  (/^hubcloud\.(cx|ist|net)$/.test(host) && path.includes('/tg/')) ||
  (host.includes('pixeldrain') && path.includes('negn6f'));

const unwrapProxy = (u) => {
  try {
    const url = new URL(u);
    if (url.pathname === '/range-proxy' || url.pathname === '/proxy') return url.searchParams.get('url') || u;
  } catch { /* raw */ }
  return u;
};

async function probePlayable(urlStr) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 15000);
  try {
    const res = await fetch(urlStr, {
      headers: {
        Range: 'bytes=0-1023',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
      signal: ac.signal,
      redirect: 'follow',
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if ([401, 403, 404, 410, 500, 503].includes(res.status)) {
      try { await res.body?.cancel(); } catch { /* noop */ }
      return { ok: false, status: res.status, ct };
    }
    const reader = res.body.getReader();
    const { value } = await reader.read();
    try { await reader.cancel(); } catch { /* noop */ }
    const buf = Buffer.from(value || []);
    const ebml = buf.subarray(0, 4).toString('hex') === '1a45dfa3';
    const ftyp = buf.subarray(4, 8).toString('ascii') === 'ftyp';
    const vidCt = /video|octet|mkv|mp4|matroska/.test(ct);
    const ok = buf.length > 0 && (ebml || ftyp || vidCt || res.status === 206);
    return { ok, status: res.status, ct, magic: ebml ? 'EBML' : ftyp ? 'ftyp' : '', bytes: buf.length };
  } catch (e) {
    return { ok: false, err: e?.name === 'AbortError' ? 'timeout' : String(e?.message || e).slice(0, 60) };
  } finally {
    clearTimeout(t);
  }
}

async function resolveAndProbe(rawUrls, tag) {
  const cards = [];
  for (const raw of rawUrls) {
    let urlObj;
    try { urlObj = new URL(raw); } catch { continue; }
    if (!hub.supports(ctx, urlObj)) {
      // not a hub-family URL — probe raw directly (pixeldrain etc. ship direct)
      if (/pixeldrain|workers\.dev|r2\.dev/.test(urlObj.hostname)) {
        const r = await probePlayable(raw);
        cards.push({ raw, target: raw, ...r });
      }
      continue;
    }
    let resolved = [];
    try { resolved = await hub.extractInternal(ctx, urlObj, { sourceId: tag, sourceLabel: tag }); } catch { /* none */ }
    for (const c of resolved) {
      const href = c?.url?.href || String(c?.url || '');
      const target = unwrapProxy(href);
      let host = ''; let path = '';
      try { const u2 = new URL(target); host = u2.hostname; path = u2.pathname; } catch { /* noop */ }
      if (isFilteredHost(host, path)) continue; // production would drop pre-ship
      const r = await probePlayable(target);
      cards.push({ raw, target, host, ...r });
    }
  }
  return cards;
}

const summary = [];
for (const t of TESTS) {
  console.log(`\n=== ${t.name} [${t.id.id}] ===`);
  const srcA = new FourKHDHub(fetcher);   // removed class (label 4KHDHub)
  const srcB = new FourKHDHubOne(fetcher); // live class (label 4KHDHub.one)

  const [resA, resB] = await Promise.allSettled([
    srcA.handleInternal(ctx, t.type, t.id),
    srcB.handleInternal(ctx, t.type, t.id),
  ]);
  if (resA.status === 'rejected') console.log('A REJECTED:', String(resA.reason?.message || resA.reason).slice(0, 200));
  if (resB.status === 'rejected') console.log('B REJECTED:', String(resB.reason?.message || resB.reason).slice(0, 200));
  const listA = resA.status === 'fulfilled' ? resA.value : [];
  const listB = resB.status === 'fulfilled' ? resB.value : [];
  const urlsA = listA.map((s) => s.url.href).sort();
  const urlsB = listB.map((s) => s.url.href).sort();
  const identical = urlsA.length === urlsB.length && urlsA.every((u, i) => u === urlsB[i]);
  console.log(`A 4khdhub      raw=${urlsA.length}`);
  console.log(`B 4khdhub.one  raw=${urlsB.length}`);
  console.log(`URL sets identical: ${identical ? 'YES (15/15-style match)' : 'NO'}`);
  if (!identical) {
    const onlyA = urlsA.filter((u) => !urlsB.includes(u));
    const onlyB = urlsB.filter((u) => !urlsA.includes(u));
    console.log(`  only-in-A(${onlyA.length}):`, onlyA.slice(0, 3));
    console.log(`  only-in-B(${onlyB.length}):`, onlyB.slice(0, 3));
  }

  const cardsA = await resolveAndProbe(urlsA, 'A');
  const cardsB = await resolveAndProbe(urlsB, 'B');
  const playA = cardsA.filter((c) => c.ok).length;
  const playB = cardsB.filter((c) => c.ok).length;
  console.log(`A playable: ${playA}/${cardsA.length} resolved cards`);
  console.log(`B playable: ${playB}/${cardsB.length} resolved cards`);
  for (const c of [...cardsA, ...cardsB]) {
    console.log(`   [${c.ok ? 'PLAY' : 'DEAD'}] ${c.status || c.err || ''} ${c.magic || c.ct || ''} ${String(c.target).slice(0, 90)}`);
  }
  summary.push({ test: t.name, rawA: urlsA.length, rawB: urlsB.length, identical, playA, playB });
}

console.log('\n===== SUMMARY =====');
for (const s of summary) {
  console.log(`${s.test}: A(4khdhub) raw=${s.rawA} playable=${s.playA} | B(4khdhub.one) raw=${s.rawB} playable=${s.playB} | identical URLs: ${s.identical}`);
}
