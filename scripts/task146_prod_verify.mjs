#!/usr/bin/env node
// Task 146: prod verification — all six fixes against the deployed instance
const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); ok ? pass++ : fail++; };

const dbg = async (src, qs) => {
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?${qs}`, { signal: AbortSignal.timeout(90000) });
    return await r.json();
  } catch { return {}; }
};

// 1) CASTLE movie → exactly the movie row, 1-2 cards, correct content id
{
  const j = await dbg('castle', 'type=movie&id=tt32820897');
  check('castle movie count<=2 (was 3 series-episode cards)', (j.count || 0) <= 2 && (j.count || 0) >= 1, `count=${j.count}`);
}

// 2) HDHub4u → results (was 0 "No results")
{
  const j = await dbg('hdhub4uv2', 'type=movie&id=tt32820897');
  check('hdhub4uv2 returns results (was 0)', (j.count || 0) > 0, `count=${j.count}`);
}

// 3) UHDMovies → results (was timeout 0)
{
  const j = await dbg('uhdmovies', 'type=movie&id=tt32820897');
  check('uhdmovies returns results (was timeout)', (j.count || 0) > 0, `count=${j.count}`);
}

// 4) ATLANTIC → 0 cards while upstream serves the test-video placeholder (was 1 poisoned card)
{
  const j = await dbg('atlantic', 'type=movie&id=tt32820897');
  let placeholderShipped = false;
  if ((j.count || 0) > 0) {
    const c = j.results[0];
    try {
      const r = await fetch(c.url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(25000) });
      const body = await r.text();
      const seg = body.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#'));
      placeholderShipped = seg ? /test-video|atlantic\.st/i.test(seg) : true;
    } catch { placeholderShipped = true; }
  }
  check('atlantic ships no placeholder tree', !placeholderShipped, `count=${j.count}`);
}

// 5) SUBTITLES: movie round card tracks — no track whose file is wildly off-runtime; no hoofoot spam
{
  const j = await (await fetch(`${BASE}/stream/movie/tt32820897.json`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(120000) })).json();
  const card = (j.streams || []).find(s => s.subtitles?.length);
  if (!card) { check('subtitle guard: card with subs exists', false); }
  else {
    const subs = card.subtitles;
    const spam = [];
    for (const t of subs.slice(0, 6)) {
      try {
        const r = await fetch(t.url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
        const txt = (await r.text()).slice(0, 8000);
        const urlLines = txt.split(/\r?\n/).filter(l => l.trim() && !/^\d+$/.test(l.trim()) && !l.includes('-->') && !l.startsWith('WEBVTT') && /https?:\/\//i.test(l)).length;
        if (urlLines >= 2) spam.push(t.lang);
      } catch {}
    }
    check('subtitle tracks: no spam tracks', spam.length === 0, spam.join(',') || `total=${subs.length}`);
    check('subtitle tracks: capped set (<= ~16, was 45-48)', subs.length <= 16, `total=${subs.length}`);
  }
}

// 6) REANIME: variant segments rewritten through the proxy + real TS
{
  const j = await (await fetch(`${BASE}/stream/series/tt9335498:1:1.json`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(120000) })).json();
  const ra = (j.streams || []).find(s => /ReAnime/.test(s.name || ''));
  if (!ra) check('reanime card exists', false);
  else {
    try {
      const r = await fetch(ra.url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(25000) });
      const body = await r.text();
      const lines = body.split('\n');
      const idx = lines.findIndex(l => l.includes('#EXT-X-STREAM-INF'));
      const vUrl = (lines[idx + 1] || '').trim();
      const r2 = await fetch(vUrl, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(25000) });
      const b2 = await r2.text();
      const seg = b2.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'))[0] || '';
      const proxied = seg.includes('/reanime-proxy/seg.ts');
      let tsOk = false;
      if (proxied) {
        const sr = await fetch(seg, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
        const buf = Buffer.from(await sr.arrayBuffer());
        tsOk = sr.status === 200 && buf[0] === 0x47;
      }
      check('reanime segments proxied + real TS', proxied && tsOk, proxied ? `seg 200/TS=${tsOk}` : `seg raw: ${seg.slice(0, 60)}`);
    } catch (e) { check('reanime segments proxied + real TS', false, e.message.slice(0, 50)); }
  }
}

// 7) MOVIE+SERIES rounds still healthy
{
  const j = await (await fetch(`${BASE}/stream/movie/tt32820897.json`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(120000) })).json();
  check('movie round healthy (>=40 cards)', (j.streams || []).length >= 40, `${(j.streams || []).length} cards`);
  const uh = (j.streams || []).filter(s => /UHDMovies/i.test(s.name || '')).length;
  const hh = (j.streams || []).filter(s => /HDHub4u/i.test(s.name || '')).length;
  console.log(`   (round composition: UHDMovies=${uh}, HDHub4u=${hh})`);
}

console.log(`\n═══ TASK146 PROD VERIFY: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
