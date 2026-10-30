#!/usr/bin/env node
// Task 254 — verify the sweep's MOVED/DEAD candidates that back PRIMARY sources.
// For each: old URL probe (followRedirect:false) → target root probe → content
// sanity (title / family marker) → verdict per candidate.
// Only CONFIRMED moves get code updates; everything else stays.
import { gotScraping } from 'got-scraping';
import dns from 'dns/promises';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function probe(url, { follow = false, referer } = {}) {
  try {
    const r = await gotScraping({
      url, followRedirect: follow, headers: { 'user-agent': UA, ...(referer ? { referer } : {}) },
      timeout: { request: 20000 }, throwHttpErrors: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    return { status: r.statusCode, loc: r.headers.location || null, body: String(r.body || ''), final: r.url || url };
  } catch (e) { return { err: e.code || e.message }; }
}
function title(b) { const m = b.match(/<title[^>]*>([^<]*)<\/title>/i); return m ? m[1].trim().slice(0, 80) : ''; }

const CASES = [
  // [label, oldUrl, expectedNewUrl, marker regex for target]
  ['vegamovies (VegaMoviesNew + vegamovies.cjs)', 'https://new2.vegamovies.futbol/', 'https://vegamovies.gallery/', /vegamovies|nexdrive|ts-search/i],
  ['moviesdrive (MoviesDriveV2 primary)', 'https://new3.moviesdrive.christmas/', 'https://moviesdrive.beer/', /moviesdrive/i],
  ['moviesdrive (moviesdrive.cjs new2)', 'https://new2.moviesdrive.christmas/', 'https://moviesdrive.beer/', /moviesdrive/i],
  ['hdhub4u (HDHub4uV2 primary)', 'https://new5.hdhub4u.cl/', 'https://hdhub4u.free/', /hdhub4u/i],
  ['hindmovie (HindMovie primary)', 'https://hindmovie.fit/', 'https://hindmovie.dev/', /hindmovie/i],
  ['hshare (hindmoviez.cjs base)', 'https://hshare.ink/', 'https://hshare.lol/', /hindmoviez|hshare/i],
  ['hindmoviez (source baseUrl)', 'https://hindmoviez.ink/', 'https://hshare.lol/', /hindmoviez|hshare/i],
  ['movieshunt (MoviesHuntV2 primary)', 'https://movieshunt.casa/', 'https://movieshunt.icu/', /movieshunt/i],
  ['uhdmovies (source baseUrl)', 'https://uhdmovies.co/', 'https://uhdmovies.my/', /uhdmovies/i],
  ['uhdmovies scraper (.autos)', 'https://uhdmovies.autos/', 'https://uhdmovies.my/', /uhdmovies/i],
  ['animekai (primary)', 'https://animekai.at/', 'https://animekai.li/', /animekai|zoko/i],
  ['anibd (primary)', 'https://anibd.app/', 'https://mmani.com/', /anibd|anime|watch|download/i],
  ['meinecloud (DeVideoSRC primary)', 'https://meinecloud.click/', 'https://devideosrc.co/', /devideosrc|devideo/i],
  ['streamxtv site (guard: API stays api.framextv.tech)', 'https://streamxtv.tech/', 'https://streamxtv.pro/', /streamxtv|framextv/i],
  ['cinehdplus (CineHDPlus primary is .surf; code has .biz)', 'https://cinehdplus.biz/', 'https://cinehdplus.ceo/', /cinehdplus/i],
  ['cinehdplus surf (current primary)', 'https://cinehdplus.surf/', null, /cinehdplus/i],
  ['verhdlink (primary; was flapping)', 'https://verhdlink.cam/', null, /verhdlink|playlatin/i],
  ['animesuge (primary; timeout in sweep)', 'https://animesuge.at/', null, /animesuge|anime/i],
  ['vidsrc.sbs (primary; DNS-dead in sweep)', 'https://vidsrc.sbs/', null, /vidsrc/i],
  ['api.kryzox.xyz (Animo API; timeout in sweep)', 'https://api.kryzox.xyz/', null, /./],
  ['api.jikan.moe (metadata helper; timeout in sweep)', 'https://api.jikan.moe/v4/anime/1', null, /./],
  ['playimdb (primary; timeout in sweep)', 'https://playimdb.com/', null, /playimdb|nextgen/i],
  ['player.videasy.net API path (root redirects but API?)', 'https://player.videasy.net/tv/1396', null, /./],
  ['movielinkbd family .com (new mirror?)', 'https://movielinkbd.com/', null, /movielinkbd/i],
];

for (const [label, oldUrl, newUrl, marker] of CASES) {
  const dns0 = await dns.resolve4(new URL(oldUrl).hostname).then(a => a.join(',')).catch(e => e.code);
  const p0 = await probe(oldUrl);
  let line = `${label}\n   ${oldUrl} dns=${String(dns0).slice(0, 40)} http=${p0.status || p0.err}${p0.loc ? ' loc=' + p0.loc.slice(0, 90) : ''}`;
  const target = newUrl || (p0.loc && p0.loc.startsWith('http') ? p0.loc : null);
  if (target) {
    const t = new URL(target);
    const p1 = await probe(t.origin + '/');
    const p1b = p1.body || '';
    const ok = p1.status === 200 && (marker ? marker.test(p1b) : true);
    line += `\n   → ${t.origin} http=${p1.status || p1.err} title="${title(p1b)}" marker=${marker ? String(marker.test(p1b)) : 'n/a'} ${ok ? '✅ CONFIRMED' : '⚠️ CHECK'}`;
  } else {
    const b = p0.body || '';
    line += `\n   → title="${title(b)}" len=${b.length} marker=${marker ? String(marker.test(b)) : 'n/a'} ${p0.status === 200 ? '✅ ALIVE' : '⚠️ CHECK'}`;
  }
  console.log(line + '\n');
}
