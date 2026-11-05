// Task 473 round 3 — mirror-domain census for the blocked sources, via
// production egress. A domain "works" only if status 200 AND non-challenge HTML.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const DOMAINS = [
  // blocked: vidly (all) — candidate alternates
  ['vidly.net', 'https://vidly.net/'], ['vidly.to', 'https://vidly.to/'],
  // kinoger alternates
  ['kinoger.to', 'https://kinoger.to/'], ['kinoger.monster', 'https://kinoger.monster/'],
  ['kinoger.net', 'https://kinoger.net/'], ['kinoger.io', 'https://kinoger.io/'],
  ['kinoger.club', 'https://kinoger.club/'], ['kinoger.pet', 'https://kinoger.pet/'],
  // hd-filme alternates
  ['hd-filme.su', 'https://hd-filme.su/'], ['hd-filme.io', 'https://hd-filme.io/'],
  ['hd-filme.com', 'https://hd-filme.com/'], ['hd-filme.tv', 'https://hd-filme.tv/'],
  ['hd-filme.net', 'https://hd-filme.net/'],
  // bollyflix alternates
  ['bollyflix.sbs', 'https://bollyflix.sbs/'], ['bollyflix.bike', 'https://bollyflix.bike/'],
  ['bollyflix.loan', 'https://bollyflix.loan/'], ['bollyflix.im', 'https://bollyflix.im/'],
  ['bollyflix.bar', 'https://bollyflix.bar/'], ['bollyflix.dad', 'https://bollyflix.dad/'],
  // animotvslash alternates
  ['animotvslash.cc', 'https://animotvslash.cc/'], ['animotvslash.com', 'https://animotvslash.com/'],
  ['animotvslash.net', 'https://animotvslash.net/'],
  // current-but-silent sources: is the origin itself alive?
  ['anisnatch.top', 'https://anisnatch.top/'],
  ['animelover.site', 'https://animelover.site/'],
  ['rogmovies.im', 'https://rogmovies.im/'],
  ['cineby.by', 'https://cineby.by/'],
  ['cinejoy.pk', 'https://cinejoy.pk/'],
  ['anichan.to', 'https://anichan.to/'],
  ['player.videasy.net', 'https://player.videasy.net/'],
  ['imdbplay.tech', 'https://www.imdbplay.tech/'],
  ['desitvhub manifest', 'https://manifest.desitvhub.eu.org/'],
];
async function one([label, url]) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(`${BASE}/debug/rawfetch?url=${encodeURIComponent(url)}&maxbytes=1600`, { signal: ctrl.signal });
    const j = await r.json().catch(() => null);
    const st = j?.status ?? j?.error ?? '?';
    const body = String(j?.body || '').replace(/\s+/g, ' ').trim();
    const verdict = st === 200 && body.length > 0 ? 'ALIVE' : st === 200 ? '200-EMPTY' : `BLOCKED(${st})`;
    console.log(`${label.padEnd(22)} ${verdict}   final=${String(j?.finalUrl || url).slice(0, 60)}  body[:70]=${body.slice(0, 70)}`);
  } catch (e) {
    console.log(`${label.padEnd(22)} FETCH-ERR ${String(e?.message || e).slice(0, 60)}`);
  } finally { clearTimeout(t); }
}
async function main() {
  const CONC = 5;
  for (let i = 0; i < DOMAINS.length; i += CONC) await Promise.all(DOMAINS.slice(i, i + CONC).map(one));
  console.log('ROUND3 DONE');
}
main();
