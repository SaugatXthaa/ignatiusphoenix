// Task 622 — LANE 3 asiantv root-cause probe (research-only).
//
// src/source/AsianTV.js chain (as coded):
//   1. GET https://asiantv1.lol/api/movies?search={q}&limit=20
//      → {total, movies:[{id,title,englishTitle,originalTitle,year,type,episodes:[{id,name}]}]}
//   2. GET /api/movies/{id} → {movie:{…episodes[]}}
//   3. GET /api/episodes/{episodeId} → {episode:{servers:[{langId,langName,eId}]}}
//   4. GET /api/ep/{eId} → [{name,videourl,videotype}]
//   5. drive.asiantv1.lol/img/<hash>/master.m3u8 → validate #EXTM3U + STREAM-INF
// Probe every rung live. Sequential, polite, desktop + mobile UA.
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const BASE = 'https://asiantv1.lol';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function get(pathOrUrl, { ua = DESKTOP, timeoutMs = 15000, headers = {} } = {}) {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${BASE}${pathOrUrl}`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': ua, Accept: 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.5', Referer: `${BASE}/`, ...headers },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text().catch(() => '');
    return { status: res.status, ct: res.headers.get('content-type'), loc: res.url, text, full: text };
  } catch (e) {
    return { status: 0, error: String(e?.cause?.code || e?.message || e).slice(0, 160) };
  }
}

console.log('════ ASIANTV LANE PROBE (Task 622) ════\n');

// STEP 1 — search rung for a popular kdrama, desktop + mobile UA
console.log('── STEP 1: /api/movies?search= (desktop then mobile UA) ──');
let movies = null;
for (const [label, ua] of [['desktop', DESKTOP], ['mobile', MOBILE]]) {
  const r = await get('/api/movies?search=Queen%20of%20Tears&limit=20', { ua });
  console.log(`[${label}] GET /api/movies?search=Queen of Tears → ${r.status} ct=${r.ct}${r.error ? ` ERR ${r.error}` : ''}`);
  if (r.status === 200) {
    try {
      const j = JSON.parse(r.full);
      movies = j;
      console.log(`   json: total=${j.total} movies=${(j.movies || []).length}`);
      (j.movies || []).slice(0, 4).forEach(m => console.log(`   - id=${m.id} type=${m.type} year=${m.year} title="${m.title}" eng="${m.englishTitle}" eps=${(m.episodes || []).length}`));
      break;
    } catch { console.log('   200 NON-JSON body head:', r.text.slice(0, 300).replace(/\s+/g, ' ')); }
  } else {
    console.log('   body head:', r.text.slice(0, 300).replace(/\s+/g, ' '));
  }
  await sleep(2500);
}
if (!movies || !Array.isArray(movies.movies)) {
  console.log('\nsearch rung failed → mapping the CURRENT site structure…');
}

// STEP 2 — fallback discovery: what does the homepage load, where is the API?
console.log('\n── STEP 2: homepage + SPA bundle API discovery ──');
const home = await get('/', { headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
console.log(`GET / → ${home.status} ct=${home.ct} bytes=${home.full.length}`);
const scripts = [...new Set((home.full.match(/(?:src=")([^"]+\.js[^"]*)"/g) || []).map(s => s.slice(6, -1)))];
console.log('script tags:', scripts.slice(0, 10));
const inlineApi = [...new Set((home.full.match(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}\/api[a-zA-Z0-9\/._-]*/gi) || []).concat(home.full.match(/["']\/api\/[a-zA-Z0-9\/._-]+["']/g) || []))];
console.log('api refs in HTML:', inlineApi.slice(0, 10));
await sleep(2500);

const candidates = [];
for (const s of scripts.slice(0, 6)) {
  const u = s.startsWith('http') ? s : `${BASE}${s.startsWith('/') ? '' : '/'}${s}`;
  const r = await get(u, { headers: { Accept: '*/*' }, timeoutMs: 20000 });
  if (r.status !== 200) { console.log(`GET ${u} → ${r.status}`); continue; }
  const hits = [...new Set([
    ...(r.full.match(/https?:\/\/[a-zA-Z0-9.-]+\.[a-z]{2,}[^"'\s`)]*api[a-zA-Z0-9\/._-]*/gi) || []),
    ...(r.full.match(/["'`](\/api\/[a-zA-Z0-9\/._-]+)["'`]/g) || []),
    ...(r.full.match(/["'`]https?:\/\/[a-zA-Z0-9.-]+\/(?:v1|v2|api)[a-zA-Z0-9\/._-]*["'`]/g) || []),
  ])];
  console.log(`GET ${u} → ${r.status} (${r.full.length}b) api refs: ${hits.slice(0, 12).join(' , ') || 'NONE'}`);
  if (hits.length) candidates.push(...hits);
  await sleep(2500);
}
console.log('\nALL discovered api refs:', [...new Set(candidates)].slice(0, 20));

// STEP 3 — if the old search DID answer, walk the rest of the chain
if (movies && Array.isArray(movies.movies) && movies.movies.length) {
  console.log('\n── STEP 3: chain walk on the first match ──');
  const m = movies.movies[0];
  const d = await get(`/api/movies/${m.id}`);
  console.log(`GET /api/movies/${m.id} → ${d.status} ${(d.text || '').slice(0, 200).replace(/\s+/g, ' ')}`);
  await sleep(2500);
  try {
    const dj = JSON.parse(d.full);
    const mv = dj.movie || dj;
    const eps = Array.isArray(mv.episodes) ? mv.episodes : [];
    console.log(`   movie type=${mv.type} country=${mv.country} episodes=${eps.length} first=${JSON.stringify(eps[0])}`);
    if (eps.length) {
      const e = await get(`/api/episodes/${eps[0].id}`);
      console.log(`GET /api/episodes/${eps[0].id} → ${e.status} ${(e.text || '').slice(0, 200).replace(/\s+/g, ' ')}`);
      await sleep(2500);
      const ej = JSON.parse(e.full);
      const servers = ej?.episode?.servers || [];
      console.log(`   servers: ${JSON.stringify(servers).slice(0, 220)}`);
      if (servers.length) {
        const ep = await get(`/api/ep/${servers[0].eId}`);
        console.log(`GET /api/ep/${servers[0].eId} → ${ep.status} ${(ep.text || '').slice(0, 300).replace(/\s+/g, ' ')}`);
        await sleep(2500);
        try {
          const mirrors = JSON.parse(ep.full);
          for (const mi of (Array.isArray(mirrors) ? mirrors : []).slice(0, 6)) {
            console.log(`   mirror: name=${mi.name} type=${mi.videotype} url=${String(mi.videourl || '').slice(0, 110)}`);
          }
        } catch { console.log('   mirrors not json'); }
      }
    }
  } catch (e) { console.log('chain walk parse fail:', String(e?.message || e).slice(0, 120)); }
}

// STEP 4 — drive host liveness (mirror step) regardless
console.log('\n── STEP 4: drive.asiantv1.lol liveness ──');
const dr = await get('https://drive.asiantv1.lol/', { headers: { Accept: 'text/html,*/*' } });
console.log(`GET https://drive.asiantv1.lol/ → ${dr.status} ct=${dr.ct} ${(dr.text || '').slice(0, 120).replace(/\s+/g, ' ')}${dr.error ? ` ERR ${dr.error}` : ''}`);

console.log('\n════ done ════');
process.exit(0);
