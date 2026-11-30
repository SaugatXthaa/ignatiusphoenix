#!/usr/bin/env node
// Task 649 production verify — the owner's law: "verify in production as a user
// for multiple times for subtitles and 4khdhub hubcloud streams".
//   phase boot   — version + ring census
//   phase dl     — COTW hubcloud /dl play checks, player-shaped (Range 0-1023,
//                  libmpv UA), 302 → /proxy → 206 + magic sniff; TWO runs per
//                  card (the second must be the ~0ms positive-cache class or a
//                  warm 302; a 75s-class hang is a FAIL).
//   phase subs   — /subtitles walls × runs × titles (COTW movie, STEPS movie,
//                  FRIEREN S1E1): the wall is the deliverable (the user's
//                  window), the track count the honesty check.
//   phase walk   — user-path stream walks (cards, hubcloud presence, subs on
//                  cards).
//   phase watch  — single /dl card end-to-end byte watch: 302 → /proxy Range →
//                  first bytes sniffed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';
const EXPECT_VERSION = process.argv[3] || '1.9.469';
const phase = process.argv[2] || 'boot';

const jget = (url, timeoutMs = 90000) => {
  const t0 = Date.now();
  const out = execFileSync('curl', ['-s', '--max-time', String(Math.ceil(timeoutMs / 1000)), url], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  return { ms: Date.now() - t0, buf: out };
};
const jparse = (r) => JSON.parse(r.buf.toString('utf8'));

if (phase === 'boot') {
  const r = jget(`${BASE}/health`, 60000);
  try {
    const j = JSON.parse(r.buf.toString('utf8'));
    console.log(`version=${j.version} expect=${EXPECT_VERSION} match=${j.version === EXPECT_VERSION} uptimeH=${j.uptime ? (j.uptime / 3600000).toFixed(2) : '?'} stalls=${(j.loopStallRecent || []).length}`);
    const ring = j.loopStallRecent || [];
    for (const s of ring.slice(0, 5)) console.log(`  stall ${s.at} lag=${s.lagMs} ${(s.kind || s.where || '')}`);
  } catch { console.log('health RAW', r.buf.toString('utf8').slice(0, 200)); }
}

if (phase === 'dl') {
  // 1) user-path walk → collect /dl cards
  const w = jget(`${BASE}/stremio/${UUID}/stream/movie/tt7504726.json`, 90000);
  const j = JSON.parse(w.buf.toString('utf8'));
  const cards = j.streams || [];
  const dl = cards.filter((x) => typeof x.url === 'string' && x.url.includes('/dl/'));
  console.log(`walk ${w.ms}ms cards=${cards.length} dlCards=${dl.length}`);
  if (!dl.length) { console.log('NO /dl CARDS — cannot verify'); process.exit(2); }
  // 2) player-shaped play checks: TWO runs per card
  for (let run = 1; run <= 2; run++) {
    for (let i = 0; i < dl.length; i++) {
      const t0 = Date.now();
      let stdoutBuf = Buffer.alloc(0); let err = '';
      try {
        stdoutBuf = execFileSync('curl', ['-s', '-o', '/tmp/dlv.bin', '-w', '%{http_code} %{size_download}', '--max-time', '60',
          '-H', 'Range: bytes=0-1023', '-H', 'User-Agent: Lavf/60.16.100', '-L', '--max-redirs', '2', dl[i].url],
          { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024, timeout: 65000 });
      } catch (e) {
        err = String(e?.message || e).slice(0, 60);
        try { stdoutBuf = Buffer.from(String(e.stdout || '')); } catch { }
      }
      const ms = Date.now() - t0;
      const code = err ? 'TIMEOUT' : (stdoutBuf.toString('utf8').trim().split(/\s+/)[0] || '?');
      const body = readFileSync('/tmp/dlv.bin');
      const magic = body.slice(0, 4).toString('hex');
      const isEbml = magic.startsWith('1a45dfa3');
      const isFtyp = body.slice(4, 8).toString('latin1') === 'ftyp';
      const isHls = body.slice(0, 7).toString('latin1') === '#EXTM3U';
      const ok = ['200', '206'].includes(code) && (isEbml || isFtyp || isHls);
      console.log(`run${run} dl[${i}] ${ms}ms http=${code} magic=${magic.slice(0, 8)} ${ok ? 'PLAYABLE' : `FAIL ${err}`}`);
      if (ms > 40000) console.log(`  SLOW-CLASS ${ms}ms (wall should cap the resolve at ~26s + proxy fetch)`);
    }
  }
}

if (phase === 'subs') {
  const titles = [
    ['COTW movie', `${BASE}/stremio/${UUID}/subtitles/movie/tt7504726.json`],
    ['COTW movie R2', `${BASE}/stremio/${UUID}/subtitles/movie/tt7504726.json`],
    ['STEPS movie', `${BASE}/stremio/${UUID}/subtitles/movie/tt14413964.json`],
    ['FRIEREN S1E1', `${BASE}/stremio/${UUID}/subtitles/series/tmdb:209867:1:1.json`],
    ['INCEPTION movie', `${BASE}/stremio/${UUID}/subtitles/movie/tt1375666.json`],
  ];
  for (const [name, url] of titles) {
    const r = jget(url, 120000);
    try {
      const j = JSON.parse(r.buf.toString('utf8'));
      const n = (j.subtitles || []).length;
      const en = (j.subtitles || []).filter((x) => String(x.lang || '').toLowerCase().startsWith('en')).length;
      const dual = (j.subtitles || []).filter((x) => x.dual).length;
      const fast = r.ms < 3000 ? 'INSTANT' : r.ms < 8000 ? 'FAST' : r.ms < 15000 ? 'SLOW' : 'WINDOW-MISS';
      console.log(`${name}: ${r.ms}ms tracks=${n} en=${en} dual=${dual} [${fast}]`);
    } catch { console.log(`${name}: ${r.ms}ms PARSE FAIL`, r.buf.toString('utf8').slice(0, 120)); }
  }
}

if (phase === 'walk') {
  const targets = [
    ['COTW', `${BASE}/stremio/${UUID}/stream/movie/tt7504726.json`],
    ['STEPS', `${BASE}/stremio/${UUID}/stream/movie/tt14413964.json`],
    ['FRIEREN', `${BASE}/stremio/${UUID}/stream/series/tmdb:209867:1:1.json`],
  ];
  for (const [name, url] of targets) {
    const r = jget(url, 90000);
    try {
      const j = JSON.parse(r.buf.toString('utf8'));
      const cards = j.streams || [];
      const dl = cards.filter((x) => typeof x.url === 'string' && x.url.includes('/dl/')).length;
      const withSubs = cards.filter((x) => (x.subtitles || []).length > 0).length;
      const maxSubs = cards.reduce((m, x) => Math.max(m, (x.subtitles || []).length), 0);
      console.log(`${name}: ${r.ms}ms cards=${cards.length} dlCards=${dl} cardsWithSubs=${withSubs} maxSubsPerCard=${maxSubs}`);
    } catch { console.log(`${name}: ${r.ms}ms PARSE FAIL`); }
  }
}

if (phase === 'watch') {
  // one /dl card end-to-end: /dl → 302 → /proxy Range → first bytes
  const w = jget(`${BASE}/stremio/${UUID}/stream/movie/tt7504726.json`, 90000);
  const cards = (JSON.parse(w.buf.toString('utf8')).streams || []);
  const dl = cards.find((x) => typeof x.url === 'string' && x.url.includes('/dl/'));
  if (!dl) { console.log('NO /dl CARD'); process.exit(2); }
  console.log('card:', (dl.title || '').replace(/\n/g, ' ').slice(0, 100));
  const t0 = Date.now();
  const out = execFileSync('curl', ['-s', '-D', '/tmp/watch.h', '-o', '/tmp/watch.bin', '-w', '%{http_code}', '--max-time', '60',
    '-H', 'Range: bytes=0-65535', '-H', 'User-Agent: Lavf/60.16.100', '-L', '--max-redirs', '3', dl.url],
    { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, timeout: 70000 });
  const ms = Date.now() - t0;
  const finalCode = out.toString('utf8').trim();
  const hdrs = readFileSync('/tmp/watch.h', 'utf8');
  const cr = (hdrs.match(/content-range:\s*(.+)/i) || [])[1] || '';
  const magic = readFileSync('/tmp/watch.bin').slice(0, 4).toString('hex');
  console.log(`watch: ${ms}ms final=${finalCode} contentRange=${cr.trim().slice(0, 40)} magic=${magic} ${magic === '1a45dfa3' ? 'EBML-OK' : magic.startsWith('0000') ? 'MP4-OK?' : 'SNIFF?'}`);
}
