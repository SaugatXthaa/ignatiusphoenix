// Task 287 — decisive prod-vantage tests for Atlantic play-time failure:
// A) fresh cards → /proxy fetch timing (stash hit vs miss) ×2
// B) raw master URL from prod with atlantic.st vs movy.sx headers
// C) prod-vantage helios mode check (direct vs q-mode)
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const TMDB = process.argv[2] || '27205';
const TYPE = process.argv[3] || 'movie';

const t0 = Date.now();
const j = await (await fetch(`${PROD}/debug/source/atlantic?type=${TYPE}&id=tmdb:${TMDB}`)).json();
console.log(`cards=${j.count} resolve=${Date.now() - t0}ms`);
if (!j.count) { console.log((j.logs || []).join('\n')); process.exit(1); }
(j.logs || []).forEach(l => console.log('  log:', l));

const card = j.results[0];
const rawUrl = decodeURIComponent(card.url.split('url=')[1].split('&')[0]);
console.log('\ncard.title:', card.meta?.title);
console.log('raw master:', rawUrl.slice(0, 110));

// A) proxy timing — hit 1 and hit 2
for (const hit of [1, 2]) {
  const t = Date.now();
  const r = await fetch(card.url, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'manual' });
  const body = await r.text();
  console.log(`proxy hit#${hit}: status=${r.status} loc=${(r.headers.get('location') || '').slice(0, 80)} len=${body.length} ms=${Date.now() - t} body=${body.slice(0, 60).replace(/\n/g, ' ')}`);
}

// B) rawfetch the master from prod with different referer families
const hdrSets = [
  ['atlantic.st', 'https://atlantic.st', 'https://atlantic.st/'],
  ['movy.sx', 'https://www.movy.sx', 'https://www.movy.sx/'],
  ['none', '', ''],
];
for (const [label, origin, referer] of hdrSets) {
  const q = new URLSearchParams({ url: rawUrl });
  if (origin) { q.set('origin', origin); q.set('referer', referer); }
  const t = Date.now();
  const r = await fetch(`${PROD}/debug/rawfetch?${q}&maxbytes=4096`);
  const b = await r.json();
  const head = String(b.body || '').slice(0, 60).replace(/\n/g, '|');
  console.log(`rawfetch[${label}]: status=${b.status} ct=${(b.contentType || '').slice(0, 40)} ms=${b.ms ?? Date.now() - t} head=${head}`);
}

// C) helios from prod vantage
const hq = TYPE === 'movie' ? `tmdbId=${TMDB}&type=movie` : `tmdbId=${TMDB}&type=tv&seasonId=1&episodeId=1`;
const r = await fetch(`${PROD}/debug/rawfetch?url=${encodeURIComponent(`https://stream.hls.lol/helios?${hq}`)}&origin=https%3A%2F%2Fatlantic.st&referer=https%3A%2F%2Fatlantic.st%2F&maxbytes=8192`);
const hb = await r.json();
console.log('\nhelios from prod:', hb.status, 'len:', (hb.body || '').length);
try {
  const hj = JSON.parse(hb.body);
  const names = Object.keys(hj.sources || {});
  console.log('helios sources:', names.join(','));
  for (const n of names) {
    const u = hj.sources[n]?.url || '';
    console.log(`  ${n}: ${u.startsWith('hl_') ? 'hl_payload' : u.slice(0, 90)}`);
  }
} catch (e) { console.log('helios body:', (hb.body || '').slice(0, 300)); }
