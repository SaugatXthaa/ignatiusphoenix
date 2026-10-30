// Task 224 — per-source enriched-metadata inventory via the local registry.
// Probes every source on its supported content types and inventories which
// formatter-token metadata fields each source's cards actually ship.
const BASE = 'http://127.0.0.1:7100';
const FIELDS = ['serverName', 'extractorLabel', 'provider', 'height', 'bytes', 'codec',
  'sourceType', 'audioCodec', 'hdr', 'bitDepth', 'countryCodes', 'subtitles', 'releaseName',
  'specialTags', 'seadex', 'season', 'episode'];

const TITLES = {
  movie: 'tmdb:27205',           // Inception
  series: 'tt0903747:1:1',       // Breaking Bad S1E1
  anime: 'tmdb:37854:1:1',       // One Piece S1E1
};

const srcs = await (await fetch(`${BASE}/sources.json`)).json();
const list = Array.isArray(srcs) ? srcs : (srcs.sources || []);
console.log(`sources: ${list.length}`);

async function probe(src, type) {
  const id = TITLES[type];
  try {
    const r = await fetch(`${BASE}/debug/source/${src.id}?type=${type}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(60000) });
    const j = await r.json();
    const results = j.results || [];
    const fields = new Set();
    let sampleTitle = null, sampleServer = null;
    for (const res of results) {
      const m = res.meta || {};
      for (const f of FIELDS) {
        const v = m[f];
        if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) fields.add(f);
      }
      if (!sampleTitle && (res.meta?.title || res.title)) sampleTitle = String(res.meta?.title || res.title).slice(0, 80);
      if (!sampleServer && m.serverName) sampleServer = m.serverName;
    }
    return { source: src.id, type, cards: results.length, fields: [...fields], sampleTitle, sampleServer };
  } catch (e) {
    return { source: src.id, type, cards: null, error: String(e.message || e).slice(0, 60) };
  }
}

const jobs = [];
for (const src of list) {
  const tags = src.tags || [];
  const animeOnly = tags.includes('Anime') && !tags.includes('Movies');
  if (animeOnly) jobs.push({ src, type: 'anime' });
  else if (tags.includes('Movies') && !tags.includes('Series')) jobs.push({ src, type: 'movie' });
  else if (tags.includes('Series') && !tags.includes('Movies')) jobs.push({ src, type: 'series' });
  else { jobs.push({ src, type: 'movie' }); jobs.push({ src, type: 'series' }); }
}
console.log(`probes: ${jobs.length}`);

const out = [];
for (let i = 0; i < jobs.length; i += 3) {
  const batch = jobs.slice(i, i + 3);
  const rs = await Promise.all(batch.map((j) => probe(j.src, j.type)));
  out.push(...rs);
  for (const r of rs) {
    const f = r.fields ? r.fields.join(',') : '';
    console.log(`${r.source.padEnd(15)} ${r.type.padEnd(6)} cards=${String(r.cards ?? r.error).padStart(4)} fields=[${f}] ${r.sampleServer ? 'srv=' + r.sampleServer : ''}`);
  }
}
const fs = await import('fs');
fs.writeFileSync(new URL('./task224_source_meta_inventory.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('saved scripts/task224_source_meta_inventory.json');
