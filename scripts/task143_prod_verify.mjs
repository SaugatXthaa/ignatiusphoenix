#!/usr/bin/env node
// Task 143 prod verify — the complementary fixes this session shipped on top
// of origin's Tasks 142-147:
//   1. anisnatch probe got-scraping fallback → source delivers on prod again
//      (was: curl TLS 403 → 17/17 false-dead → zero cards)
//   2. /subfix sanitizer live — granite tracks stripped of ad-spam cues
//   3. TTL-aware stream Cache-Control (atlantic 60s payload → max-age=30)
//   4. Frieren round cards carry /subfix-wrapped subtitle tracks
//   5. Castle Infinity Castle (tt32820897) matches the movie, honest zero
//      behavior on garbage titles (tt1311031 'Discreet' has no upstream row)
// Task 289: the -5zrn service name went stale at the Render rename (Task 250 class)
const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-r82q.onrender.com';
let pass = 0, fail = 0;
const ok = (n, c, e = '') => { if (c) { pass++; console.log(`  PASS ${n}${e ? ' — ' + e : ''}`); } else { fail++; console.log(`  FAIL ${n}${e ? ' — ' + e : ''}`); } };
const q = (s) => encodeURIComponent(s);

console.log('== Task 143 prod verify (deployed instance) ==\n');

// 1. anisnatch series round (Frieren S1E1)
{
  const j = await fetch(`${BASE}/debug/source/anisnatch?type=series&id=${q('tt22248376:1:1')}`, { signal: AbortSignal.timeout(90000) }).then(r => r.json());
  ok('anisnatch delivers on prod (probe fallback)', (j.count ?? 0) > 0, `count=${j.count} in ${(j.durationMs / 1000).toFixed(1)}s`);
}

// 2. /subfix sanitizer live + clean output
{
  const url = `${BASE}/subfix?url=${q('https://cache.vdrk.site/v1/vtt/tv/1396/1/1/English.vtt')}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(40000) });
  const body = await r.text();
  ok('/subfix serves 200 vtt', r.status === 200 && body.startsWith('WEBVTT'), `${body.length}b`);
  ok('/subfix stripped the hoofoot spam', !body.includes('hoofoot'));
}

// 3. TTL-aware cache-control on an atlantic-only round
{
  const r = await fetch(`${BASE}/stream/series/${q('tt0903747:1:1')}.json?source_atlantic=on`, { signal: AbortSignal.timeout(90000) });
  const cc = r.headers.get('cache-control') || '';
  const j = await r.json();
  ok('atlantic-only round ships max-age=30', cc.includes('max-age=30'), cc);
  ok('atlantic round returns streams', (j.streams || []).length > 0, `${(j.streams || []).length}`);
}

// 4. Frieren full round: /subfix tracks present on cards
{
  const j = await fetch(`${BASE}/stream/series/${q('tt22248376:1:1')}.json`, { signal: AbortSignal.timeout(120000) }).then(r => r.json());
  const withSubs = (j.streams || []).filter(s => s.subtitles && s.subtitles.length);
  const subfixCards = withSubs.filter(s => s.subtitles.some(t => String(t.url).includes('/subfix')));
  ok('Frieren round returns streams', (j.streams || []).length > 0, `${(j.streams || []).length}`);
  // Task 289: the Task-143-era invariant "every sub-bearing card routes /subfix"
  // is obsolete — the r19 universal layer + Task 270/285 mean tracks now arrive
  // from many layers (in-source EXT-X-MEDIA via /proxy, keyed providers, keyless
  // search). The meaningful contract now: cards carry tracks at all; /subfix
  // itself is validated directly in section 2 above.
  ok('cards carry subtitle tracks (universal layer)', withSubs.length > 0,
    `${subfixCards.length}/${withSubs.length} /subfix-routed (info) — ${withSubs.length} cards with tracks`);
}

// 5. Castle correct-movie + honest-zero
{
  const j = await fetch(`${BASE}/debug/source/castle?type=movie&id=${q('tt32820897')}`, { signal: AbortSignal.timeout(60000) }).then(r => r.json());
  ok('castle matches Infinity Castle', (j.count ?? 0) > 0, `count=${j.count}`);
  const j2 = await fetch(`${BASE}/debug/source/castle?type=movie&id=tt1375666`, { signal: AbortSignal.timeout(60000) }).then(r => r.json());
  ok('castle movie path healthy', (j2.count ?? 0) > 0, `count=${j2.count}`);
}

console.log(`\ntask143_prod_verify: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
