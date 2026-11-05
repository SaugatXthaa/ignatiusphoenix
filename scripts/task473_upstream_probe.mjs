// Task 473 round 2 — classify the failing UPSTREAMS through production egress
// (the view that decides whether a source can work on Render at all).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const TARGETS = [
  // [label, url, referer?]
  ['vidly.pro home', 'https://vidly.pro/'],
  ['vidly movie page', 'https://vidly.pro/movie/27205'],
  ['kinoger.beer home', 'https://kinoger.beer/'],
  ['kinoger.uno home', 'https://kinoger.uno/'],
  ['kinoger.com home', 'https://kinoger.com/'],
  ['hd-filme.lat home', 'https://hd-filme.lat/'],
  ['animotvslash.org home', 'https://animotvslash.org/'],
  ['persianstremio root', 'https://persianstremio.vercel.app/'],
  ['persianstremio stream api', 'https://persianstremio.vercel.app/stream/movie/tt1375666.json'],
  ['tmdb api config', 'https://api.themoviedb.org/3/movie/550?api_key=439c478a771f35c05022f9feabcca01c'],
];
async function one([label, url, referer]) {
  const q = referer ? `&referer=${encodeURIComponent(referer)}` : '';
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(`${BASE}/debug/rawfetch?url=${encodeURIComponent(url)}&maxbytes=2048${q}`, { signal: ctrl.signal });
    const j = await r.json().catch(() => null);
    const st = j?.status ?? j?.error ?? '?';
    const body = String(j?.body || '').replace(/\s+/g, ' ').slice(0, 110);
    console.log(`${label.padEnd(30)} -> status=${st} final=${j?.finalUrl || ''} len=${j?.bytes ?? j?.length ?? ''} :: ${body}`);
  } catch (e) {
    console.log(`${label.padEnd(30)} -> FETCH-ERR ${String(e?.message || e).slice(0, 90)}`);
  } finally { clearTimeout(t); }
}
async function main() {
  for (const t of TARGETS) await one(t); // sequential: gentle on the shared egress
}
main();
