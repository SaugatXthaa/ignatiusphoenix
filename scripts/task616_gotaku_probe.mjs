// Task 616: gotaku search scoring reproduction with the real API payload.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const g = require_('/home/z/my-project/phoenix-analysis/src/nuvio/gotaku.cjs');

(async () => {
  // Direct API probes with the exact ladders resolveCatalog would use.
  const ladders = ["Frieren: Beyond Journey's End", 'Frieren', 'Frieren: Beyond Journey'];
  for (const q of ladders) {
    try {
      const res = await fetch(`https://gotaku.to/api/v1/titles?q=${encodeURIComponent(q)}&limit=24`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
        signal: AbortSignal.timeout(15000),
      });
      const t = await res.text();
      console.log(`q="${q}" HTTP ${res.status} len=${t.length}`);
      // body is sealed (HKDF api-seal|v1) — length only; use the module's own searchTitles for the decoded view
    } catch (e) { console.log(`q="${q}" ERROR ${e.message}`); }
  }
  // The module's own search path (sealed decode + scoring):
  try {
    const hits = await g.searchTitles("Frieren: Beyond Journey's End", 24);
    console.log('searchTitles(full):', hits.length, hits.slice(0, 5).map(h => `${h.id}:${h.name}`));
  } catch (e) { console.log('searchTitles(full) ERROR:', e.message); }
  try {
    const hits = await g.searchTitles('Frieren', 24);
    console.log('searchTitles(Frieren):', hits.length, hits.slice(0, 5).map(h => `${h.id}:${h.name}`));
  } catch (e) { console.log('searchTitles(Frieren) ERROR:', e.message); }
  try {
    const c = await g.resolveCatalog({ title: "Frieren: Beyond Journey's End", year: 2023, mediaType: 'series', season: 1, episode: 1 });
    console.log('resolveCatalog:', c && { episodeId: c.episodeId, name: c.name });
  } catch (e) { console.log('resolveCatalog ERROR:', e.message); }
})();
