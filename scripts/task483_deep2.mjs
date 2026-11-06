// Task 483 deep-2: (1) anisnatch bundle grep for the CURRENT search contract;
// (2) animelover retry with diagnostics + cookie warm-up matrix; (3) also
// confirm anisnatch mirrors exist (mirrorCandidates) as a fallback lead.
// Run from repo root: node scripts/task483_deep2.mjs
import { gotScraping } from 'got-scraping';

const UA131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = (s, n = 150) => String(s).slice(0, n).replace(/\s+/g, ' ');

// ---------- 1. anisnatch bundles: find the real search contract ----------
console.log('===== anisnatch bundle grep =====');
for (const path of ['/assets/script/ajax.min.js?v1.4.7', '/assets/script/init.min.js?v1.4.7']) {
  try {
    const r = await gotScraping({ url: 'https://anisnatch.top' + path, headers: { 'User-Agent': UA131 }, throwHttpErrors: false, timeout: { request: 15000 } });
    const js = String(r.body || '');
    console.log(`\n-- ${path} -> ${r.statusCode} ${js.length}B`);
    const urls = [...new Set((js.match(/https?:\/\/[^"'\s\\)]{6,80}/g) || []))].slice(0, 12);
    console.log('   absolute urls:', urls.join(' ; ').slice(0, 400) || '(none)');
    for (const pat of ['search', 'api', 'fetch(', 'XMLHttp', 'action=', 'encrypt', 'pako', 'token', 'POST', 'getStream', 'video/']) {
      let i = -1, hits = 0;
      while ((i = js.indexOf(pat, i + 1)) >= 0 && hits < 3) {
        console.log(`   [${pat}] ...${g(js.slice(Math.max(0, i - 60), i + 110))}...`);
        hits++;
      }
      if (!hits) console.log(`   [${pat}] (none)`);
    }
  } catch (e) { console.log(`   ${path} ERR ${String(e).slice(0, 70)}`); }
}

// ---------- 2. animelover matrix with diagnostics ----------
console.log('\n===== animelover matrix =====');
let alId = null;
for (const attempt of [1, 2]) {
  try {
    const r = await fetch('https://graphql.anilist.co', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': UA131 },
      body: JSON.stringify({ query: 'query ($s:String){Page(perPage:3){media(search:$s,type:ANIME,format_in:[TV,ONA]){id format title{romaji}}}}', variables: { s: 'Solo Leveling' } }),
      signal: AbortSignal.timeout(15000),
    });
    const txt = await r.text();
    console.log(`anilist try${attempt}: ${r.status} ${g(txt, 200)}`);
    const media = JSON.parse(txt)?.data?.Page?.media || [];
    const hit = media.find(m => m.format === 'TV') || media[0];
    if (hit?.id) { alId = hit.id; break; }
  } catch (e) { console.log(`anilist try${attempt} ERR ${String(e).slice(0, 70)}`); }
  await new Promise(r => setTimeout(r, 3000));
}
if (alId) {
  for (const base of ['https://animelover.site', 'https://animelover.in']) {
    // warm-up: GET / first, capture set-cookie, pass through
    let cookie = '';
    try {
      const w = await gotScraping({ url: base + '/', headers: { 'User-Agent': UA131 }, throwHttpErrors: false, timeout: { request: 15000 } });
      const sc = w.headers['set-cookie'] || w.headers['set-cookie'] || [];
      cookie = (Array.isArray(sc) ? sc : [sc]).map(c => String(c).split(';')[0]).join('; ');
      console.log(`${base} warmup / -> ${w.statusCode} cookie=${cookie.slice(0, 80) || '(none)'}`);
    } catch (e) { console.log(`${base} warmup ERR ${String(e).slice(0, 60)}`); }
    const url = `${base}/api/stream/check/${alId}/1`;
    for (const [tag, headers] of [
      ['got adapter-shape      ', { 'User-Agent': UA131, 'Accept': 'application/json', 'Referer': base + '/home' }],
      ['got +warmup-cookie     ', { 'User-Agent': UA131, 'Accept': 'application/json', 'Referer': base + '/home', ...(cookie ? { Cookie: cookie } : {}) }],
    ]) {
      try {
        const r = await gotScraping({ url, headers, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 15000 } });
        console.log(`${base} ${tag}: ${r.statusCode} head: ${g(r.body, 160)}`);
      } catch (e) { console.log(`${base} ${tag}: ERR ${String(e).slice(0, 70)}`); }
    }
  }
}
