// Task 224 — validate article-scoped search extraction across all franchises.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const decode = (s) => String(s || '').replace(/&amp;/g, '&');
const normalize = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

async function search(q) {
  const { gotScraping } = await import('got-scraping');
  const r = await gotScraping({ url: `https://gogoanime.by/?s=${encodeURIComponent(q)}`,
    headerGeneratorOptions: { browsers: ['chrome'] }, headers: { 'User-Agent': UA, Referer: 'https://gogoanime.by/' },
    throwHttpErrors: false, timeout: { request: 20000 } });
  if (r.statusCode !== 200) return [];
  const html = String(r.body || '');
  const out = [];
  for (const m of html.matchAll(/<article class="bs"[\s\S]*?<\/article>/g)) {
    const slug = m[0].match(/gogoanime\.by\/(?:series|category)\/([a-z0-9-]+)\//)?.[1];
    const title = decode(m[0].match(/title="([^"]+)"/)?.[1] || '');
    if (slug) out.push({ slug, title });
  }
  return out;
}

const QUERIES = [
  'frieren', 'my hero academia', 'boku no hero academia', 'attack on titan',
  'shingeki no kyojin', 'jujutsu kaisen', 'spy x family', 'demon slayer',
  'one piece', 'overlord', 'dr stone', 'black clover', 'tokyo revengers',
];
for (const q of QUERIES) {
  const arts = await search(q);
  console.log(`\n## "${q}" → ${arts.length} real articles`);
  for (const a of arts.slice(0, 8)) console.log(`   ${a.slug}  [${a.title}]`);
}
