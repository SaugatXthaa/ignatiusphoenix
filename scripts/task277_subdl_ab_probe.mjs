// Task 277 — decisive A/B: for titles where the DEFAULT subdl response carries
// lang:"Hindi"/"Tamil" rows, does languages=<name> return those same rows?
// If yes → the param is safe to add. If no → spelling mismatch, don't add it.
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
  ['Inception', 'tt1375666', 'movie'],
  ['The Dark Knight', 'tt0468569', 'movie'],
  ['Breaking Bad S1E1', 'tt0903747', 'tv', 1, 1],
];
for (const [name, imdb, type, sn, en] of TITLES) {
  const base = `https://api.subdl.com/api/v1/subtitles?api_key=${K}&imdb_id=${imdb}&type=${type}` +
    (type === 'tv' ? `&season_number=${sn}&episode_number=${en}` : '') + '&subs_per_page=30';
  const d = await jget(base);
  const rows = d?.subtitles || [];
  const langs = {};
  for (const r of rows) langs[r.lang] = (langs[r.lang] || 0) + 1;
  const indian = Object.keys(langs).filter((l) => /hindi|tamil|telugu|bengali|malayalam|punjabi|marathi|tamil/i.test(l));
  console.log(`\n${name}: ${rows.length} rows — Indian langs in DEFAULT response:`, indian.length ? JSON.stringify(indian.map((l) => `${l}×${langs[l]}`)) : 'none');
  if (indian.length) {
    const q = indian.map((l) => l.toLowerCase()).join(',');
    const f = await jget(`${base}&languages=${encodeURIComponent(q)}`);
    const frows = f?.subtitles || [];
    const fl = {};
    for (const r of frows) fl[r.lang] = (fl[r.lang] || 0) + 1;
    console.log(`  with languages=${q}: ${frows.length} rows —`, JSON.stringify(fl));
    const lost = indian.filter((l) => (fl[l] || 0) < langs[l]);
    console.log('  LOST rows vs default:', lost.length ? JSON.stringify(lost) : 'none — param is faithful');
  }
}
console.log('\nPROBE DONE');
