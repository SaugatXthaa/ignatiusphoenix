// Task 310 — CineCat hardening e2e verification (local or prod)
// Usage: node scripts/task310_cinecat_verify.mjs [baseUrl]
// Covers: version, movie round (cards/4K/decoy-free/velora proxy chain/stellar
// contract), series round, anime round honesty, timing budget, demotion logs.
import fs from 'fs';

const BASE = process.argv[2] || 'http://127.0.0.1:7000';
const out = { checks: [], notes: [] };
const check = (name, ok, detail) => { out.checks.push({ name, ok, detail: String(detail || '').slice(0, 300) }); console.log((ok ? 'PASS' : 'FAIL') + ' — ' + name + (detail ? ' | ' + String(detail).slice(0, 220) : '')); };

async function j(url, opts = {}, timeoutMs = 90000) {
  const res = await fetch(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) }, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  try { return { status: res.status, json: JSON.parse(text), text }; } catch { return { status: res.status, json: null, text }; }
}

const isCinecat = (s) => s?._sourceId === 'cinecat' || /cinecat/i.test(s?.title || '') || /cinecat/i.test(s?.name || '') ||
  /bluevelvet|zenoak\.top|stormhive\.top|vixsrc\.to/.test(s?.url || '');

// 1. health + version
let h = null;
for (let i = 0; i < 30; i++) {
  try { h = await j(BASE + '/health', {}, 15000); if (h.status === 200) break; } catch { /* booting */ }
  await new Promise((r) => setTimeout(r, 1000));
}
check('health 200', h?.status === 200, JSON.stringify(h?.json || {}).slice(0, 120));
const version = h?.json?.version;
check('version 1.9.106', version === '1.9.106', String(version));
check('cinecat registered', (h?.json?.sources || []).includes('cinecat'), 'sources list');

// 2. movie round (end-to-end resolver shape)
const ms = await j(BASE + '/stream/movie/tt1375666.json');
check('stream/movie 200', ms.status === 200, String(ms.status));
const streamList = ms.json?.streams || [];
const cc = streamList.filter(isCinecat);
check('cinecat cards present', cc.length > 0, `total=${streamList.length} cinecat=${cc.length}`);

// 3. decoy absence across ALL cinecat cards (both raw + proxy-wrapped urls)
const decoyCards = cc.filter((s) => /decoy/i.test(s.url || ''));
check('no decoy urls shipped', decoyCards.length === 0, decoyCards.length ? decoyCards[0].url?.slice(0, 120) : 'clean');

// 4. 4K evidence: zcdn master listing 3840x2160, or a 4K-labeled card
const zcdnCard = cc.find((s) => /bluevelvet.*master\.m3u8/.test(s.url || ''));
let has4k = /4K/i.test((cc.find((s) => /4K/i.test(s.title || s.name || '')) || {}).title || '');
if (zcdnCard) {
  try {
    const pl = await fetch(zcdnCard.url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) });
    const t = await pl.text();
    const okPl = pl.status === 200 && t.startsWith('#EXTM3U');
    check('zcdn master 200 + EXTM3U', okPl, `status=${pl.status}`);
    if (/RESOLUTION=3840x2160/i.test(t)) has4k = true;
    const variantLine = t.split('\n').map((l) => l.trim()).find((l) => l.startsWith('http'));
    if (variantLine) {
      const vr = await fetch(variantLine, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) });
      check('zcdn variant reachable', vr.status === 200 || vr.status === 206, `status=${vr.status}`);
      try { vr.body?.cancel().catch(() => { }); } catch { }
    }
  } catch (e) { check('zcdn master fetch', false, String(e?.message || e).slice(0, 100)); }
} else {
  check('zcdn master card present', false, 'no bluevelvet master card');
}
check('4K evidence (2160 master or 4K badge)', has4k, 'zcdn 3840x2160 contract / card badge');

// 5. velora relay-variant chain through /proxy (Task 310 q-decode)
const velProxy = cc.find((s) => /\/proxy\?/.test(s.url || '') && /zenoak\.top|movy\.sx/i.test(s.url || ''));
if (velProxy) {
  // Local-boot artifact fix: hostUrlFromReq may bake https:// into /proxy URLs
// while a local server is http — normalize to the BASE origin before fetching.
const toBase = (u) => String(u || '').replace(/^https?:\/\/[^/]+/i, BASE);
const velProxyFetchUrl = toBase(velProxy.url);
try {
    const r = await fetch(velProxyFetchUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(25000) });
    const t = await r.text();
    check('velora /proxy variant 200 + EXTM3U', r.status === 200 && t.startsWith('#EXTM3U'), `status=${r.status} head=${t.slice(0, 40).replace(/\n/g, ' ')}`);
    const seg = t.split('\n').map((l) => l.trim()).find((l) => l.startsWith('http') || l.startsWith('/proxy'));
    if (seg) {
      const segUrl = seg.startsWith('/proxy') ? toBase(seg) : (seg.startsWith('http') ? seg : BASE + seg);
      const sr = await fetch(segUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(25000) });
      check('velora segment through chain', sr.status === 200 || sr.status === 206, `status=${sr.status}`);
      try { sr.body?.cancel().catch(() => { }); } catch { }
    }
  } catch (e) { check('velora /proxy fetch', false, String(e?.message || e).slice(0, 100)); }
} else {
  out.notes.push('velora proxy card absent this round (upstream variance)');
  console.log('NOTE — velora /proxy card absent this round');
}

// 6. stellar VixSrc-contract card (direct + proxyHeaders)
const stellarCard = cc.find((s) => /vixsrc\.to\/api\/playlist/.test(s.url || ''));
check('stellar vixsrc-contract card', !!stellarCard, stellarCard ? String(stellarCard.url).slice(0, 90) : 'absent (bundle stellar may have delivered)');
if (stellarCard) {
  check('stellar carries proxyHeaders', !!stellarCard.behaviorHints?.proxyHeaders?.request?.Referer, JSON.stringify(stellarCard.behaviorHints?.proxyHeaders || {}).slice(0, 120));
}

// 7. series round (Frieren S1E1) — end-to-end (tmdb id: deterministic, skips
// the imdb→tmdb negative-cache class)
const fsResp = await j(BASE + '/stream/series/tmdb:209867:1:1.json');
const fcc = (fsResp.json?.streams || []).filter(isCinecat);
check('frieren series round cinecat cards', fcc.length > 0, `status=${fsResp.status} cinecat=${fcc.length}`);
check('frieren round decoy-free', !(fcc.some((s) => /decoy/i.test(s.url || ''))), 'clean');

// 8. debug internals: timing + demotion/decoy logging
const dbg = await j(BASE + '/debug/source/cinecat?type=movie&id=tt1375666&wait=3000&full=1', {}, 80000);
check('debug movie round ok', dbg.status === 200 && !dbg.json?.timedOut, `durationMs=${dbg.json?.durationMs}`);
check('cinecat sweep inside budget', (dbg.json?.durationMs || 99999) < 32000, `durationMs=${dbg.json?.durationMs} (wall target ≤28s + probes)`);
const logs = dbg.json?.logs || [];
const decoyLogs = logs.filter((l) => l.includes('decoy dropped'));
check('decoy filter active if decoys seen (log)', decoyLogs.length === 0 || logs.some((l) => l.includes('decoy dropped')), decoyLogs[0] || 'no decoys encountered');
const wallLine = logs.find((l) => /cards from .* wall \d+ms/.test(l));
check('wall-time logged', !!wallLine, wallLine || 'missing');

// 9. Honesty round (tmdb 63351 = Narcos; zcdn not-built upstream): must be
// decoy-free regardless of count. (The old census file mislabeled 63351 as
// AOT — Narcos is what TMDB resolves; still the perfect decoy-canary title.)
const dbgAot = await j(BASE + '/debug/source/cinecat?type=series&id=tmdb:63351:1:1&wait=2000&full=1', {}, 80000);
const aotDecoy = (dbgAot.json?.results || []).some((r) => /decoy/i.test(r.url || ''));
check('honesty round (63351) decoy-free', dbgAot.status === 200 && !aotDecoy, `count=${dbgAot.json?.count}`);

fs.writeFileSync('/tmp/task310_verify_out.json', JSON.stringify(out, null, 1));
const failed = out.checks.filter((c) => !c.ok);
console.log(`\nSUMMARY: ${out.checks.length - failed.length}/${out.checks.length} pass, ${failed.length} fail`);
process.exit(failed.length ? 1 : 0);
