// Task 154 final prod verify — deployed 1.3.5 (commit 2ac9010):
// (a) moviesdrivev2 Toy Story 5: 2160p-first resolution logs + card heights
// (b) Atlantic: merged-pool card present + sniff the exact player path
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const jget = async (p, t = 60000) => (await fetch(BASE + p, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(t) })).json();

// (a) moviesdrivev2 Toy Story 5
const d = await jget('/debug/source/moviesdrivev2?type=movie&id=tmdb:1084244&full=1', 70000);
console.log(`[mdv2 ToyStory5] count=${d.count} @${((d.durationMs || 0) / 1000).toFixed(1)}s`);
(d.logs || []).filter(l => /Resolving|Best match|Found/.test(l)).slice(0, 6).forEach(l => console.log('  | ' + l.slice(0, 120)));
(d.results || []).forEach(r => console.log(`  card h=${r.meta?.height} bytes=${Math.round((r.meta?.bytes || 0) / 1e9 * 10) / 10}GB ${(r.url || '').slice(0, 60)}`));

// (b) Atlantic via merged pool
const s = await jget('/stream/movie/tt1375666.json', 90000);
const atl = (s.streams || []).filter(x => /atlantic/i.test(x.name || ''));
console.log(`[pool] ${s.streams?.length ?? 0} cards, atlantic=${atl.length}`);
if (atl.length) {
  const t0 = Date.now();
  const r = await fetch(atl[0].url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
  const reader = r.body.getReader();
  const { value } = await reader.read();
  await reader.cancel().catch(() => {});
  const head = Buffer.from(value.slice(0, 32)).toString('latin1');
  console.log(`[atlantic sniff] ${r.status} ${r.headers.get('content-type')} → ${head.startsWith('#EXTM3U') ? 'M3U8 LIVE ✓' : JSON.stringify(head.slice(0, 24))} @${Date.now() - t0}ms`);
} else {
  console.log('[atlantic] no card this round (gate-flap window — re-roll or accept honest state)');
}
