#!/usr/bin/env node
// Task 262 recon 2 — find plain Naruto TMDB id + ani.pm catalog via got-scraping.
import * as got from 'got-scraping';
const K = '439c478a771f35c05022f9feabcca01c';

const sr = await fetch(`https://api.themoviedb.org/3/search/tv?query=Naruto&api_key=${K}`, { signal: AbortSignal.timeout(20000) });
const sj = await sr.json();
console.log('── TMDB search "Naruto" ──');
for (const r of (sj.results || []).slice(0, 6)) console.log(`id=${r.id} "${r.name}" firstAir=${r.first_air_date}`);

console.log('\n── ani.pm search (got-scraping, Chrome headers) ──');
for (const q of ['Detective Conan', 'Naruto', 'Naruto Shippuuden']) {
  try {
    const { body, statusCode } = await got.got(`https://ani.pm/api/anime/search?q=${encodeURIComponent(q)}`, {
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
      timeout: { request: 20000 }, responseType: 'text',
    });
    let items = [];
    try { items = JSON.parse(body).items || []; } catch { console.log(`q="${q}": HTTP ${statusCode} non-JSON (first 80): ${body.slice(0, 80).replace(/\n/g, ' ')}`); continue; }
    console.log(`q="${q}" → ${items.length} rows:`);
    for (const i of items.slice(0, 5)) console.log(`  id=${i.id} "${i.title}" (${i.native}) type=${i.type} epCount=${i.episodeCount} sub=${i.subCount} dub=${i.dubCount} season=${i.season ?? '-'}`);
  } catch (e) { console.log(`q="${q}": ERROR ${String(e.message || e).slice(0, 90)}`); }
}
