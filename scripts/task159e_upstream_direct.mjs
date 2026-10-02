#!/usr/bin/env node
// Task 159e — upstream-direct test for the proxied-card TIMEOUT class
// (bollyflix, pantyflix): pull a fresh /stream card, extract the upstream URL
// from the /range-proxy?url= wrapper, fetch the upstream DIRECTLY from the
// sandbox (bypassing prod's 0.1-CPU proxy hop) with a 25s cap.
//   upstream-direct PLAY_OK  → the host is alive; the timeout is the prod
//                              proxy hop being slow under load (capacity class)
//   upstream-direct TIMEOUT → the upstream host itself is dead/slow (honest)
// Usage: node scripts/task159e_upstream_direct.mjs

const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TARGETS = ['bollyflix', 'pantyflix'];

async function firstCard(src) {
  for (const [tag, id] of [['movie', 'tt1375666'], ['movie', 'tt15239678'], ['series', 'tt0903747:1:1']]) {
    try {
      const r = await fetch(`${BASE}/stream/${tag}/${encodeURIComponent(id)}.json`, {
        headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120_000),
      });
      const j = await r.json().catch(() => ({}));
      const card = (j.streams || []).find(s => s._src === src);
      if (card) return { url: card.url, via: `${tag} ${id}`, name: String(card.name || '').slice(0, 60) };
    } catch { /* next title */ }
  }
  return null;
}

async function probe(url, label, capMs = 25_000) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Range: 'bytes=0-3000' }, redirect: 'follow', signal: AbortSignal.timeout(capMs) });
    const ct = r.headers.get('content-type') || '';
    const buf = Buffer.from(await r.arrayBuffer());
    const head = buf.subarray(0, 16).toString('utf8');
    let v;
    if (r.status >= 400) v = 'HTTP_' + r.status;
    else if (head.startsWith('#EXTM3U')) v = 'PLAY_OK hls';
    else if (head.startsWith('<')) v = 'HTML_BLOCK';
    else if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) v = 'PLAY_OK matroska';
    else if (buf.length >= 8 && buf.subarray(4, 8).toString('latin1') === 'ftyp') v = 'PLAY_OK mp4';
    else if (/video|octet-stream|matroska|mpegurl/i.test(ct)) v = 'PLAY_OK ct-only';
    else v = 'UNKNOWN_BODY';
    console.log(`  ${label}: ${v} (${r.status}, ${ct.slice(0, 28)}, ${buf.length}b, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    return v;
  } catch (e) {
    console.log(`  ${label}: ${/timeout/i.test(String(e?.message)) ? 'TIMEOUT' : 'FETCH_ERR'} after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return 'FAIL';
  }
}

for (const src of TARGETS) {
  console.log(`── ${src}`);
  const card = await firstCard(src);
  if (!card) { console.log('  no card in fresh rounds'); continue; }
  console.log(`  card via ${card.via}: ${card.name}`);
  const u = new URL(card.url);
  const upstream = u.searchParams.get('url');
  console.log(`  card shape: ${u.pathname} → upstream ${upstream ? new URL(upstream).host : '(none)'}`);
  await probe(card.url, 'through-prod-proxy', 30_000);
  if (upstream) await probe(upstream, 'upstream-direct', 25_000);
}
