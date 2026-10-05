// Task 183b: googleusercontent Range-behavior experiments for the
// moviesdrive-seekable backlog. Goal: find a seekable serving form for the
// same files WITHOUT breaking 4K playback (the historic google-direct 200
// full-body behavior is the guaranteed-playable baseline; any candidate must
// be 206+Content-Range verified before we ever ship it).
import fs from 'fs';

const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 1. get a fresh moviesdrive range-proxy card from prod
const r = await fetch(`${PROD}/stream/movie/tt1375666.json`, { signal: AbortSignal.timeout(60000) });
const j = await r.json();
const md = (j.streams || []).filter(s => (s.url || '').includes('/range-proxy') && /googleusercontent/.test(s.url || ''));
console.log(`moviesdrive range-proxy cards: ${md.length}`);
if (!md.length) process.exit(1);

const inner = new URL(md[0].url).searchParams.get('url');
console.log('inner google url:', inner.slice(0, 140));

// 2. 1KB-capped probe helper
async function probe(label, url, headers = {}) {
  try {
    const rr = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: '*/*', Range: 'bytes=0-1023', ...headers },
      signal: AbortSignal.timeout(10000),
      redirect: 'follow',
    });
    let consumed = 0;
    if (rr.body) {
      const reader = rr.body.getReader();
      try { while (consumed < 1024) { const { done, value } = await reader.read(); if (done) break; consumed += value.length; } } catch {}
      try { await reader.cancel(); } catch {}
    }
    console.log(`[${label}] ${rr.status} ct=${rr.headers.get('content-type')} cr=${(rr.headers.get('content-range') || '-').slice(0, 40)} ar=${rr.headers.get('accept-ranges')} len=${rr.headers.get('content-length')} (${consumed}B)`);
    return rr;
  } catch (e) {
    console.log(`[${label}] ERROR ${(e?.message || String(e)).slice(0, 80)}`);
    return null;
  }
}

// 3. baseline: video-downloads host with Range
await probe('baseline video-downloads Range', inner);

// 4. google's own &range= param (no Range header)
const u = new URL(inner);
u.searchParams.set('range', '0-1023');
await probe('video-downloads &range= param', u.href, { Range: '' });

// 5. does the path/token carry a drive file id we can map to
//    drive.usercontent.google.com/download?id=...&export=download&confirm=t?
//    video-downloads URLs look like:
//    https://video-downloads.googleusercontent.com/<b64-ish token>/video-downloads/<...>
const pathParts = u.pathname.split('/').filter(Boolean);
console.log('path segments:', pathParts.map(p => p.slice(0, 24)).join(' | '));

// 6. try direct fetch of the drive.usercontent download form with the token's
//    file id if the token decodes; many drive chains embed id in the query of
//    the ORIGINAL pre-redirect link. Check the query for an id param.
for (const [k, v] of u.searchParams) console.log(`  query ${k}=${String(v).slice(0, 40)}`);

// 7. alternate host swap experiment: same token path on drive.usercontent
const alt = new URL(inner);
alt.hostname = 'drive.usercontent.google.com';
await probe('host-swap drive.usercontent (raw token)', alt.href);

// 8. also try lh3.googleusercontent.com host swap (legacy files)
const alt2 = new URL(inner);
alt2.hostname = 'lh3.googleusercontent.com';
await probe('host-swap lh3 (raw token)', alt2.href);

// 9. HEAD on video-downloads (does HEAD even work / reveal Accept-Ranges?)
try {
  const hh = await fetch(inner, { method: 'HEAD', headers: { 'User-Agent': UA, Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(10000) });
  console.log(`[HEAD video-downloads] ${hh.status} ar=${hh.headers.get('accept-ranges')} cr=${hh.headers.get('content-range')} len=${hh.headers.get('content-length')}`);
} catch (e) {
  console.log(`[HEAD video-downloads] ERROR ${(e?.message || String(e)).slice(0, 60)}`);
}
