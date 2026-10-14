// Task 277 — subsource paging/language-param capabilities on Inception.
import { readFileSync } from 'node:fs';
const raw = readFileSync('/home/z/my-project/secrets.env', 'utf8');
const K = /T275_SUBSOURCE_API_KEY\s*=\s*(\S+)/.exec(raw)[1];
const UA = 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)';
async function jget(url) {
  const r = await fetch(url, { headers: { 'X-API-Key': K, 'User-Agent': UA, Accept: 'application/json' } });
  const t = await r.text();
  try { return { status: r.status, j: JSON.parse(t) }; } catch { return { status: r.status, t: t.slice(0, 120) }; }
}
const MID = 46839; // Inception (measured)
const base = `https://api.subsource.net/api/v1/subtitles?movieId=${MID}&sort=rating`;
for (const suffix of ['&limit=100', '&limit=100&page=2', '&limit=100&languages=hindi', '&limit=100&language=hindi', '&limit=100&langs=hindi']) {
  const r = await jget(base + suffix);
  const rows = r.j?.data || [];
  const l = {};
  for (const x of rows) l[x.language] = (l[x.language] || 0) + 1;
  const top = Object.entries(l).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}:${v}`).join(' ');
  console.log(`${suffix} → ${r.status} ${rows.length} rows — ${top || r.t || ''}`);
}
console.log('\nPROBE DONE');
