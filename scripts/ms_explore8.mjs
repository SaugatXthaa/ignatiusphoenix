import fs from 'fs';
const html = fs.readFileSync('/tmp/ms_movie_superman.html', 'utf8');
// Unescape HTML entities then find the videos JSON blob
let t = html.replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').replace(/\\\//g, '/');
// find the videos top-level structure: "videos":[[[{...}]]...]
const vi = t.indexOf('"videos":[');
if (vi >= 0) {
  // bracket-match from vi + 9
  let depth = 0, end = -1;
  for (let i = vi + 9; i < t.length; i++) {
    if (t[i] === '[') depth++;
    else if (t[i] === ']') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  const raw = t.slice(vi + 9, end);
  console.log('videos JSON length:', raw.length);
  try {
    const parsed = JSON.parse(raw);
    console.log('top-level groups:', parsed.length);
    parsed.forEach((g, gi) => {
      console.log(`--- group ${gi} (${Array.isArray(g) ? g.length : '?'} servers) ---`);
      (Array.isArray(g) ? g : []).forEach((sv, si) => {
        console.log(`  [${si}] label=${JSON.stringify(sv.label)} type=${sv.type} link=${sv.link}`);
      });
    });
  } catch (e) { console.log('parse fail:', e.message); console.log(raw.slice(0, 800)); }
} else console.log('no videos key found');
// Also grab metadata around it: title, tmdb, imdb
const tm = t.match(/"tmdb_id"?:"?(\d+)/) || t.match(/themoviedb\.org\/(?:movie|tv)\/(\d+)/);
const im = t.match(/imdb\.com\/title\/(tt\d+)/) || t.match(/"imdb_id"?:"?(tt\d+)/);
console.log('tmdb:', tm?.[1], 'imdb:', im?.[1]);
