// Task 287 — walk the Atlantic tree from PROD's vantage via /debug/rawfetch:
// fresh card (full=1) → master → child → segment bytes, compared to the sandbox.
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const TMDB = process.argv[2] || '693134'; // Dune 2
const TYPE = process.argv[3] || 'movie';

async function rawfetch(url, origin, referer, range) {
  const q = new URLSearchParams({ url, maxbytes: '65536' });
  if (origin) { q.set('origin', origin); q.set('referer', referer); }
  if (range) q.set('range', range);
  const r = await fetch(`${PROD}/debug/rawfetch?${q}`);
  const j = await r.json();
  return j; // { status, contentType, body(base64?), ... } — check actual shape
}

// 1) fresh cards from prod (untruncated)
const j = await (await fetch(`${PROD}/debug/source/atlantic?type=${TYPE}&id=tmdb:${TMDB}&full=1`)).json();
console.log('prod cards:', j.count);
if (!j.count) { (j.logs || []).slice(-4).forEach(l => console.log(l)); process.exit(1); }

for (const card of j.results) {
  console.log('\n=== PROD CARD:', card.meta?.title, `url(${card.url.length})`);
  const cu = new URL(card.url);
  const raw = cu.searchParams.get('url');
  const origin = cu.searchParams.get('origin') || '';
  const referer = cu.searchParams.get('referer') || '';
  console.log('  raw master:', raw.slice(0, 100));

  // 2) fetch the master from prod vantage (plain fetch like the proxy fallback)
  const m = await rawfetch(raw, origin, referer);
  console.log('  rawfetch master:', m.status, m.contentType, 'len:', (m.body || m.text || '').length, typeof m.body === 'string' ? '' : '(binary?)');
  const masterBody = typeof m.body === 'string' ? m.body : (m.text || '');
  console.log('  head:', String(masterBody).slice(0, 80).replace(/\n/g, '|'));
}
console.log('\n(rawfetch response shape sample):', JSON.stringify(await rawfetch('https://stream.hls.lol/helios?tmdbId=' + TMDB + '&type=' + (TYPE === 'series' ? 'tv' : 'movie'), 'https://atlantic.st', 'https://atlantic.st/')).slice(0, 400));
