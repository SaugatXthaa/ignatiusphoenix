// Task 622 — LANE 3i probe: what headers does the ravok master.m3u8 fetch need?
// Reproduces animesalt.cjs ravokResolveOnce steps 1-2 live (Frieren S1E1 hash,
// captured from the production lane), then mints FRESH signed master URLs and
// fetches each with a header matrix (bare / UA-only / +Referer variants /
// mobile UA / cookie jar / no-UA). Sequential, 12-15s timeouts.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { assertPublicProbeEntry } = require_('../src/utils/guardedProbe.cjs');

const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const DESKTOP131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANIMESALT = 'https://animesalt.cx/';
const HASH = 'a693585b9a146f10110cc02796e18144'; // Frieren S1E1 (from prod /debug/source capture)
const gs = (await import('got-scraping')).gotScraping;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function req(url, { method = 'GET', body, headers = {}, timeoutMs = 14000 } = {}) {
  const parsed = assertPublicProbeEntry(url);
  try {
    const res = await gs(parsed.href, {
      method, body, headers,
      timeout: { request: timeoutMs },
      throwHttpErrors: false,
      followRedirect: true,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
      https: { rejectUnauthorized: false },
    });
    const setc = res.headers['set-cookie'];
    return {
      status: res.statusCode,
      body: typeof res.body === 'string' ? res.body : String(res.body || ''),
      cookies: Array.isArray(setc) ? setc : (setc ? [setc] : []),
      url: res.url,
    };
  } catch (e) {
    return { status: 0, error: String(e?.code || e?.message || e).slice(0, 110), cookies: [] };
  }
}

// ── step 0: is ravok.buzz alive plain? ──
console.log('══ 0. ravok.buzz plain GET ══');
const r0 = await req('https://ravok.buzz/', { headers: { 'User-Agent': DESKTOP } });
console.log(`  GET https://ravok.buzz/ → ${r0.status} (${r0.body.length}b)${r0.error ? ' ERR:' + r0.error : ''}`);
await sleep(1200);

// ── step 1: embed page (session cookie) — as the code does ──
console.log('══ 1. embed page GET /video/<hash> (Referer animesalt.cx) ══');
const jar = [];
const r1 = await req(`https://ravok.buzz/video/${HASH}`, { headers: { 'User-Agent': DESKTOP131, 'Referer': ANIMESALT, 'Accept': 'text/html,*/*' } });
for (const c of r1.cookies) { const m = /^([^=]+)=([^;]*)/.exec(c); if (m) jar.push(`${m[1]}=${m[2]}`); }
console.log(`  → ${r1.status} (${r1.body.length}b) cookies=[${jar.join('; ')}]${r1.error ? ' ERR:' + r1.error : ''}`);
const srt = (r1.body.match(/playerjsSubtitle[^"']*/g) || []).length;
console.log(`  playerjsSubtitle markers: ${srt}`);
await sleep(1200);

// ── step 2: getVideo POST (XHR + cookie) ×2 mints ──
async function mintVideoSource(tag) {
  const r2 = await req(`https://ravok.buzz/player/index.php?data=${encodeURIComponent(HASH)}&do=getVideo`, {
    method: 'POST',
    headers: {
      'User-Agent': DESKTOP131,
      'Referer': ANIMESALT,
      'X-Requested-With': 'XMLHttpRequest',
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      ...(jar.length ? { Cookie: jar.join('; ') } : {}),
    },
    body: `hash=${encodeURIComponent(HASH)}&r=${encodeURIComponent(ANIMESALT)}`,
  });
  let vs = null, raw = '';
  try { const j = JSON.parse(r2.body); vs = j.videoSource || null; raw = Object.keys(j).join(','); }
  catch { raw = `non-JSON(${r2.body.length}b)`; }
  console.log(`  [${tag}] getVideo → ${r2.status} keys=[${raw.slice(0, 60)}] videoSource=${vs ? 'YES' : 'NO'}${r2.error ? ' ERR:' + r2.error : ''}`);
  return vs;
}
console.log('══ 2. getVideo POST ×3 (fresh signed URLs) ══');
const mints = [];
for (let i = 0; i < 3; i++) {
  const vs = await mintVideoSource(i + 1);
  if (vs) mints.push(vs);
  await sleep(1200);
}
if (!mints.length) { console.log('  no videoSource minted — abort'); process.exit(0); }
console.log(`  minted ${mints.length}: ${mints[0].slice(0, 90)}…`);

// ── step 3: header matrix on master.m3u8 ──
const VARIANTS = [
  ['bare (no headers)', {}],
  ['UA-desktop-155 only (code behavior)', { 'User-Agent': DESKTOP }],
  ['UA-desktop-131 only (provider UA)', { 'User-Agent': DESKTOP131 }],
  ['UA-desktop + Referer animesalt.cx', { 'User-Agent': DESKTOP, 'Referer': ANIMESALT }],
  ['UA-desktop + Referer ravok.buzz', { 'User-Agent': DESKTOP, 'Referer': 'https://ravok.buzz/' }],
  ['UA-mobile only', { 'User-Agent': MOBILE }],
  ['UA-mobile + Referer animesalt.cx', { 'User-Agent': MOBILE, 'Referer': ANIMESALT }],
  ['UA-desktop + Referer + embed-cookie', { 'User-Agent': DESKTOP, 'Referer': ANIMESALT, ...(jar.length ? { Cookie: jar.join('; ') } : {}) }],
  ['no-UA (ffmpeg class) + Referer', { 'Referer': ANIMESALT }],
];
console.log('\n══ 3. master.m3u8 header matrix (each variant = a FRESH signed URL) ══');
let mi = 0;
for (const [label, headers] of VARIANTS) {
  const url = mints[mi % mints.length]; mi++;
  const r = await req(url, { headers, timeoutMs: 12000 });
  const head = r.body.slice(0, 60).replace(/\n/g, '\\n');
  console.log(`  ${label.padEnd(38)} → ${r.status} (${r.body.length}b) ${r.status === 200 ? 'head=' + head : ''}${r.error ? ' ERR:' + r.error : ''}`);
  await sleep(1200);
}

// same-URL repeat: does the FIRST mint survive a second hit with another header set?
console.log('\n══ 3b. same signed URL, second header set (burn/replay check) ══');
const r3b = await req(mints[0], { headers: { 'User-Agent': DESKTOP, 'Referer': ANIMESALT } });
console.log(`  mint#1 + UA+Referer (2nd touch) → ${r3b.status} (${r3b.body.length}b)`);
console.log('\nLANE3I PROBE DONE');
