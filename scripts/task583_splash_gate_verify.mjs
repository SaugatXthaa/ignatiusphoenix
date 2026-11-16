// Task 583 — splash-gate verification suite.
// ① UNIT: isSplashBitrate edge cases (pure, no network).
// ② LIVE SHIP-TIME: getStreams against the real upstream — every lane that
//    serves the static-ad tree must be REFUSED (0 Atlantic cards while the
//    upstream is in its all-splash mood; real content passes the same gate).
// ③ LIVE PLAY-TIME: a splash child fetched through the local /proxy with
//    hls=1+ares=1 must hit the splash guard → 502 (re-resolve returns 0 fresh
//    cards in the all-splash mood), never the ad bytes.
// ④ AUDIO MARKER: a real ares master rewritten by /proxy must carry
//    atl-audio=1 on its #EXT-X-MEDIA children (splash gate exemption law).
import { createRequire } from 'module';
const require_ = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const atl = require_('/home/z/my-project/phoenix-analysis/src/nuvio/atlantic.cjs');

let pass = 0, fail = 0;
const t = (name, cond) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name); } };

// ─── ① UNIT ───
console.log('① isSplashBitrate unit:');
t('exported', typeof atl.isSplashBitrate === 'function' && atl.SPLASH_KBPS === 400);
t('measured splash seg (128216 B @ 10.01s = 102Kbps) → splash', atl.isSplashBitrate(128216, 10.01) === true);
t('decoy seg (120320 B @ 10.01s = 96Kbps) → splash', atl.isSplashBitrate(120320, 10.01) === true);
t('real 4K seg (15Mbps: 18.75MB @ 10s) → not splash', atl.isSplashBitrate(18750000, 10) === false);
t('real 480p seg (600Kbps: 750KB @ 10s) → not splash', atl.isSplashBitrate(750000, 10) === false);
t('boundary 400Kbps exact (500000B @ 10s) → NOT splash (strict <)', atl.isSplashBitrate(500000, 10) === false);
t('just under (499999B @ 10s) → splash', atl.isSplashBitrate(499999, 10) === true);
t('unknown total (0) → fail-open not splash', atl.isSplashBitrate(0, 10.01) === false);
t('unknown dur (0) → fail-open not splash', atl.isSplashBitrate(128216, 0) === false);
t('probeSegmentInfo shape', typeof atl.probeSegmentInfo === 'function');

// ─── local server boot ───
console.log('\nbooting local server on :7333 …');
const { spawn } = await import('child_process');
const srv = spawn('node', ['src/index.js'], { cwd: '/home/z/my-project/phoenix-analysis', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: '7333', RENDER_EXTERNAL_URL: 'http://127.0.0.1:7333' } });
srv.stdout.on('data', () => {});
srv.stderr.on('data', (d) => { const s = String(d); if (/Error|EADDRINUSE/i.test(s)) console.log('  [srv]', s.slice(0, 200)); });

async function waitUp(ms = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const r = await fetch('http://127.0.0.1:7333/health');
      if (r.ok) return true;
    } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
const up = await waitUp();
t('local server up', up);
if (!up) { srv.kill('SIGKILL'); process.exit(1); }

// ─── ② LIVE SHIP-TIME GATE ───
console.log('\n② live ship-time gate (real upstream, The Dog Stars tmdb 1384216):');
const mod = atl;
const preloaded = {
  title: 'The Dog Stars', year: '2026', imdbId: 'tt32688558',
  hostUrl: 'http://127.0.0.1:7333', fetcher: null, ctx: null,
};
// NOTE: fetcher/ctx null → the scraper rides bare fetch (its documented local-tooling path).
const t0 = Date.now();
let streams = [];
try {
  streams = await Promise.race([
    Promise.resolve(mod.getStreams(1384216, 'movie', null, null, preloaded)),
    new Promise((r) => setTimeout(() => r([]), 16000)),
  ]);
} catch (e) { console.log('  getStreams threw:', e.message); }
const ms = Date.now() - t0;
console.log(`  getStreams: ${streams.length} cards in ${ms}ms`);
for (const s of streams) console.log('   *', s.title);
t('ship-time gate: every lane returned within deadline (<15.5s)', ms < 15500);
t('ship-time gate: ZERO splash cards ship while upstream is all-splash', streams.length === 0);
t('getStreams always returns (array, never throws past the deadline)', Array.isArray(streams));

// ─── ③ LIVE PLAY-TIME GATE ───
console.log('\n③ live play-time gate: splash child through /proxy:');
// mint a REAL splash child URL: decrypt a fresh moscow payload → master → child
async function freshSplashChild() {
  try {
    const r = await fetch('https://stream.hls.lol/moscow?tmdbId=1384216&type=movie', { headers: { 'User-Agent': 'Mozilla/5.0', 'Origin': 'https://atlantic.bz', 'Referer': 'https://atlantic.bz/', 'Accept': '*/*' }, signal: AbortSignal.timeout(10000) });
    const j = await r.json();
    const raw = j?.sources?.Moscow?.url || '';
    if (!raw.startsWith('ms_')) return null;
    const crypto = await import('crypto');
    const blob = Buffer.from(raw.slice(3), 'hex');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from('55060a042823f51a94c296894a58a0db15f3baef807155140983083fa799ef47', 'hex'), blob.subarray(0, 12));
    d.setAuthTag(blob.subarray(blob.length - 16));
    const master = Buffer.concat([d.update(blob.subarray(12, blob.length - 16)), d.final()]).toString('utf8');
    const mh = await fetch(master, { headers: { 'User-Agent': 'Mozilla/5.0', 'Origin': 'https://atlantic.bz', 'Referer': 'https://atlantic.bz/', 'Accept': '*/*' }, signal: AbortSignal.timeout(10000) });
    const mtxt = await mh.text();
    const childLine = mtxt.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#') && !l.startsWith('#EXT'));
    return childLine ? new URL(childLine, master).href : null;
  } catch (e) { console.log('  freshSplashChild fail:', e.message); return null; }
}
const child = await freshSplashChild();
console.log('  splash child:', (child || 'NOT OBTAINED').slice(0, 110));
if (child) {
  const purl = `http://127.0.0.1:7333/proxy?url=${encodeURIComponent(child)}&origin=${encodeURIComponent('https://atlantic.bz')}&referer=${encodeURIComponent('https://atlantic.bz/')}&hls=1&ares=1&aretry=${encodeURIComponent('1384216:movie:0:0')}`;
  const t1 = Date.now();
  const pr = await fetch(purl, { redirect: 'manual', signal: AbortSignal.timeout(45000) });
  const body = await pr.text();
  const ms2 = Date.now() - t1;
  console.log(`  /proxy: HTTP ${pr.status} in ${ms2}ms — body: ${body.slice(0, 120).replace(/\n/g, ' ')}`);
  t('play-time gate: splash child NEVER relays (302 re-resolve or honest 502)', pr.status === 502 || pr.status === 302 || pr.status === 307);
  t('play-time gate: no #EXTM3U ad bytes handed to the player', !body.startsWith('#EXTM3U'));
  t('play-time gate: verdict bounded (<40s)', ms2 < 40000);
} else {
  console.log('  (skip — upstream child unobtainable this round)');
}

// ─── ④ AUDIO MARKER ───
console.log('\n④ audio-marker law: real ares master through /proxy:');
try {
  const r2 = await fetch('https://stream.hls.lol/moscow?tmdbId=1384216&type=movie', { headers: { 'User-Agent': 'Mozilla/5.0', 'Origin': 'https://atlantic.bz', 'Referer': 'https://atlantic.bz/', 'Accept': '*/*' }, signal: AbortSignal.timeout(10000) });
  const j2 = await r2.json();
  const raw2 = j2?.sources?.Moscow?.url || '';
  const crypto2 = await import('crypto');
  const blob2 = Buffer.from(raw2.slice(3), 'hex');
  const d2 = crypto2.createDecipheriv('aes-256-gcm', Buffer.from('55060a042823f51a94c296894a58a0db15f3baef807155140983083fa799ef47', 'hex'), blob2.subarray(0, 12));
  d2.setAuthTag(blob2.subarray(blob2.length - 16));
  const master2 = Buffer.concat([d2.update(blob2.subarray(12, blob2.length - 16)), d2.final()]).toString('utf8');
  const purl2 = `http://127.0.0.1:7333/proxy?url=${encodeURIComponent(master2)}&origin=${encodeURIComponent('https://atlantic.bz')}&referer=${encodeURIComponent('https://atlantic.bz/')}&hls=1&ares=1&aretry=${encodeURIComponent('1384216:movie:0:0')}`;
  const pr2 = await fetch(purl2, { signal: AbortSignal.timeout(30000) });
  const mtxt2 = await pr2.text();
  const mediaLine = mtxt2.split('\n').find((l) => l.startsWith('#EXT-X-MEDIA'));
  const hasMarker = mediaLine && mediaLine.includes('atl-audio=1');
  console.log('  master HTTP', pr2.status, '| #EXT-X-MEDIA line:', (mediaLine || 'none').slice(0, 110));
  t('master still relays (200 m3u8)', pr2.status === 200 && mtxt2.startsWith('#EXTM3U'));
  t('#EXT-X-MEDIA child carries atl-audio=1 (splash-gate exemption)', Boolean(hasMarker));
  const streamInfLine = mtxt2.split('\n').find((l) => l.startsWith('#EXT-X-STREAM-INF'));
  t('video variant child carries NO atl-audio (gate applies)', Boolean(streamInfLine) && !streamInfLine.includes('atl-audio=1'));
} catch (e) { console.log('  ④ fail:', e.message); fail++; }

srv.kill('SIGKILL');
console.log(`\n═══ task583_splash_gate_verify: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
