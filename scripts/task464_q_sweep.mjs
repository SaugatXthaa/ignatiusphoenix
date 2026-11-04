#!/usr/bin/env node
// Task 464 — Q-sweep step 2: live upstream probe of EVERY source (79), no
// skips. For each registry id: resolve its source file, take the top-3
// hosts by in-file frequency, GET each with a 12s cap, classify:
//   alive / cf-gated (bot wall, upstream alive) / parked / dns-dead /
//   tls-dead / timeout / http-dead (4xx-5xx non-CF).
// Emits /tmp/q_sweep_results.json for the classification step.
import { readFileSync, writeFileSync } from 'fs';

const ROOT = '/home/z/my-project/phoenix-analysis';
const reg = JSON.parse(readFileSync('/tmp/sources.json', 'utf8'));
const arr = Array.isArray(reg) ? reg : (reg.sources || reg.providers || reg.manifests);
const hostmap = JSON.parse(readFileSync('/tmp/source_hostmap.json', 'utf8'));

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
// registry id -> source-file key candidates
function fileKeysFor(id) {
  const n = norm(id);
  const hits = Object.keys(hostmap).filter((k) => norm(k) === n);
  if (hits.length) return hits;
  // known aliases (registry id vs filename)
  const alias = {
    gogoanime: 'gogo', vidy: 'vidy', atlantic: 'atlantic', anisnatch: 'anisnatch',
    devideosrc: 'devideosrc', kinoger: 'kinoger', filmpalast: 'filmpalastto',
    megakino: 'megakino', vavoovod: 'vavoovod', moflix: 'moflix', asiantv: 'asiantv',
    '2dhive': '2dhive', animotvslash: 'animotvslash', fourkhdhubone: 'fourkhdhubone',
    cinejoyaio: 'cinejoyallinone', streamxtv: 'streamxtv', watchseries: 'watchseries',
    framextv: 'framex', vegamovies2: 'vegamoviesnew', moviesdrivev2: 'moviesdrivev2',
    movieshuntv2: 'movieshuntv2', hdhub4uv2: 'hdhub4uv2', anikototv: 'anikototv',
    toonworld4all: 'toonworld4all', imdbplay: 'imdbplay', playimdb: 'playimdb',
    animegg: 'animegg', peckle: 'peckle', gotaku: 'gotaku', vidly: 'vidly',
    nekowatch: 'nekowatch', animecube: 'animecube', cinelite: 'cinelite',
    cinehdplus: 'cinehdplus', vidzee: 'vidzee', vixsrc: 'vixsrc', allwish: 'allwish',
    castle: 'castle', itachi: 'itachi', movix: 'movix', dexter: 'dexter',
    rivestream: 'rivestream', animesalt: 'animesalt', animesuge: 'animesuge',
  };
  if (alias[id] && hostmap[alias[id]]) return [alias[id]];
  return [];
}

const PARKING = /(domain is for sale|sedoparking|parkingcrew|bodis|hugedomains|afternic|dan\.com|buy this domain|go\.daddy|porkbun)/i;

async function probe(host) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(`https://${host}/`, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', accept: 'text/html,application/xhtml+xml,*/*' },
    });
    let head = '';
    try { head = (await r.text()).slice(0, 4000); } catch {}
    const parked = PARKING.test(head);
    const cf = r.status === 403 || r.status === 503 || /just a moment|cf-browser-verification|attention required|cloudflare/i.test(head);
    return { host, status: r.status, finalUrl: r.url, parked, cf: cf && !r.ok, len: head.length };
  } catch (e) {
    const msg = String(e && (e.cause?.code || e.code || e.message || e));
    if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(msg)) return { host, error: 'dns-dead', msg };
    if (/abort|timeout|aborted/i.test(msg)) return { host, error: 'timeout', msg };
    if (/CERT|TLS|SSL|ECONNRESET|EPROTO/i.test(msg)) return { host, error: 'tls-dead', msg };
    if (/ECONNREFUSED/i.test(msg)) return { host, error: 'refused', msg };
    return { host, error: 'net-error', msg };
  } finally { clearTimeout(to); }
}

function classify(p) {
  if (!p) return 'unprobed';
  if (p.error) return p.error;
  if (p.parked) return 'parked';
  if (p.status >= 200 && p.status < 400) return 'alive';
  if (p.cf) return 'cf-gated';
  if (p.status === 401 || p.status === 405 || p.status === 406 || p.status === 429) return 'alive-gated';
  return 'http-dead';
}

const results = [];
const queue = [...arr];
async function worker() {
  for (;;) {
    const src = queue.shift();
    if (!src) return;
    const keys = fileKeysFor(src.id);
    const topHosts = [];
    for (const k of keys) {
      for (const [h, c] of Object.entries(hostmap[k].hosts)) topHosts.push([h, c, k]);
    }
    topHosts.sort((a, b) => b[1] - a[1]);
    const uniq = [...new Set(topHosts.map((x) => x[0]))].filter((h) => !/^(img|cdn|image|ws|static|fonts?|i\.|mzstatic|cover|api\.tmdb|api\.trakt|api\.themoviedb|image\.tmdb|www\.omdb|api\.omdb|gitee|raw\.githubusercontent|github\.com|gist\.githubusercontent|ipinfo|api\.ipify|cloudflare\.com|jsdelivr|unpkg|fonts\.googleapis|fonts\.gstatic|openlibrary|coverartarchive|beta\.musicbrainz|musicbrainz|vjs\.zen|player\.|cdn\.jsdelivr)/.test(h)).slice(0, 3);
    const row = { id: src.id, label: src.label, animeOnly: !!src.animeOnly, keys, hosts: [] };
    for (const h of uniq) {
      const p = await probe(h);
      p.verdict = classify(p);
      row.hosts.push(p);
    }
    row.primary = row.hosts[0] || null;
    results.push(row);
    const pv = row.primary ? `${row.primary.verdict}${row.primary.status ? ':' + row.primary.status : row.primary.error ? ':' + row.primary.error : ''}` : 'no-hosts';
    console.log(`${row.id.padEnd(16)} ${pv}`);
  }
}
await Promise.all(Array.from({ length: 10 }, worker));
writeFileSync('/tmp/q_sweep_results.json', JSON.stringify(results, null, 1));
console.log('\nswept:', results.length, 'sources');
