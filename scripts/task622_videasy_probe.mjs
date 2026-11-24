// Task 622 — LANE 2 videasy root-cause probe (research-only).
//
// src/source/VidEasy.js does NOT dial player.videasy.net itself — it rides
// src/nuvio/filmu.cjs getVideasyStreams():
//   GET https://showbox.filmu.in/scrape/Videasy/{movie|tv}/{imdbId|tmdb{id}}
//       ?tmdbId=&title=&year=[&season=&episode=]
//       headers: x-api-key <filmu bundle constant>, Referer https://embed.filmu.in/
//   expects { name:"Videasy", sources:[{name,url,quality,type,headers}] }
// This probe reproduces that call AND maps the videasy player's own migration
// (player.videasy.net → player.videasy.to) for comparison. Sequential, polite.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const KEY = 'c2bee5b74986ab27aa92f3056f1b1732775e7b12022cab6b5267ad26bc9f65f1'; // filmu.cjs SHOWBOX_KEY
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function get(url, { ua = UA, timeoutMs = 15000, follow = false, headers = {} } = {}) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': ua, Accept: 'application/json, text/plain, */*', ...headers },
      redirect: follow ? 'follow' : 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text().catch(() => '');
    return { status: res.status, location: res.headers.get('location'), ct: res.headers.get('content-type'), text: text.slice(0, 800), full: text };
  } catch (e) {
    return { status: 0, error: String(e?.cause?.code || e?.message || e).slice(0, 200) };
  }
}

console.log('════ VIDEASY LANE PROBE (Task 622) ════\n');

// STEP 1 — player.videasy.net raw redirect behavior (the task premise)
console.log('── STEP 1: player.videasy.net / player.videasy.to player pages ──');
for (const u of ['https://player.videasy.net/movie/872585', 'https://player.videasy.to/movie/872585']) {
  const r = await get(u, { follow: false });
  console.log(`GET ${u} → ${r.status}${r.location ? ` → ${r.location}` : ''}${r.error ? ` ERR ${r.error}` : ''}`);
  await sleep(2000);
}

// STEP 2 — the endpoint the lane ACTUALLY dials: filmu showbox scrape pool
console.log('\n── STEP 2: showbox.filmu.in/scrape/Videasy (the lane\'s real upstream) ──');
const CALLS = [
  ['movie tmdb-slug (what the lane sends: VidEasy.js passes no imdbId → slug=tmdb872585)',
   'https://showbox.filmu.in/scrape/Videasy/movie/tmdb872585?tmdbId=872585&title=Oppenheimer&year=2023'],
  ['movie imdb-slug (filmu supports imdb binding; VidEasy.js never sends it)',
   'https://showbox.filmu.in/scrape/Videasy/movie/tt15398776?tmdbId=872585&title=Oppenheimer&year=2023'],
  ['tv tmdb-slug (GoT S1E1)',
   'https://showbox.filmu.in/scrape/Videasy/tv/tmdb1399?tmdbId=1399&title=Game%20of%20Thrones&season=1&episode=1'],
];
for (const [label, u] of CALLS) {
  const r = await get(u, { follow: true, headers: { 'x-api-key': KEY, Referer: 'https://embed.filmu.in/' }, timeoutMs: 25000 });
  console.log(`\n[${label}]`);
  console.log(`GET ${u}`);
  console.log(`→ ${r.status} ct=${r.ct}${r.error ? ` ERR ${r.error}` : ''}`);
  if (r.status === 200 && r.ct && r.ct.includes('json')) {
    try {
      const j = JSON.parse(r.full);
      const srcs = Array.isArray(j.sources) ? j.sources : [];
      console.log(`   json keys: ${Object.keys(j).join(',')} | name=${j.name} | sources=${srcs.length}`);
      srcs.slice(0, 4).forEach(s => console.log(`   - ${s.name} | q=${s.quality} | type=${s.type} | url=${String(s.url || '').slice(0, 90)} | hdrs=${s.headers ? JSON.stringify(s.headers).slice(0, 120) : 'none'}`));
    } catch { console.log('   200 non-json body head:', r.text.slice(0, 200)); }
  } else {
    console.log('   body head:', r.text.slice(0, 300).replace(/\s+/g, ' '));
  }
  await sleep(3000);
}

// STEP 3 — without the x-api-key (shape-difference check)
console.log('\n── STEP 3: showbox scrape WITHOUT x-api-key (gate check) ──');
const r3 = await get('https://showbox.filmu.in/scrape/Videasy/movie/tmdb872585?tmdbId=872585&title=Oppenheimer&year=2023', { follow: true, timeoutMs: 20000 });
console.log(`→ ${r3.status} ${r3.text.slice(0, 200).replace(/\s+/g, ' ')}`);
await sleep(2000);

// STEP 4 — is filmu's own bundle still advertising the Videasy backend?
console.log('\n── STEP 4: filmu embed bundle → current videasy backend mapping ──');
const home = await get('https://embed.filmu.in/', { follow: true });
console.log(`GET embed.filmu.in/ → ${home.status}`);
const bundleM = home.full.match(/assets\/servers-[^"']+\.js/);
if (bundleM) {
  const b = await get(`https://embed.filmu.in/${bundleM[0]}`, { follow: true });
  console.log(`GET ${bundleM[0]} → ${b.status} (${b.full.length} bytes)`);
  const hits = b.full.match(/[^"'\s]*videasy[^"'\s]*/gi) || [];
  console.log('videasy refs in bundle:', [...new Set(hits)].slice(0, 8));
  const apiHits = b.full.match(/https?:\/\/[a-z0-9.-]+\.(?:filmu\.in|videasy\.(?:net|to|ws))[a-zA-Z0-9\/._-]*/gi) || [];
  console.log('api urls in bundle:', [...new Set(apiHits)].slice(0, 12));
} else {
  console.log('no servers-*.js bundle reference found in embed HTML');
}

// STEP 5 — the videasy player's own API (what the migrated .to player dials)
console.log('\n── STEP 5: player.videasy.to own API paths (comparison truth) ──');
for (const u of [
  'https://player.videasy.to/api/movie/872585',
  'https://player.videasy.net/api/movie/872585',
]) {
  const r = await get(u, { follow: true });
  console.log(`GET ${u} → ${r.status} ct=${r.ct} ${r.text.slice(0, 220).replace(/\s+/g, ' ')}`);
  await sleep(2000);
}

console.log('\n════ done ════');
process.exit(0);
