// Task 277 — measure what each provider actually HAS for Mutiny (tt32338669),
// per language, to pinpoint where the user's selected languages get lost.
import { readFileSync } from 'node:fs';

const raw = readFileSync('/home/z/my-project/secrets.env', 'utf8');
const K = {};
for (const line of raw.split('\n')) {
  const m = /^\s*T275_(SUBSOURCE|SUBDL|WYZIE|JIMAKU)_API_KEY\s*=\s*(\S+)\s*$/.exec(line);
  if (m) K[m[1].toLowerCase()] = m[2];
}
const UA = 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)';
const IMDB = 'tt32338669';

async function jget(url, headers = {}) {
  const r = await fetch(url, { headers });
  const t = await r.text();
  try { return { status: r.status, j: JSON.parse(t) }; } catch { return { status: r.status, t: t.slice(0, 200) }; }
}

// ── 1) SubSource: movieId → list top-100 by rating → count languages
const s = await jget(`https://api.subsource.net/api/v1/movies/search?searchType=imdb&imdb=${IMDB}`, { 'X-API-Key': K.subsource, 'User-Agent': UA });
const movie = (s.j?.data || []).find((m) => String(m.imdbId).toLowerCase() === IMDB) || s.j?.data?.[0];
console.log('subsource movieId:', movie?.movieId, 'title:', movie?.title, 'subtitleCount:', movie?.subtitleCount);
const list = await jget(`https://api.subsource.net/api/v1/subtitles?movieId=${movie.movieId}&sort=rating&limit=100`, { 'X-API-Key': K.subsource, 'User-Agent': UA });
const rows = list.j?.data || [];
console.log('subsource top-100 rows:', rows.length);
const byLang = {};
for (const r of rows) byLang[r.language] = (byLang[r.language] || 0) + 1;
console.log('subsource langs in top-100:', JSON.stringify(byLang));
// page 2 probe (offset param?) — try limit=200 to see if more languages exist below
const list2 = await jget(`https://api.subsource.net/api/v1/subtitles?movieId=${movie.movieId}&sort=rating&limit=500`, { 'X-API-Key': K.subsource, 'User-Agent': UA });
const rows2 = list2.j?.data || [];
const byLang2 = {};
for (const r of rows2) byLang2[r.language] = (byLang2[r.language] || 0) + 1;
console.log('subsource rows @limit=500:', rows2.length, 'langs:', JSON.stringify(byLang2));

// ── 2) SubDL: default (no languages param, subs_per_page=30) vs languages param
const d1 = await jget(`https://api.subdl.com/api/v1/subtitles?api_key=${K.subdl}&imdb_id=${IMDB}&type=movie&subs_per_page=30`, { 'User-Agent': UA });
const d1rows = d1.j?.subtitles || [];
const d1langs = {};
for (const r of d1rows) d1langs[r.lang] = (d1langs[r.lang] || 0) + 1;
console.log('\nsubdl default(30) langs:', JSON.stringify(d1langs));
const d2 = await jget(`https://api.subdl.com/api/v1/subtitles?api_key=${K.subdl}&imdb_id=${IMDB}&type=movie&subs_per_page=100`, { 'User-Agent': UA });
const d2rows = d2.j?.subtitles || [];
const d2langs = {};
for (const r of d2rows) d2langs[r.lang] = (d2langs[r.lang] || 0) + 1;
console.log('subdl per_page=100 langs:', JSON.stringify(d2langs), 'total:', d2.j?.totalResults ?? d2rows.length);
const d3 = await jget(`https://api.subdl.com/api/v1/subtitles?api_key=${K.subdl}&imdb_id=${IMDB}&type=movie&subs_per_page=30&languages=hindi,tamil,telugu`, { 'User-Agent': UA });
const d3rows = d3.j?.subtitles || [];
console.log('subdl languages=hindi,tamil,telugu rows:', d3rows.length, d3rows.slice(0, 3).map((r) => `${r.lang}:${r.release_name?.slice(0, 40)}`));

// ── 3) Wyzie: langs param behavior
const w1 = await jget(`https://sub.wyzie.io/search?id=${IMDB}&key=${K.wyzie}`);
const w1rows = Array.isArray(w1.j) ? w1.j : [];
const w1langs = {};
for (const r of w1rows) w1langs[r.language] = (w1langs[r.language] || 0) + 1;
console.log('\nwyzie no-lang-param langs:', JSON.stringify(w1langs), 'total:', w1rows.length);
const w2 = await jget(`https://sub.wyzie.io/search?id=${IMDB}&key=${K.wyzie}&language=hi,ta,te,es,en`);
const w2rows = Array.isArray(w2.j) ? w2.j : [];
const w2langs = {};
for (const r of w2rows) w2langs[r.language] = (w2langs[r.language] || 0) + 1;
console.log('wyzie langs=hi,ta,te,es,en:', JSON.stringify(w2langs), 'total:', w2rows.length);

console.log('\nPROBE DONE');
