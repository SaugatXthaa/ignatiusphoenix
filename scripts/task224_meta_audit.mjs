// Task 224 — enriched-metadata audit: which sources ship which formatter-token
// metadata, measured on the real /debug/stream pipeline (enrichMeta +
// metaProbe + resolver stamps) on prod.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const CASES = [
  { name: 'movie:Inception', type: 'movie', id: 'tmdb:27205' },
  { name: 'series:BreakingBad', type: 'series', id: 'tt0903747:1:1' },
  { name: 'anime:OnePiece', type: 'series', id: 'tmdb:37854:1:1' },
];
// Token-consumed metadata fields (Task 217 registry subset that is per-card).
const FIELDS = ['serverName', 'extractorLabel', 'provider', 'height', 'bytes', 'codec',
  'sourceType', 'audioCodec', 'hdr', 'bitDepth', 'countryCodes', 'subtitles', 'releaseName',
  'specialTags', 'seadex', 'mediaInfoQuality', 'season', 'episode'];

const perSource = new Map(); // sourceId → { cards, fields: Set }
for (const c of CASES) {
  process.stdout.write(`\n== ${c.name} … `);
  try {
    const r = await fetch(`${BASE}/debug/stream?type=${c.type}&id=${encodeURIComponent(c.id)}`, { signal: AbortSignal.timeout(180000) });
    const j = await r.json();
    const streams = j.streams || [];
    console.log(`${streams.length} streams`);
    for (const s of streams) {
      const sid = s.meta?.sourceId || 'unknown';
      if (!perSource.has(sid)) perSource.set(sid, { cards: 0, fields: new Set(), titles: [] });
      const e = perSource.get(sid);
      e.cards++;
      for (const f of FIELDS) {
        const v = s.meta?.[f];
        if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) e.fields.add(f);
      }
      if (e.titles.length < 1 && s.title) e.titles.push(String(s.title).slice(0, 90));
    }
  } catch (e) { console.log('ERR ' + e.message); }
  await new Promise((r) => setTimeout(r, 2000));
}

console.log('\n===== per-source metadata inventory =====');
const rows = [];
for (const [sid, e] of [...perSource.entries()].sort((a, b) => b[1].cards - a[1].cards)) {
  const missing = FIELDS.filter((f) => !e.fields.has(f));
  rows.push({ source: sid, cards: e.cards, fields: [...e.fields].sort(), missing });
  console.log(`${sid.padEnd(16)} cards=${String(e.cards).padStart(3)} fields=${e.fields.size}/${FIELDS.length} missing=[${missing.join(',')}]`);
}
const fs = await import('fs');
fs.writeFileSync(new URL('./task224_meta_audit.json', import.meta.url), JSON.stringify(rows, null, 2));
console.log('\nsaved scripts/task224_meta_audit.json');
