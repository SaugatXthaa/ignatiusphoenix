// Task 224 — measure gogo search slugs for the failing franchises.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const QUERIES = [
  'my hero academia', 'boku no hero academia',
  'attack on titan', 'shingeki no kyojin',
  'jujutsu kaisen',
  'spy x family', 'spy family',
  'frieren', 'sousou no frieren',
  'demon slayer', 'kimetsu no yaiba',
];
for (const q of QUERIES) {
  try {
    const r = await fetch(`https://gogoanime.by/?s=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': UA, Referer: 'https://gogoanime.by/' }, signal: AbortSignal.timeout(15000),
    });
    const html = r.status === 200 ? String(await r.text()) : null;
    if (!html) { console.log(`\n## "${q}" HTTP ${r.status}`); continue; }
    const slugs = [...new Set([...html.matchAll(/gogoanime\.by\/(?:series|category)\/([a-z0-9-]+)\//g)].map((m) => m[1]))];
    console.log(`\n## "${q}" → ${slugs.length} slugs`);
    for (const s of slugs.slice(0, 14)) console.log('   ' + s);
  } catch (e) { console.log(`\n## "${q}" ERR ${e.message}`); }
}
