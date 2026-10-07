// Task 150 — AniPm (ani.pm) source E2E battery.
// Run against a locally booted addon: PORT=7162 node src/index.js
//   BASE=http://127.0.0.1:7162 node scripts/task150_anipm_e2e.mjs
//
// Contract under test (all measured live during the Task 150 RE):
//   chain: search → bootstrap(anilist|settlar) → settlar session →
//          embed.settlar.io session → media.settlar.io signed HLS master
//   cards: RAW master + requestHeaders['User-Agent'] (CF UA-gate class),
//          sub+dub, height from master RESOLUTION, 1-12 VTT subs
//          in-source-proxied (/proxy sends the passing Chrome UA),
//          ttl 5min (embed tokens ≈ 15min).
//   merged /stream: DirectStream passthrough ('media.settlar.io' in
//          DIRECT_CDN_HOSTS) → behaviorHints.proxyHeaders on final cards.

const BASE = process.env.BASE || 'http://127.0.0.1:7162';
import { execSync } from 'child_process';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ FAIL: ${name}${extra ? ` — ${extra}` : ''}`); }
};
const j = async (u) => {
  const res = await fetch(u.replace('https://127.0.0.1:7162', 'http://127.0.0.1:7162'));
  return { status: res.status, body: await res.json() };
};
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ── 0. registry wiring ──
console.log('── registry / sources.json ──');
{
  const s = await j(`${BASE}/sources.json`);
  const row = (s.body || []).find(x => x.id === 'anipm');
  ok('anipm registered in /sources.json', !!row);
  ok('anipm tags curated (Anime/HLS/Dub/Series/Subtitles)',
    !!row && JSON.stringify(row.tags) === JSON.stringify(['Anime', 'HLS', 'Dub', 'Series', 'Subtitles']),
    row && JSON.stringify(row.tags));
  ok('anipm contentTypes movie+series', !!row && row.contentTypes.includes('movie') && row.contentTypes.includes('series'));
  ok('anipm animeOnly', !!row && row.animeOnly === true);
}

// ── 1. debug/source series (Frieren S1E1) ──
console.log('── /debug/source/anipm series (Frieren tt22248376:1:1) ──');
{
  const d = await j(`${BASE}/debug/source/anipm?type=series&id=tt22248376:1:1&full=1`);
  ok('series resolves ≥2 cards (sub+dub)', (d.body.count || 0) >= 2, `count=${d.body.count} err=${d.body.error}`);
  ok('series resolve under 15s', (d.body.durationMs || 99999) < 15000, `${d.body.durationMs}ms`);
  const subs = (d.body.results || []).filter(r => (r.meta?.title || '').includes('SUB'));
  const dubs = (d.body.results || []).filter(r => (r.meta?.title || '').includes('DUB'));
  ok('sub card present', subs.length >= 1);
  ok('dub card present', dubs.length >= 1);
  const card = subs[0] || (d.body.results || [])[0];
  ok('card format hls', card?.format === 'hls');
  ok('card UA requestHeaders (CF UA-gate class)', card?.requestHeaders?.['User-Agent'] === CHROME_UA);
  ok('master is media.settlar.io', (card?.url || '').startsWith('https://media.settlar.io/'));
  ok('height parsed from master (≥720)', (card?.meta?.height || 0) >= 720, `h=${card?.meta?.height}`);
  ok('subtitle tracks in-source-proxied', (card?.meta?.subtitles || []).length >= 1
    && (card.meta.subtitles[0].url || '').includes('/proxy?url='));
  ok('card title carries source label', (card?.meta?.title || '').includes('[AniPm'));
}

// ── 2. debug/source movie (Your Name tt5311514) ──
console.log('── /debug/source/anipm movie (Your Name tt5311514) ──');
{
  const d = await j(`${BASE}/debug/source/anipm?type=movie&id=tt5311514&full=1`);
  ok('anime movie resolves ≥2 cards', (d.body.count || 0) >= 2, `count=${d.body.count}`);
}

// ── 3. honest zero on non-anime (The Matrix tt0133093) ──
console.log('── honest zero (The Matrix tt0133093) ──');
{
  const d = await j(`${BASE}/debug/source/anipm?type=movie&id=tt0133093`);
  ok('non-anime title → 0 cards', d.body.count === 0, `count=${d.body.count}`);
}

// ── 4. merged /stream path (player contract) ──
console.log('── merged /stream (sources=anipm) ──');
{
  const s = await j(`${BASE}/stream/series/tt22248376:1:1.json?sources=anipm`);
  const streams = s.body?.streams || [];
  ok('merged series streams ≥2', streams.length >= 2, `n=${streams.length}`);
  const anipmStreams = streams.filter(x => (x.title || '').includes('AniPm') || (x.name || '').includes('AniPm'));
  ok('merged cards carry AniPm label', anipmStreams.length >= 2);
  const card = anipmStreams[0];
  const ph = card?.behaviorHints?.proxyHeaders?.request || {};
  ok('final card ships proxyHeaders UA (player contract)', ph['User-Agent'] === CHROME_UA,
    JSON.stringify(ph).slice(0, 120));
  ok('final card carries subtitle tracks', (card?.subtitles || []).length >= 1);
  const subUrl = (card?.subtitles || [])[0]?.url || '';
  ok('final subtitle route = /proxy (UA-carrying)', subUrl.includes('/proxy?url='));
  if (subUrl) {
    const r = await fetch(subUrl.replace('https://127.0.0.1:7162', 'http://127.0.0.1:7162'));
    const text = await r.text();
    // 200 or 206 — /proxy injects a default Range: bytes=0- for non-HLS
    // requests, so VTT answers 206 Partial Content (same as the Animo
    // measured class: "206 VTT in <1s on prod").
    ok('subtitle proxy fetch → 200/206 text/vtt WEBVTT', (r.status === 200 || r.status === 206) && text.includes('WEBVTT'),
      `status=${r.status} ct=${r.headers.get('content-type')}`);
  }
  // Playability: fetch the master with the card's exact UA via CURL —
  // node/undici's TLS fingerprint is CF-blocked by media.settlar.io
  // (measured: curl 200 / undici 403 with byte-identical headers; player
  // stacks are curl/native-TLS class). House validation uses curl exactly
  // like task148's "magic bytes on the exact signed URL" checks.
  if (card?.url) {
    // 307 expected: media.settlar.io re-signs the object on every request
    // (Location → fresh signed URL, same host) — players follow redirects
    // natively. -L validates the FINAL hop serves the master.
    const out = execSync(
      `curl -sL -o /tmp/task150_master.m3u8 -w "%{http_code}" --max-time 20 ${JSON.stringify(card.url)} -H ${JSON.stringify('User-Agent: ' + CHROME_UA)}`,
      { encoding: 'utf8' }
    );
    const fs = await import('fs');
    const body = fs.readFileSync('/tmp/task150_master.m3u8', 'utf8');
    ok('master #EXTM3U with card UA via curl -L (307 re-sign → 200)', out === '200' && body.trim().startsWith('#EXTM3U'),
      `status=${out}`);
  }
}

console.log(`\n═══ task150_anipm_e2e: ${pass} pass / ${fail} fail ═══`);
process.exit(fail === 0 ? 0 : 1);
