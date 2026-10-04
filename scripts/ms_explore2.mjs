import { solveChallenge } from './ms_solve2.mjs';
import fs from 'fs';
const s = await solveChallenge(false);
const CK = s.cookieHeader;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = { 'user-agent': UA, cookie: CK };
const get = async (u) => { const r = await fetch(u, { headers: H }); return { status: r.status, body: await r.text() }; };
// search probes
for (const u of ['/search?q=inception', '/search/inception?q=inception', '/search?query=inception']) {
  const r = await get('https://multishows.top' + u);
  console.log(u, '→', r.status, 'len', r.body.length, /no-results|not found/i.test(r.body) ? 'NO-RES-MARKER' : '');
  if (r.status === 200 && r.body.length > 1000) { fs.writeFileSync('/tmp/ms_search.html', r.body); break; }
}
const sr = fs.existsSync('/tmp/ms_search.html') ? fs.readFileSync('/tmp/ms_search.html', 'utf8') : '';
if (sr) {
  const rows = [...sr.matchAll(/href="(\/(movie|tv-show)\/([^"]+))"/g)].map(m => m[1]);
  console.log('search result links:', [...new Set(rows)].slice(0, 12));
}
// detail page: superman movie
const d = await get('https://multishows.top/movie/superman');
console.log('detail status:', d.status, 'len', d.body.length);
fs.writeFileSync('/tmp/ms_movie_superman.html', d.body);
// find tmdb id / api hints
const tmdb = [...d.body.matchAll(/themoviedb[^"']*\/(\d{3,8})/g)].map(m => m[1]);
const ids = [...d.body.matchAll(/data-(?:tmdb|movie|id)="(\d+)"/g)].map(m => m[1]);
console.log('tmdb refs:', [...new Set(tmdb)].slice(0, 5), 'data-ids:', [...new Set(ids)].slice(0, 8));
// player/server hints
for (const pat of ['iframe', 'server', 'player', 'embed', 'source', 'vidsrc', 'api\.']) {
  const ms = [...d.body.matchAll(new RegExp('.{60}' + pat + '.{120}', 'gi'))].map(m => m[0]).slice(0, 3);
  console.log('---', pat, '---'); ms.forEach(x => console.log(x.replace(/\s+/g, ' ').slice(0, 170)));
}
