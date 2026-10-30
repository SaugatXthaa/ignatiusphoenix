// Task 150 — Animo /p master gate matrix (measured, no guessing).
// The prod debug route mints masters that PASS ship-time validation from
// prod's egress (got-scraping, Chrome TLS) — but a plain curl of the SAME
// minted master from this sandbox got 400 "Missing url" (11B, CF worker).
// Task 140 measured curl+Referer → 200 on the OLD worker; the worker may
// have tightened (adversarial rotation class). Decisive matrix, all from
// THIS egress:
//   A. full chain via got-scraping (Chrome TLS): embed → token → getSources
//      → master fetch  (this is the ship-time-validation fingerprint)
//   B. master re-fetch via got-scraping (single-use test: does the SECOND
//      got-scraping fetch — i.e. the player-equivalent — still 200?)
//   C. same fresh master via curl (libcurl = Stremio player fingerprint,
//      Referer + truncated UA) — does the Task 140 curl contract still hold?
//   D. curl with Sec-Fetch headers added (closer to the player's fetch shape)
// Interpretation:
//   A200+B200 → master reusable, Chrome-TLS OK; C400 = worker now blocks
//   libcurl → DEVICE PLAYBREAK RISK (Stremio fetches with curl family).
//   A200+B400 → single-use tokens → same device risk, worse.
//   A400 → this egress is gate-blocked entirely (prod still validates fine).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { httpGet } = require('../src/nuvio/got_scraping_helper.cjs');

const CDN = 'https://cdn.4animo.xyz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

async function gsGet(url, headers, timeoutMs = 20000) {
  const { gotScraping } = await import('got-scraping');
  const res = await gotScraping.get(url, { headers, timeout: { request: timeoutMs }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
  return { status: res.statusCode, text: res.body.toString() };
}

// newest Frieren episode embed (E1) — same target the confirm script saw
const EP_EMBED_ID = 4439; // measured on prod debug Referer: embed/a-1/4439/sub
const embedUrl = `${CDN}/embed/a-1/${EP_EMBED_ID}/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1`;

console.log('A. chain via got-scraping (Chrome TLS)…');
const emb = await gsGet(embedUrl, { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.7' });
console.log(`   embed: ${emb.status} (${emb.text.length}B)`);
const tm = emb.text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
if (!tm) { console.log('   NO TOKEN in embed page — chain dead from this egress'); process.exit(1); }
console.log(`   token: ${tm[1].slice(0, 24)}…`);

const reqH = { 'User-Agent': UA, Accept: '*/*', Referer: embedUrl, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' };
const src = await gsGet(`${CDN}/stream/getSources?t=${tm[1]}`, reqH);
console.log(`   getSources: ${src.status} ${src.text.includes('invalid token') ? '(invalid token)' : `(${src.text.length}B)`}`);
let masterPath = null;
try { masterPath = JSON.parse(src.text)?.sources?.[0]?.file; } catch {}
if (!masterPath) { console.log('   NO master file in sources — chain dead'); process.exit(1); }
const masterUrl = masterPath.startsWith('http') ? masterPath : `${CDN}${masterPath}`;
console.log(`   master: ${masterUrl.slice(0, 80)}…`);

const m1 = await gsGet(masterUrl, reqH);
const m1ok = m1.status === 200 && m1.text.trim().startsWith('#EXTM3U');
console.log(`   A. master via got-scraping: ${m1.status} m3u8=${m1ok} (${m1.text.length}B)`);

console.log('B. re-fetch via got-scraping (single-use test)…');
const m2 = await gsGet(masterUrl, reqH);
const m2ok = m2.status === 200 && m2.text.trim().startsWith('#EXTM3U');
console.log(`   B. second got-scraping fetch: ${m2.status} m3u8=${m2ok} ${m2.status !== 200 ? m2.text.slice(0, 60) : ''}`);

console.log('C. same master via curl (libcurl, Referer + short UA)…');
const curlIt = (extra) => {
  try {
    const out = execFileSync('curl', ['-s', '-o', '-', '-w', '\n__CODE__%{http_code}', '-m', '20', '-H', `Referer: ${embedUrl}`, '-A', SHORT_UA, ...extra, masterUrl], { encoding: 'utf8' });
    const lines = out.split('\n');
    const code = Number(lines.pop().replace('__CODE__', ''));
    return { code, body: lines.join('\n') };
  } catch (e) { return { code: 0, body: String(e.message).slice(0, 80) }; }
};
const c1 = curlIt([]);
console.log(`   C. plain curl: ${c1.code} ${c1.code !== 200 ? `body=${c1.body.slice(0, 40)}` : `m3u8=${c1.body.startsWith('#EXTM3U')}`}`);
const c2 = curlIt(['-H', 'Sec-Fetch-Site: same-origin', '-H', 'Sec-Fetch-Mode: cors', '-H', 'Sec-Fetch-Dest: empty', '-H', 'Accept: */*']);
console.log(`   D. curl + Sec-Fetch: ${c2.code} ${c2.code !== 200 ? `body=${c2.body.slice(0, 40)}` : `m3u8=${c2.body.startsWith('#EXTM3U')}`}`);

console.log('\n=== VERDICT ===');
if (m1ok && m2ok && c1.code === 200) console.log('Gate OPEN for all fingerprints — playback healthy on device.');
else if (m1ok && m2ok && c1.code !== 200) console.log('Gate is CHROME-TLS-ONLY now: libcurl 400s → DEVICE PLAYBREAK RISK for curl-family players (Task 140 curl contract no longer holds). Cards still ship; player-side needs re-check on a real device.');
else if (m1ok && !m2ok) console.log('SINGLE-USE masters: validation consumes the token → device refetch breaks.');
else console.log('This egress is gate-blocked for the full chain (prod egress still validates — cards ship from prod).');
