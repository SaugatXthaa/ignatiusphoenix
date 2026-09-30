// Survey quality ceilings across recent posts (movies + series) via WP API
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const BASE = 'https://movielinkbd.net';

async function jget(url) {
  const r = await fetch(url, { headers: { 'user-agent': SHORT_UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

const pages = await jget(`${BASE}/wp-json/wp/v2/posts?per_page=20&_fields=id,title,link,content`);
const qualityRe = /dl-quality-text">([^<]+)</g;
const pillRe = /yv-pill[^>]*>\s*(?:<svg[\s\S]*?<\/svg>)?\s*([0-9]{3,4}p[^<]*)</g;
for (const p of pages) {
  const c = p.content?.rendered || '';
  const qs = [...c.matchAll(qualityRe)].map(m => m[1]);
  const pills = [...c.matchAll(pillRe)].map(m => m[1]);
  const all = [...new Set([...qs, ...pills])];
  console.log(`${p.title.rendered.slice(0, 45).padEnd(47)} ${(all.join(', ') || 'NO-Q-BLOCKS').slice(0, 90)}`);
}
