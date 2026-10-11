// Task 250 probe 1 — current state of the vidy anikoto leg + anime.vidy.st search.
// Fresh providerId from search, then sources-id SUB + DUB + parameter variations.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function animeSearch(keyword) {
  const res = await fetch(`https://anime.vidy.st/api/search?keyword=${encodeURIComponent(keyword)}&page=1`, {
    headers: { 'User-Agent': UA, 'Referer': 'https://vidy.st/', Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  if (res.status !== 200) return { status: res.status, body: text.slice(0, 300) };
  try {
    const j = JSON.parse(text);
    const rows = j?.results?.data || [];
    return { status: 200, count: rows.length, rows: rows.slice(0, 5).map((r) => ({ slug: r.slug, title: r.title, sub: r.sub, dub: r.dub, type: r.type })) };
  } catch { return { status: 200, parse: 'non-json', body: text.slice(0, 300) }; }
}

async function anikotoCall(url, label) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Referer': 'https://vidy.st/', Accept: '*/*' },
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    const out = { label, status: res.status, len: text.length };
    if (res.status === 200) {
      try {
        const j = JSON.parse(text);
        const ms = j?.mediaSources || j?.data?.mediaSources || {};
        out.sources = (ms.sources || []).length;
        out.subs = (ms.subtitles || []).length;
        out.episodes = (j?.details?.episodes || []).length;
        out.sample = (ms.sources || []).slice(0, 2).map((s) => ({ quality: s.quality, url: String(s.url || s.file || '').slice(0, 120) }));
        out.subSample = (ms.subtitles || []).slice(0, 3).map((s) => ({ lang: s.lang || s.language || s.label, url: String(s.url || s.file || '').slice(0, 100) }));
        out.rawKeys = Object.keys(j || {});
      } catch { out.parse = 'non-json'; out.body = text.slice(0, 300); }
    } else out.body = text.slice(0, 300);
    return out;
  } catch (e) { return { label, error: String(e.message || e).slice(0, 150) }; }
}

console.log('=== 1. anime.vidy.st search (fresh) ===');
const search = await animeSearch('Jujutsu Kaisen');
console.log(JSON.stringify(search, null, 1).slice(0, 1500));
const rows = search.rows || [];
if (!rows.length) { console.log('SEARCH DEAD — abort'); process.exit(0); }

// site logic: exact title else first row
const key = 'Jujutsu Kaisen';
const exact = rows.find((r) => String(r.title || '').toLowerCase() === key.toLowerCase()) || rows[0];
const providerId = String(exact.slug || '').split('/')[0];
console.log('\nproviderId =', providerId, ' slug =', exact.slug, ` sub=${exact.sub} dub=${exact.dub} type=${exact.type}`);
console.log('ALL search row keys:', JSON.stringify(Object.keys(exact)));

await sleep(800);
console.log('\n=== 2. anikoto/sources-id variations (episodeId=1) ===');
const variants = [
  ['baseline', `https://api.wecollege.net/anikoto/sources-id?providerId=${encodeURIComponent(providerId)}&episodeId=1&dub=false`],
  ['dub=true', `https://api.wecollege.net/anikoto/sources-id?providerId=${encodeURIComponent(providerId)}&episodeId=1&dub=true`],
  ['full-slug', `https://api.wecollege.net/anikoto/sources-id?providerId=${encodeURIComponent(exact.slug)}&episodeId=1&dub=false`],
  ['no-dub-param', `https://api.wecollege.net/anikoto/sources-id?providerId=${encodeURIComponent(providerId)}&episodeId=1`],
  ['ep-as-string-01', `https://api.wecollege.net/anikoto/sources-id?providerId=${encodeURIComponent(providerId)}&episodeId=01&dub=false`],
];
for (const [label, url] of variants) {
  console.log(JSON.stringify(await anikotoCall(url, label)).slice(0, 700));
  await sleep(900);
}

console.log('\n=== 3. other anikoto API paths on wecollege ===');
const paths = [
  `/anikoto/details?providerId=${encodeURIComponent(providerId)}`,
  `/anikoto/episodes?providerId=${encodeURIComponent(providerId)}`,
  `/anikoto/sources?providerId=${encodeURIComponent(providerId)}&episodeId=1&dub=false`,
];
for (const p of paths) {
  console.log(JSON.stringify(await anikotoCall(`https://api.wecollege.net${p}`, p)).slice(0, 500));
  await sleep(900);
}
console.log('\nDONE');
