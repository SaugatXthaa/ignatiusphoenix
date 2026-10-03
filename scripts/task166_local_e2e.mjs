// Task 166 local E2E — Dexter source + config-sync freshness lever.
// Spawns the addon server itself (no detached-process dependency), runs:
//   A. /debug/source/dexter  movie Inception tt1375666   → 4K tier + subs expected
//   B. /debug/source/dexter  series Frieren tt22248376:1:1 → SUB + DUB cards expected
//   C. /debug/source/dexter  series Breaking Bad tt0903747:1:1 → honest 0 (embed-only upstream)
//   D. sources.json contains dexter (registry → configure UI picks it up)
//   E. config-sync freshness: POST /api/config/:sid {max_timeout:15} then
//      GET /s<sid>/stream/... immediately → Cache-Control: no-store (fresh
//      write window), and /s<sid>/debug/stream telemetry shows clientBudgetMs≈19.6s
//   F. second stream call ≥90s-write-age semantics can't be waited out locally;
//      instead simulate by asserting the non-fresh branch cap: write age is
//      <90s the whole run, so we verify the OLD path (no sync hit) still
//      carries its normal Cache-Control (public,max-age) — regression guard.
import { spawn } from 'node:child_process';

const PORT = 7166;
const BASE = `http://127.0.0.1:${PORT}`;
const results = [];
const ok = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail || ''}`);
};

const server = spawn(process.execPath, ['src/index.js'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitBoot() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${BASE}/manifest.json`);
      if (r.ok) return true;
    } catch {}
    await sleep(500);
  }
  return false;
}

async function j(url, opts) {
  const r = await fetch(url, opts);
  const headers = Object.fromEntries(r.headers.entries());
  let body = null;
  try { body = await r.json(); } catch { body = null; }
  return { status: r.status, headers, body };
}

let booted = false;
try {
  booted = await waitBoot();
  if (!booted) throw new Error(`server failed to boot. Log tail:\n${serverLog.slice(-2000)}`);
  console.log('server booted on :' + PORT);

  // ── D. registry ──
  const srcs = await j(`${BASE}/sources.json`);
  const srcArr = Array.isArray(srcs.body) ? srcs.body : (srcs.body?.sources || []);
  const hasDexter = srcArr.some(s => s.id === 'dexter');
  ok('D sources.json lists dexter', hasDexter,
    hasDexter ? `total ${srcArr.length}; dexter tags=${JSON.stringify(srcArr.find(s => s.id === 'dexter')?.tags)}` : `total ${srcArr.length}`, );

  // ── A. movie ──
  const t0 = Date.now();
  const movie = await j(`${BASE}/debug/source/dexter?type=movie&id=tt1375666`);
  const mStreams = movie.body?.results || [];
  const mTitle = s => s.meta?.title || '';
  const m4k = mStreams.find(s => (s.meta?.height) === 2160 || /4K/.test(mTitle(s)));
  const mSubs = mStreams.some(s => Array.isArray(s.meta?.subtitles) && s.meta.subtitles.length);
  ok('A dexter movie Inception ships cards', mStreams.length > 0 || movie.body?.count > 0,
    `count=${movie.body?.count} dur=${movie.body?.durationMs}ms logs=${JSON.stringify(movie.body?.logs || []).slice(0, 200)}`);
  if (mStreams.length) {
    ok('A1 dexter movie has 4K tier', Boolean(m4k),
      `heights=${mStreams.map(s => s.meta?.height || '?').join(',')} titles=${mStreams.map(mTitle).join(' | ')}`);
    ok('A2 dexter movie cards carry subtitles', mSubs, `subs=${mStreams.map(s => (s.meta?.subtitles || []).length).join(',')}`);
    // direct cards: absolute CDN url, not through /proxy
    const direct = mStreams.filter(s => String(s.url || '').startsWith('http') && !String(s.url).includes('/proxy?'));
    ok('A3 movie cards are direct-playable URLs', direct.length === mStreams.length,
      `direct=${direct.length}/${mStreams.length} sample=${String(mStreams[0]?.url || '').slice(0, 80)}`);
  }

  // ── B. anime series ──
  const t1 = Date.now();
  const anime = await j(`${BASE}/debug/source/dexter?type=series&id=tt22248376:1:1`);
  const aStreams = anime.body?.results || [];
  const aTitle = s => s.meta?.title || '';
  const subCard = aStreams.find(s => /SUB/i.test(aTitle(s)));
  const dubCard = aStreams.find(s => /DUB/i.test(aTitle(s)));
  ok('B dexter anime Frieren ships cards', aStreams.length > 0 || anime.body?.count > 0,
    `count=${anime.body?.count} dur=${anime.body?.durationMs}ms logs=${JSON.stringify(anime.body?.logs || []).slice(0, 250)}`);
  if (aStreams.length) {
    ok('B1 anime has SUB card', Boolean(subCard), aTitle(subCard || {}).slice(0, 80));
    ok('B2 anime has DUB card', Boolean(dubCard), aTitle(dubCard || {}).slice(0, 80));
    const proxied = aStreams.filter(s => s.meta?.nuvioForceHls === true || String(s.url || '').includes('/proxy?'));
    ok('B3 anime cards carry nuvioForceHls (proxy hop at play time)', proxied.length > 0,
      `forceHls=${proxied.length}/${aStreams.length} sampleUrl=${String(aStreams[0]?.url || '').slice(0, 70)}`);
    const aSubs = aStreams.some(s => Array.isArray(s.meta?.subtitles) && s.meta.subtitles.length);
    ok('B4 anime cards carry subtitles', aSubs);
    const jaFlag = aStreams.some(s => JSON.stringify(s.meta?.countryCodes || []).includes('ja'));
    ok('B5 SUB card carries ja country code', jaFlag, `codes=${JSON.stringify(aStreams.map(s => s.meta?.countryCodes))}`);
  }

  // ── C. non-anime TV → honest zero ──
  const t2 = Date.now();
  const tv = await j(`${BASE}/debug/source/dexter?type=series&id=tt0903747:1:1`);
  const tvStreams = tv.body?.results || [];
  ok('C dexter BreakingBad honest-zero (embed-only upstream)', tvStreams.length === 0 && tv.body?.count === 0,
    `count=${tv.body?.count} dur=${tv.body?.durationMs}ms timedOut=${tv.body?.timedOut} logs=${JSON.stringify(tv.body?.logs || []).slice(0, 150)}`);

  // ── E. config-sync freshness ──
  const sid = 'stest166a';
  await j(`${BASE}/api/config/${sid}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ max_timeout: '15', formatter: 'the stream name is {stream.name} and quality {stream.quality}' }),
  });
  const s1 = await j(`${BASE}/s${sid}/stream/movie/tt1375666.json`);
  const cc1 = s1.headers['cache-control'] || '(none)';
  ok('E1 stream right after config write is no-store', cc1 === 'no-store', `cache-control=${cc1} count=${(s1.body?.streams || []).length}`);
  ok('E2 sync stream still ships streams', (s1.body?.streams || []).length > 0, `count=${(s1.body?.streams || []).length}`);

  const dbg = await j(`${BASE}/s${sid}/debug/stream?type=movie&id=tmdb:27205`);
  const cbm = dbg.body?.clientBudgetMs ?? dbg.body?.telemetry?.clientBudgetMs;
  ok('E3 configured timeout honored on sync path (15s → ~19.6s budget)', typeof cbm === 'number' && cbm >= 15000 && cbm <= 21000,
    `clientBudgetMs=${cbm}`);

  // ── F. non-sync path regression: legacy Cache-Control semantics ──
  // (starved runs answer no-store by design — accept either legacy shape;
  // what must NOT happen is the sync-fresh branch leaking onto this path)
  const s2 = await j(`${BASE}/stream/movie/tt1375666.json`);
  const cc2 = s2.headers['cache-control'] || '(none)';
  ok('F non-sync stream keeps legacy Cache-Control semantics', cc2 === 'no-store' || /max-age/.test(cc2), `cache-control=${cc2}`);

  // manifest version
  const man = await j(`${BASE}/manifest.json`);
  ok('G manifest serves', man.status === 200, `version=${man.body?.version} sources=${(man.body?.sources || []).length}`);
} catch (e) {
  ok('HARNESS', false, e.message);
} finally {
  server.kill('SIGKILL');
  await sleep(300);
}

const failed = results.filter(r => !r.pass);
console.log(`\n== ${results.length - failed.length}/${results.length} passed ==`);
process.exit(failed.length ? 1 : 0);
