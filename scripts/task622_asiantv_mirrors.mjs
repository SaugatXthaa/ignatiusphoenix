// Task 622 — asiantv follow-up: full mirror shapes + the exact classify/regex
// decisions AsianTV.js makes, run live against real mirrors.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { gotScraping } = await import('got-scraping');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const BASE = 'https://asiantv1.lol';
const DRIVE_HOST = 'drive.asiantv1.lol';

async function get(url, { timeoutMs = 15000, accept = '*/*' } = {}) {
  try {
    const res = await gotScraping(url, {
      headers: { 'user-agent': UA, Accept: accept, Referer: `${BASE}/` },
      timeout: { request: timeoutMs }, throwHttpErrors: false, followRedirect: true,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
    });
    return { status: res.statusCode, ct: res.headers['content-type'], text: String(res.body || ''), url: res.url };
  } catch (e) {
    return { status: 0, error: String(e?.cause?.code || e?.message || e).slice(0, 160) };
  }
}

// ── the lane's own classifier, byte-verbatim from src/source/AsianTV.js ──
function classifyMirror(mirror) {
  const raw = String((mirror && mirror.videourl) || '').trim();
  if (!raw) return { kind: 'dead' };
  let url;
  try { url = new URL(raw); } catch { return { kind: 'dead' }; }
  if (url.hostname === DRIVE_HOST) {
    if (/^\/img\/[a-f0-9]+\/hdplay\.m3u8$/.test(url.pathname)) return { kind: 'direct' };
    if (/^\/drive\/[A-Za-z0-9=_-]+\.html$/.test(url.pathname)) return { kind: 'page' };
    return { kind: 'dead' };
  }
  return { kind: 'dead' };
}
function resolvePageRegex(text) {
  const m = text.match(/\/img\/([a-f0-9]+)\/(master|hdplay)\.m3u8[^"'\\]*/);
  return m ? m[0] : null;
}

console.log('── fetch real mirrors for Queen of Tears E16 eId=407853 ──');
const ep = await get(`${BASE}/api/ep/407853`, { accept: 'application/json' });
const mirrors = JSON.parse(ep.text);
console.log(`mirrors: ${mirrors.length}`);
for (const m of mirrors) {
  const c = classifyMirror(m);
  console.log(`\nname=${m.name} videotype=${m.videotype} → classifier=${c.kind}`);
  console.log(`  full videourl: ${m.videourl}`);
}
await sleep(2500);

console.log('\n── probe each mirror family live ──');
const imgMirror = mirrors.find(m => classifyMirror(m).kind === 'direct');
const pageMirror = mirrors.find(m => classifyMirror(m).kind === 'page');
const imgRaw = (imgMirror || {}).videourl || (mirrors.find(m => String(m.videourl || '').includes('/img/')) || {}).videourl || '';

// what pathname does the img family ACTUALLY carry now?
if (imgRaw) {
  const u = new URL(imgRaw);
  console.log(`img-family pathname: "${u.pathname}"`);
  console.log(`  matches old hdplay regex /^\\/img\\/[a-f0-9]+\\/hdplay\\.m3u8$/ :`, /^\/img\/[a-f0-9]+\/hdplay\.m3u8$/.test(u.pathname));
  console.log(`  matches old drive-page regex :`, /^\/drive\/[A-Za-z0-9=_-]+\.html$/.test(u.pathname));
  // probe the exact URL and the reconstructed hdplay/master variants
  const r1 = await get(imgRaw);
  console.log(`GET img url → ${r1.status} ct=${r1.ct} head=${r1.text.slice(0, 100).replace(/\s+/g, ' ')}`);
  await sleep(2500);
  const hash = u.pathname.split('/')[2];
  for (const suffix of ['hdplay.m3u8', 'master.m3u8']) {
    const t = await get(`https://drive.asiantv1.lol/img/${hash}/${suffix}`);
    console.log(`GET /img/${hash.slice(0, 12)}…/${suffix} → ${t.status} ct=${t.ct} starts EXTMLU=${t.text.startsWith('#EXTM3U')} head=${t.text.slice(0, 90).replace(/\s+/g, ' ')}`);
    await sleep(2500);
  }
}

// the drive wrapper page: does it still reference /img/<hash>/master.m3u8?
if (pageMirror) {
  const p = await get(pageMirror.videourl, { accept: 'text/html,*/*' });
  const found = resolvePageRegex(p.text);
  console.log(`\nGET drive wrapper page → ${p.status} (${p.text.length}b) /img/<hash>/(master|hdplay).m3u8 ref: ${found || 'NOT FOUND'}`);
  if (!found) {
    // what DOES the page reference?
    const refs = [...new Set((p.text.match(/["'`](\/[^"'\s]{4,90})["'`]/g) || []).slice(0, 20))];
    console.log('page path refs (sample):', refs.join(' | '));
    const m3u8 = [...new Set((p.text.match(/[^"'\s`]*\.m3u8[^"'\s`]*/g) || []))];
    console.log('page m3u8 refs:', m3u8.slice(0, 10).join(' | ') || 'NONE');
  }
}
process.exit(0);
