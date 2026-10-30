// Task 277 — SubDL API capabilities: /languages endpoint + subs_per_page cap.
import { readFileSync } from 'node:fs';
const raw = readFileSync('/home/z/my-project/secrets.env', 'utf8');
const m = /T275_SUBDL_API_KEY\s*=\s*(\S+)/.exec(raw);
const K = m ? m[1] : '';
const UA = 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)';
async function jget(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  const t = await r.text();
  try { return { status: r.status, j: JSON.parse(t) }; } catch { return { status: r.status, t: t.slice(0, 150) }; }
}

const langs = await jget('https://api.subdl.com/api/v1/languages');
console.log('GET /languages →', langs.status, Array.isArray(langs.j) ? `${langs.j.length} entries` : JSON.stringify(langs.j ?? langs.t ?? null).slice(0, 120));
if (Array.isArray(langs.j)) {
  console.log('sample:', JSON.stringify(langs.j.slice(0, 6)));
  // find the exact spellings we care about
  const want = ['english', 'hindi', 'tamil', 'telugu', 'indonesian', 'persian', 'portuguese', 'chinese', 'spanish', 'malayalam', 'bengali'];
  for (const w of want) {
    const hit = langs.j.find((l) => JSON.stringify(l).toLowerCase().includes(w));
    console.log(`  ${w}:`, hit ? JSON.stringify(hit) : 'NOT FOUND');
  }
}

// Inception on subdl — subs_per_page behavior
for (const pp of ['30', '100', '500']) {
  const r = await jget(`https://api.subdl.com/api/v1/subtitles?api_key=${K}&imdb_id=tt1375666&type=movie&subs_per_page=${pp}`);
  const rows = r.j?.subtitles || [];
  const l = {};
  for (const x of rows) l[x.lang] = (l[x.lang] || 0) + 1;
  console.log(`subdl Inception subs_per_page=${pp}:`, rows.length, 'rows,', Object.keys(l).length, 'langs, totalResults:', r.j?.totalResults);
}
// languages param on a big title: does it pull languages OUTSIDE the default 30?
const lr = await jget(`https://api.subdl.com/api/v1/subtitles?api_key=${K}&imdb_id=tt1375666&type=movie&subs_per_page=30&languages=hindi,tamil,telugu,bengali`);
const lrows = lr.j?.subtitles || [];
console.log('subdl Inception languages=hi,ta,te,bn:', lrows.length, 'rows —', JSON.stringify([...new Set(lrows.map(r => r.lang))]));
console.log('\nPROBE DONE');
