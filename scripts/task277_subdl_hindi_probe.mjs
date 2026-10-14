// Task 277 — prove the SubDL languages= spelling for Hindi-class languages
// using Bollywood titles (guaranteed Hindi uploads there).
import { readFileSync } from 'node:fs';
const raw = readFileSync('/home/z/my-project/secrets.env', 'utf8');
const K = /T275_SUBDL_API_KEY\s*=\s*(\S+)/.exec(raw)[1];
const UA = 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)';
async function jget(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return null; }
}
const TITLES = [
  ['RRR', 'tt8178634', 'movie'],
  ['Pathaan', 'tt12822960', 'movie'],
  ['Jawan', 'tt15479954', 'movie'],
];
for (const [name, imdb, type] of TITLES) {
  const base = `https://api.subdl.com/api/v1/subtitles?api_key=${K}&imdb_id=${imdb}&type=${type}&subs_per_page=30`;
  const d = await jget(base);
  const rows = d?.subtitles || [];
  const langs = {};
  for (const r of rows) langs[r.lang] = (langs[r.lang] || 0) + 1;
  console.log(`${name}: default ${rows.length} rows — langs:`, JSON.stringify(langs));
  const f = await jget(`${base}&languages=${encodeURIComponent('hindi,tamil,telugu')}`);
  const frows = f?.subtitles || [];
  const fl = {};
  for (const r of frows) fl[r.lang] = (fl[r.lang] || 0) + 1;
  console.log(`  languages=hindi,tamil,telugu: ${frows.length} rows —`, JSON.stringify(fl));
}
console.log('\nPROBE DONE');
