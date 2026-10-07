#!/usr/bin/env node
// Task 161b — PROPER per-source verification (user: "check properly, don't just
// guess it's down" + screenshot of framextv.tech fully alive).
//
// Lessons wired in:
//  - verhdlink has a 10-min DOWN-CACHE: instant [] after one failed fetch —
//    debug-probe timing <1s means cached, NOT a fresh verdict. Must probe the
//    site directly for the truth.
//  - framextv delegates to the streamxtv shared sweep (90s cache): one
//    throttled window poisons both sources' verdicts. Direct api.framextv.tech
//    probes (same transport as the source: got-scraping + Referer) tell the
//    upstream truth; multi-title probes tell the per-title truth.
//  - anichan needs POST /api/watch/session (anichan_ws cookie) before its
//    APIs answer — probe the full chain directly.
//  - movielinkbd: follow the mirror redirect ONE hop manually to see where
//    /search actually lands.
//  - Real user path: /stream/movie/{id}.json composition shows which sources
//    the PLAYER actually gets (cacheKeeper keeps hot titles warm).
//
// Usage: node scripts/task161b_proper_check.mjs   (sequential, ~5 min)

const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task161b_proper_check.json';
const results = { at: new Date().toISOString(), sections: {} };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function gotJson(url, opts = {}) {
  const { gotScraping } = await import('got-scraping');
  const res = await gotScraping.get(url, {
    headers: { 'User-Agent': UA, ...(opts.headers || {}) },
    timeout: { request: opts.timeout || 12000 },
    throwHttpErrors: false,
    http2: false,
    followRedirect: opts.followRedirect !== false,
  });
  let body = null;
  try { body = JSON.parse(res.body); } catch {}
  return { status: res.statusCode, body, ms: res.timings?.phases?.total };
}

async function fetchDirect(url, opts = {}) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, ...(opts.headers || {}) },
      redirect: opts.redirect || 'manual',
      signal: AbortSignal.timeout(opts.timeout || 15000),
    });
    const out = { status: res.status, ms: Date.now() - t0 };
    const loc = res.headers.get('location');
    if (loc) out.redirect = loc;
    if (opts.readBody && res.status === 200) {
      const text = await res.text();
      out.bytes = text.length;
      out.text = text;
    }
    return out;
  } catch (e) {
    return { status: null, ms: Date.now() - t0, error: String(e?.cause?.code || e?.message || e).slice(0, 80) };
  }
}

async function addonDebug(sid, type, id) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${PROD}/debug/source/${sid}?type=${type}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(95000) });
    const j = await res.json();
    return {
      count: j.count ?? (Array.isArray(j.results) ? j.results.length : 0),
      ms: Date.now() - t0,
      logs: (j.logs || []).slice(0, 6).map((l) => String(l).slice(0, 150)),
    };
  } catch (e) {
    return { count: null, ms: Date.now() - t0, error: String(e?.message || e).slice(0, 100) };
  }
}

// ─────────────────────────────────────────────────────────────
// SECTION 1 — framextv: direct API truth (5 providers × 4 titles)
console.log('\n== [1] framextv DIRECT api.framextv.tech probes (got-scraping, source-identical headers) ==');
const FX_PROVIDERS = ['barbarian', 'goblin', 'super_barbarian', 'miner', 'bowler'];
const FX_TITLES = [
  { label: 'Inception(2010)', type: 'movie', tmdb: 27205 },
  { label: 'DarkKnight(2008)', type: 'movie', tmdb: 155 },
  { label: 'Oppenheimer(2023)', type: 'movie', tmdb: 872585 },
  { label: 'BreakingBad S1E1', type: 'tv', tmdb: 1396, season: 1, episode: 1 },
];
const fx = [];
for (const t of FX_TITLES) {
  for (const p of FX_PROVIDERS) {
    const url = `https://api.framextv.tech/api/stream?type=${t.type}&id=${t.tmdb}` +
      (t.season ? `&season=${t.season}&episode=${t.episode}` : '') + `&provider=${p}`;
    const r = await gotJson(url, { headers: { Referer: 'https://framextv.tech/', Accept: 'application/json' }, timeout: 11000 });
    const n = r.body?.sources?.length ?? null;
    const q = r.body?.sources?.[0]?.quality ?? null;
    fx.push({ title: t.label, provider: p, status: r.status, sources: n, quality: q, ms: r.ms,
      success: r.body?.success, error: r.status !== 200 ? String(r.body).slice(0, 60) : null });
    console.log(`  ${t.label.padEnd(18)} ${p.padEnd(16)} HTTP ${r.status} sources=${n}${q ? ` q=${q}` : ''} (${r.ms}ms)${r.status !== 200 ? ' ' + String(r.body).slice(0, 50) : ''}`);
    await sleep(400);
  }
}
results.sections.framextv_direct = fx;

// ─────────────────────────────────────────────────────────────
// SECTION 2 — framextv via the ADDON (multi-title, sequential)
console.log('\n== [2] framextv ADDON /debug/source probes (multi-title) ==');
const fxAddon = [];
for (const [type, id, label] of [
  ['movie', 'tt1375666', 'Inception'],
  ['movie', 'tt0468569', 'DarkKnight'],
  ['series', 'tt0903747:1:1', 'BreakingBad S1E1'],
]) {
  const r = await addonDebug('framextv', type, id);
  fxAddon.push({ id, label, ...r });
  console.log(`  ${label.padEnd(16)} count=${String(r.count).padStart(3)} (${(r.ms / 1000).toFixed(1)}s)${r.logs.length ? ' | ' + r.logs[r.logs.length - 1] : ''}`);
  await sleep(4000);
}
results.sections.framextv_addon = fxAddon;

// ─────────────────────────────────────────────────────────────
// SECTION 3 — verhdlink: direct site truth (bypasses the addon's down-cache)
console.log('\n== [3] verhdlink DIRECT verhdlink.cam probes (down-cache bypass) ==');
const vh = [];
for (const imdb of ['tt1375666', 'tt0468569']) {
  const r = await fetchDirect(`https://verhdlink.cam/movie/${imdb}`, { redirect: 'follow', timeout: 20000, readBody: true });
  const mirrors = r.text ? (r.text.match(/data-link="(.*?)"/g) || []).length : null;
  const latino = r.text ? /class="[^"]*latino/.test(r.text) : null;
  vh.push({ imdb, status: r.status, bytes: r.bytes, mirrors, latino, ms: r.ms, error: r.error, redirect: r.redirect });
  console.log(`  /movie/${imdb} → HTTP ${r.status} bytes=${r.bytes ?? '-'} data-link mirrors=${mirrors ?? '-'} latino=${latino} (${r.ms}ms) ${r.error || ''}`);
  await sleep(3000);
}
results.sections.verhdlink_direct = vh;

// ─────────────────────────────────────────────────────────────
// SECTION 4 — anichan: full direct chain (session → episodes → servers)
console.log('\n== [4] anichan DIRECT chain (anichan.to session gate) ==');
const ani = [];
let acCookie = null;
{
  const { gotScraping } = await import('got-scraping');
  try {
    const res = await gotScraping.post('https://anichan.to/api/watch/session', {
      headers: { 'User-Agent': UA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: '' }),
      timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
    });
    const sc = res.headers['set-cookie'] || [];
    const list = Array.isArray(sc) ? sc : [sc];
    for (const c of list) { const m = String(c).match(/anichan_ws=([^;]+)/); if (m) acCookie = m[1]; }
    ani.push({ step: 'session', status: res.statusCode, cookie: acCookie ? 'OK (' + acCookie.slice(0, 12) + '...)' : null });
    console.log(`  session POST → HTTP ${res.statusCode} cookie=${acCookie ? 'OK' : 'NONE'}`);
  } catch (e) {
    ani.push({ step: 'session', error: String(e?.message || e).slice(0, 80) });
    console.log(`  session POST FAILED: ${String(e?.message || e).slice(0, 80)}`);
  }
}
// AniList ids: Frieren 154587, Attack on Titan 16498
for (const [alid, label, ep] of [['154587', 'Frieren', 1], ['16498', 'AoT', 1]]) {
  if (!acCookie) break;
  const r = await gotJson(`https://anichan.to/api/watch/servers?anilistId=${alid}&episode=${ep}&type=sub`, {
    headers: { Referer: `https://anichan.to/watch/${alid}`, 'X-Requested-With': 'XMLHttpRequest', Cookie: `anichan_ws=${acCookie}`, Accept: 'application/json' },
    timeout: 15000,
  });
  const servers = r.body?.servers?.length ?? null;
  const stream0 = r.body?.servers?.[0]?.stream ?? null;
  ani.push({ step: `servers ${label} E${ep}`, status: r.status, servers, stream0: stream0 ? String(stream0).slice(0, 70) : null, body: r.status !== 200 ? String(r.body).slice(0, 80) : null });
  console.log(`  servers ${label} E${ep} → HTTP ${r.status} servers=${servers}${stream0 ? ' stream=OK' : ''} ${r.status !== 200 ? String(r.body).slice(0, 60) : ''}`);
  await sleep(3000);
}
results.sections.anichan_direct = ani;

// ─────────────────────────────────────────────────────────────
// SECTION 5 — movielinkbd: where does /search actually land now?
console.log('\n== [5] movielinkbd DIRECT mirror /search landing check ==');
const mlb = [];
for (const base of ['https://7wjhad.movielinkbd.pw', 'https://w23gdv.movielinkbd.pw']) {
  const hop1 = await fetchDirect(`${base}/search?q=Inception`, { redirect: 'manual', timeout: 15000 });
  let landed = null;
  if (hop1.redirect) {
    const hop2 = await fetchDirect(hop1.redirect, { redirect: 'follow', timeout: 15000, readBody: true });
    landed = { url: hop1.redirect, status: hop2.status, bytes: hop2.bytes, rows: hop2.text ? /movie\/mKs_|series\/mKs_|anime\/mKs_/.test(hop2.text) : null };
  }
  mlb.push({ base, hop1: { status: hop1.status, redirect: hop1.redirect }, landed, error: hop1.error });
  console.log(`  ${base}/search → HTTP ${hop1.status}${hop1.redirect ? ` → ${hop1.redirect.slice(0, 60)}` : ''}${landed ? ` | landed HTTP ${landed.status} bytes=${landed.bytes} rows=${landed.rows}` : ''}${hop1.error ? ' ' + hop1.error : ''}`);
  await sleep(3000);
}
results.sections.movielinkbd_direct = mlb;

// ─────────────────────────────────────────────────────────────
// SECTION 6 — the REAL user path: /stream composition (what the player gets)
console.log('\n== [6] REAL /stream composition (user-facing) ==');
const comp = [];
for (const [path, label] of [['/stream/movie/tt1375666.json', 'Inception'], ['/stream/movie/tt0468569.json', 'DarkKnight']]) {
  const t0 = Date.now();
  try {
    const res = await fetch(PROD + path, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(120000) });
    const j = await res.json();
    const streams = j.streams || [];
    const bySource = {};
    for (const s of streams) {
      const blob = `${s.name || ''} ${s.title || ''} ${s.description || ''}`;
      const m = blob.match(/FrameX|StreamXTV|VerHdLink|AniChan|MovieLinkBD|MovieLink|ZXC|PrimeShows|AniSnatch|Videasy|Cineby/i);
      if (m) bySource[m[0]] = (bySource[m[0]] || 0) + 1;
    }
    comp.push({ path, label, total: streams.length, bySource, ms: Date.now() - t0 });
    console.log(`  ${label}: ${streams.length} cards in ${(Date.now() - t0) / 1000}s — bySource: ${JSON.stringify(bySource)}`);
  } catch (e) {
    comp.push({ path, label, error: String(e?.message || e).slice(0, 100) });
    console.log(`  ${label}: FAILED ${String(e?.message || e).slice(0, 100)}`);
  }
}
results.sections.stream_composition = comp;

// ─────────────────────────────────────────────────────────────
// SECTION 7 — the other three via the ADDON (multi-title)
console.log('\n== [7] anichan / verhdlink / movielinkbd ADDON probes (multi-title) ==');
const addon = [];
for (const [sid, type, id, label] of [
  ['anichan', 'series', 'tt22248376:1:1', 'Frieren S1E1'],
  ['anichan', 'series', 'tt2560140:1:1', 'AoT S1E1'],
  ['verhdlink', 'movie', 'tt1375666', 'Inception'],
  ['verhdlink', 'movie', 'tt0468569', 'DarkKnight'],
  ['movielinkbd', 'movie', 'tt1375666', 'Inception'],
  ['movielinkbd', 'movie', 'tt0468569', 'DarkKnight'],
]) {
  const r = await addonDebug(sid, type, id);
  addon.push({ sid, id, label, ...r });
  console.log(`  ${sid.padEnd(12)} ${label.padEnd(16)} count=${String(r.count).padStart(3)} (${(r.ms / 1000).toFixed(1)}s)${r.count === 0 && r.ms < 1500 ? ' [INSTANT → down-cache/artifact]' : ''}${r.logs.length ? ' | ' + r.logs[r.logs.length - 1] : ''}`);
  await sleep(4500);
}
results.sections.other_addon = addon;

const fs = await import('fs');
fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
console.log(`\nresults → ${OUT}`);
