#!/usr/bin/env node
// Task 262 recon 3 — ani.pm catalog shapes via the EXACT shipping fetch shape
// (gotScraping + chrome headerGeneratorOptions, full API_HEADERS), plus TMDB
// season structures for Naruto 46260.
import { gotScraping } from 'got-scraping';
const K = '439c478a771f35c05022f9feabcca01c';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function gsGet(url) {
  const res = await gotScraping.get(url, {
    headers: { 'User-Agent': UA, 'Accept': 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.5', 'Referer': 'https://ani.pm/' },
    timeout: { request: 20000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  return { status: res.statusCode, text: res.body.toString() };
}

const nr = await fetch(`https://api.themoviedb.org/3/tv/46260?api_key=${K}`, { signal: AbortSignal.timeout(20000) });
const nj = await nr.json();
const seasons = (nj.seasons || []).map(s => ({ n: s.season_number, eps: s.episode_count })).filter(s => s.eps > 0);
console.log(`TMDB 46260 "${nj.name}" (orig "${nj.original_name}") seasons: ${seasons.map(s => `S${s.n}=${s.eps}`).join(' ')} | absTotal=${seasons.filter(s=>s.n>0).reduce((a,s)=>a+s.eps,0)} | lastAir=${nj.last_air_date}`);

console.log('\n── ani.pm catalog (shipping fetch shape) ──');
for (const q of ['Detective Conan', 'Case Closed', 'Meitantei Conan', 'Naruto', 'Naruto Shippuuden', 'Boruto']) {
  try {
    const { status, text } = await gsGet(`https://ani.pm/api/anime/search?q=${encodeURIComponent(q)}`);
    if (status !== 200) { console.log(`q="${q}": HTTP ${status}`); continue; }
    const items = JSON.parse(text).items || [];
    console.log(`q="${q}" → ${items.length} rows:`);
    for (const i of items.slice(0, 5)) console.log(`  id=${i.id} "${i.title}" (${i.native}) type=${i.type} epCount=${i.episodeCount} sub=${i.subCount} dub=${i.dubCount} season=${i.season ?? '-'} anilistId=${i.anilistId ?? '-'}`);
  } catch (e) { console.log(`q="${q}": ERROR ${String(e.message || e).slice(0, 90)}`); }
}
