// Task 110: three-source functional verification via /debug/source
const BASE = 'http://127.0.0.1:7155';

async function probe(sourceId, type, id, label) {
  const url = `${BASE}/debug/source/${sourceId}?type=${type}&id=${encodeURIComponent(id)}`;
  const t0 = Date.now();
  try {
    const res = await fetch(url);
    const json = await res.json();
    const results = json.results || [];
    console.log(`\n════ ${label} — ${sourceId} ${type} ${id} — ${results.length} cards in ${Date.now() - t0}ms ════`);
    for (const r of results.slice(0, 6)) {
      const m = r.meta || {};
      console.log(`  [${m.height || '?'}p] ${r.meta?.sourceLabel} | ${m.title?.slice(0, 110)}`);
      console.log(`     url: ${String(r.url?.href || r.url).slice(0, 100)}`);
      console.log(`     subs: ${(m.subtitles || []).map(s => s.lang || s.id).join(', ') || 'none'} | audio: ${JSON.stringify(m.audioLabel || m.countryCodes || [])} | bytes: ${m.bytes || '-'}`);
    }
    if (json.error) console.log('  ERROR:', json.error);
    if (json.timeout) console.log('  TIMEOUT');
    return results;
  } catch (e) {
    console.log(`${sourceId} probe failed:`, e.message);
    return [];
  }
}

// Castle: movie (multi-language + subs) and series
await probe('castle', 'movie', 'tmdb:27205', 'Inception');
await probe('castle', 'series', 'tmdb:1396:1:1', 'Breaking Bad S01E01');

// PurStream: movie + series
await probe('purstream', 'movie', 'tmdb:27205', 'Inception');
await probe('purstream', 'series', 'tmdb:1396:1:1', 'Breaking Bad S01E01');

// Dahmer: movie (4K first)
await probe('dahmermovies4k', 'movie', 'tmdb:27205', 'Inception');
await probe('dahmermovies4k', 'series', 'tmdb:1396:1:1', 'Breaking Bad S01E01');
