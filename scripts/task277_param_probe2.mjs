// Task 277 — positive verification of SubDL's languages param + subsource
// big-title (Inception tt1375666) top-100 language coverage.
import { readFileSync } from 'node:fs';
const raw = readFileSync('/home/z/my-project/secrets.env', 'utf8');
const K = {};
for (const line of raw.split('\n')) {
  const m = /^\s*T275_(SUBSOURCE|SUBDL|WYZIE)_API_KEY\s*=\s*(\S+)\s*$/.exec(line);
  if (m) K[m[1].toLowerCase()] = m[2];
}
const UA = 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)';
async function jget(url, headers = {}) {
  const r = await fetch(url, { headers });
  const t = await r.text();
  try { return { status: r.status, j: JSON.parse(t) }; } catch { return { status: r.status, t: t.slice(0, 150) }; }
}

// ── SubDL positive language check on Mutiny (indonesian HAS 7 rows)
const p1 = await jget(`https://api.subdl.com/api/v1/subtitles?api_key=${K.subdl}&imdb_id=tt32338669&type=movie&subs_per_page=30&languages=indonesian`);
console.log('subdl languages=indonesian (Mutiny):', (p1.j?.subtitles || []).length, 'rows (expect 7 if param works)');
const p2 = await jget(`https://api.subdl.com/api/v1/subtitles?api_key=${K.subdl}&imdb_id=tt32338669&type=movie&subs_per_page=30&languages=Indonesian`);
console.log('subdl languages=Indonesian (capitalized):', (p2.j?.subtitles || []).length, 'rows');
const p3 = await jget(`https://api.subdl.com/api/v1/subtitles?api_key=${K.subdl}&imdb_id=tt32338669&type=movie&subs_per_page=30&languages=indonesian,english`);
console.log('subdl languages=indonesian,english:', (p3.j?.subtitles || []).length, 'rows — langs:', JSON.stringify([...new Set((p3.j?.subtitles || []).map(r => r.lang))]));

// ── subsource big-title: Inception movieId → top-100 language census
const s = await jget(`https://api.subsource.net/api/v1/movies/search?searchType=imdb&imdb=tt1375666`, { 'X-API-Key': K.subsource, 'User-Agent': UA });
const movie = (s.j?.data || []).find((m) => String(m.imdbId).toLowerCase() === 'tt1375666') || s.j?.data?.[0];
console.log('\nsubsource Inception movieId:', movie?.movieId, 'subtitleCount:', movie?.subtitleCount);
const l100 = await jget(`https://api.subsource.net/api/v1/subtitles?movieId=${movie.movieId}&sort=rating&limit=100`, { 'X-API-Key': K.subsource, 'User-Agent': UA });
const r100 = l100.j?.data || [];
const cen100 = {};
for (const r of r100) cen100[r.language] = (cen100[r.language] || 0) + 1;
console.log('subsource Inception @limit=100:', r100.length, 'rows, langs:', Object.keys(cen100).length);
const l500 = await jget(`https://api.subsource.net/api/v1/subtitles?movieId=${movie.movieId}&sort=rating&limit=500`, { 'X-API-Key': K.subsource, 'User-Agent': UA });
const r500 = l500.j?.data || [];
const cen500 = {};
for (const r of r500) cen500[r.language] = (cen500[r.language] || 0) + 1;
console.log('subsource Inception @limit=500:', r500.length, 'rows, langs:', Object.keys(cen500).length);
const onlyIn500 = Object.keys(cen500).filter((l) => !cen100[l]);
console.log('languages present @500 but MISSING @100:', JSON.stringify(onlyIn500));
// does subsource accept a language param?
const lf = await jget(`https://api.subsource.net/api/v1/subtitles?movieId=${movie.movieId}&sort=rating&limit=50&language=hindi`, { 'X-API-Key': K.subsource, 'User-Agent': UA });
const rf = lf.j?.data || [];
const cenf = {};
for (const r of rf) cenf[r.language] = (cenf[r.language] || 0) + 1;
console.log('subsource language=hindi param probe:', rf.length, 'rows —', JSON.stringify(cenf));
console.log('\nPROBE DONE');
