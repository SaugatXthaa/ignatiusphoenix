// Task 197 prod verify: pixeldrain bypass on production
// 1. manifest = v1.7.2 (deploy converged)
// 2. configure UI + addon-info endpoints alive (no collateral damage)
// 3. wrapped pixeldrain cards present across titles; ZERO bare pixeldrain
// 4. live ranged fetch through a PROD wrapper → 206 + video/* + EBML magic
// 5. deep seek (100MB) through the prod wrapper → 206 (re-roll/origin fallback)
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => { if (ok) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${extra}`); } };
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const getJson = async (url, timeoutMs = 180000) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  return r.json();
};
const wrapOf = (cardUrl) => {
  try {
    const u = new URL(cardUrl);
    if (u.pathname !== '/range-proxy') return null;
    const inner = u.searchParams.get('url');
    if (!inner || new URL(inner).hostname !== 'cdn.pixeldrain.eu.cc') return null;
    return { inner, fallback: u.searchParams.get('fallback') || '' };
  } catch { return null; }
};
const bareCount = (cards) => cards.filter(s => {
  try { return /(^|\.)pixeldrain\.(com|dev|net)$|^pixeldra\.in$/i.test(new URL(s.url).hostname); } catch { return false; }
}).length;

// 1. deploy convergence
let manifest = null;
for (let i = 0; i < 40; i++) {
  try {
    manifest = await getJson(`${BASE}/manifest.json`, 30000);
    if (manifest.version === '1.7.2') break;
  } catch {}
  await wait(15000);
}
t('P1 prod converged on v1.7.2', manifest?.version === '1.7.2', `version=${manifest?.version}`);

// 2. collateral checks
try {
  const info = await getJson(`${BASE}/api/config/addon-info`, 30000);
  t('P2 addon-info alive', typeof info === 'object' && info !== null);
} catch (e) { t('P2 addon-info alive', false, e.message); }
try {
  const r = await fetch(`${BASE}/configure`, { signal: AbortSignal.timeout(30000) });
  const html = await r.text();
  t('P2 configure page 200 html', r.status === 200 && /<html/i.test(html), `status=${r.status}`);
} catch (e) { t('P2 configure page 200 html', false, e.message); }

// 3. Inception (canonical title) — cold deploy returns partial first waves;
// pixeldrain carriers (cinewave/movieshunt/uhdmovies…) resolve in later waves,
// so retry once after the 5-min stream cache window when the first pass lacks wraps.
let incCards = [];
try {
  incCards = (await getJson(`${BASE}/stream/movie/tt1375666.json`)).streams || [];
  t('P3 Inception resolves with cards', incCards.length > 10, `cards=${incCards.length}`);
  if (!incCards.some(s => wrapOf(s.url))) {
    console.log('   cold-cache pass without pixeldrain carriers — waiting 310s for cache expiry + wave convergence…');
    await wait(310000);
    incCards = (await getJson(`${BASE}/stream/movie/tt1375666.json`)).streams || incCards;
  }
  t('P3 Inception ZERO bare pixeldrain cards', bareCount(incCards) === 0, `bare=${bareCount(incCards)}`);
  const incWrapped = incCards.filter(s => wrapOf(s.url));
  t('P3 Inception pixeldrain cards wrapped', incWrapped.length >= 1, `wrapped=${incWrapped.length} of ${incCards.length}`);
  const withFb = incWrapped.filter(s => (wrapOf(s.url).fallback || '').startsWith('https://pixeldrain.com/api/file/'));
  if (incWrapped.length) t('P3 wrappers carry origin fallback', withFb.length === incWrapped.length, `${withFb.length}/${incWrapped.length}`);
  t('P3 wrapped cards carry no proxyHeaders', incWrapped.every(s => !s.behaviorHints?.proxyHeaders));
  console.log(`   wrapped sources: ${[...new Set(incWrapped.map(s => s._src))].join(',')}`);
} catch (e) { fail++; console.log('FAIL P3 suite error:', e?.message || e); }

// 4+5. live chain through a PROD wrapper (first wrapped card from any class)
try {
  let wurl = incCards.map(s => s.url).find(u => wrapOf(u));
  if (!wurl) {
    const fri = (await getJson(`${BASE}/stream/series/tt22248376:1:1.json`)).streams || [];
    t('P4 Frieren fallback: zero bare pixeldrain', bareCount(fri) === 0, `bare=${bareCount(fri)}`);
    wurl = fri.map(s => s.url).find(u => wrapOf(u));
  }
  t('P4 found a prod wrapped card', !!wurl, wurl || 'none');
  if (wurl) {
    const r = await fetch(wurl, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(120000) });
    const buf = Buffer.from(await r.arrayBuffer());
    const magic = buf.subarray(0, 4).toString('hex');
    t('P4 prod wrapper → 206 video', r.status === 206 && /^video\//i.test(r.headers.get('content-type') || ''), `status=${r.status} ct=${r.headers.get('content-type')}`);
    t('P4 prod wrapper serves real video magic', magic === '1a45dfa3' || magic === '66747970', `magic=${magic} len=${buf.length}`);

    const w2 = new URL(wurl);
    const r2 = await fetch(w2.href, { headers: { Range: 'bytes=100000000-100000999' }, signal: AbortSignal.timeout(120000) });
    let buf2 = Buffer.alloc(0);
    const cl2 = parseInt(r2.headers.get('content-length') || '0', 10) || 0;
    if (cl2 > 0 && cl2 <= 2000) buf2 = Buffer.from(await r2.arrayBuffer());
    else if (r2.body) { const reader = r2.body.getReader(); let n = 0; while (n < 1000) { const { done, value } = await reader.read(); if (done) break; buf2 = Buffer.concat([buf2, value]); n += value.length; if (buf2.length >= 1000) { reader.cancel().catch(() => {}); break; } } }
    t('P5 prod deep seek → 206', r2.status === 206 && buf2.length >= 1000, `status=${r2.status} len=${buf2.length} cr=${r2.headers.get('content-range')}`);
  }
} catch (e) { fail++; console.log('FAIL P4-P5 suite error:', e?.message || e); }

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
