// Task 446 — production verification for animesalt (tasks.md 3.2).
// Resolves exact TMDB ids for the spec's VALIDATED breadth titles via the
// repo's own TMDB registry key, then probes prod /debug/source/animesalt.
// Read-only verification: no code paths change, no key material is printed.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { TMDB_PRIMARY } = require_('../src/utils/site-secrets.cjs');

const PROD = process.env.PROBE_BASE || 'https://ignatiusphoenix-7u20.onrender.com';

const TITLES = [
  { label: 'Jujutsu Kaisen 0', type: 'movie', want: 'movie' },
  { label: 'Demon Slayer Kimetsu no Yaiba Infinity Castle', type: 'movie', want: 'movie' },
  { label: 'One Piece', type: 'tv', want: 'tv' },
];

async function tmdbSearch(label, type) {
  const url = new URL(`https://api.themoviedb.org/3/search/${type}`);
  url.searchParams.set('api_key', TMDB_PRIMARY);
  url.searchParams.set('query', label);
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const j = await res.json();
  const first = (j.results || [])[0];
  return first ? { id: first.id, name: first.name || first.title, date: first.release_date || first.first_air_date } : null;
}

async function probe(type, id) {
  const url = `${PROD}/debug/source/animesalt?type=${type}&id=${encodeURIComponent(id)}`;
  const t0 = Date.now();
  const res = await fetch(url, { signal: AbortSignal.timeout(100000) });
  const j = await res.json();
  // /debug/source contract: {count, results:[{url:{href}, format, meta, requestHeaders, notWebReady}]}
  return { ms: Date.now() - t0, status: res.status, count: j.count || 0, results: j.results || [], logs: j.logs || [], error: j.error };
}

const ids = {};
for (const t of TITLES) {
  const hit = await tmdbSearch(t.label, t.type);
  ids[t.label] = hit;
  console.log(`resolved [${t.label}] ${t.type} →`, hit ? `tmdb:${hit.id} "${hit.name}" (${hit.date})` : 'NOT FOUND');
}

const probes = [
  { label: 'JJK-0 (movie)', type: 'movie', id: `tmdb:${ids['Jujutsu Kaisen 0']?.id}` },
  { label: 'DS Infinity Castle (movie)', type: 'movie', id: `tmdb:${ids['Demon Slayer Kimetsu no Yaiba Infinity Castle']?.id}` },
  { label: 'One Piece ANIME S1E1 (series, task402 id)', type: 'series', id: 'tmdb:37854:1:1' },
];

for (const p of probes) {
  if (p.id.endsWith('undefined')) { console.log(`${p.label}: id unresolved, SKIPPED`); continue; }
  const r = await probe(p.type, p.id);
  const first = r.results[0];
  console.log(`\n=== ${PROD.includes('render') ? 'PROD' : 'LOCAL'} ${p.label} [${p.id}] → count=${r.count} in ${r.ms}ms (http ${r.status})${r.error ? ' ERROR: ' + r.error : ''}`);
  if (first) {
    console.log('  format:', first.format);
    console.log('  url:', (first.url?.href || '').slice(0, 140));
    console.log('  requestHeaders:', JSON.stringify(first.requestHeaders).slice(0, 200));
    console.log('  notWebReady:', first.notWebReady);
    const m = first.meta || {};
    console.log('  meta.title:', (m.title || '').slice(0, 130));
    console.log('  meta.quality:', m.quality || m.qualityLabel);
    console.log('  audioTracks:', JSON.stringify(m.audioTracks || m.audio) || 'none');
    console.log('  subtitles in meta:', (m.subtitles || []).length || 'none');
  } else if (r.count === 0) {
    console.log('  logs tail:', (r.logs || []).slice(-6).join(' | ').slice(0, 400));
  }
}
