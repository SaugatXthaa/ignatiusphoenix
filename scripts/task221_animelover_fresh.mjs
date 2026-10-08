// Task 221: fresh-mint → immediate play simulation for animelover tsuki
const BASE = 'https://animelover.site';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const AL_ID = 154587; // Frieren

async function apiGet(path) {
  const { gotScraping } = await import('got-scraping');
  const r = await gotScraping({
    url: BASE + path,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, Accept: 'application/json', Referer: BASE + '/home' },
    throwHttpErrors: false,
    timeout: { request: 20000 },
  });
  try { return { status: r.statusCode, body: JSON.parse(String(r.body)) }; } catch { return { status: r.statusCode, body: null }; }
}

const t0 = Date.now();
const check = await apiGet(`/api/stream/check/${AL_ID}/1`);
console.log('check:', check.status, JSON.stringify(check.body).slice(0, 200));

for (const lang of ['sub', 'dub']) {
  const s = await apiGet(`/api/stream/tsuki/${AL_ID}/${lang}/1`);
  console.log(`\ntsuki ${lang}: status=${s.status} type=${s.body?.type} subs=${(s.body?.subtitles || []).length}`);
  if (!s.body?.url) continue;
  const url = s.body.url;
  console.log('  url host:', url.slice(0, 80));
  const subs = (s.body.subtitles || []).map(x => x.label || x.lang);
  console.log('  sub langs:', subs.join(', '));
  // immediate fetch — fresh token, real play window
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: BASE + '/', Origin: BASE }, signal: AbortSignal.timeout(20000) });
    const body = await r.text();
    console.log(`  immediate fetch: ${r.status} m3u8=${body.includes('#EXTM3U')} len=${body.length}`);
    if (body.includes('#EXTM3U')) {
      const res = [...body.matchAll(/RESOLUTION=(\d+x\d+)/g)].map(m => m[1]);
      console.log('  resolutions:', res.join(', ') || 'master-only');
      // grab a variant/segment and fetch it too
      const child = body.split('\n').filter(l => l && !l.startsWith('#'))[0];
      if (child) {
        const cu = child.startsWith('http') ? child : new URL(child, url).href;
        const r2 = await fetch(cu, { headers: { 'User-Agent': UA, Referer: BASE + '/', Origin: BASE }, signal: AbortSignal.timeout(20000) });
        const b2 = await r2.text();
        console.log(`  child fetch: ${r2.status} m3u8=${b2.includes('#EXTM3U')} len=${b2.length}`);
        const seg = b2.split('\n').filter(l => l && !l.startsWith('#'))[0];
        if (seg) {
          const su = seg.startsWith('http') ? seg : new URL(seg, cu).href;
          const r3 = await fetch(su, { headers: { 'User-Agent': UA, Referer: BASE + '/', Origin: BASE }, signal: AbortSignal.timeout(20000) });
          const ab = await r3.arrayBuffer();
          console.log(`  segment fetch: ${r3.status} bytes=${ab.byteLength}`);
        }
      }
    }
  } catch (e) { console.log('  fetch ERR', e.message.slice(0, 80)); }
}

// also gigi (mp4) fresh
const g = await apiGet(`/api/stream/gigi/${AL_ID}/sub/1`);
console.log('\ngigi sub:', g.status, 'type=' + g.body?.type, 'url=' + (g.body?.url || '').slice(0, 80));
if (g.body?.url) {
  try {
    const r = await fetch(g.body.url, { headers: { 'User-Agent': UA, Referer: BASE + '/' }, signal: AbortSignal.timeout(25000) });
    console.log('  immediate fetch:', r.status, 'ct=' + (r.headers.get('content-type') || ''), 'len-hdr=' + (r.headers.get('content-length') || '?'));
  } catch (e) { console.log('  fetch ERR', e.message.slice(0, 80)); }
}

console.log('\nelapsed:', ((Date.now() - t0) / 1000).toFixed(1) + 's');
