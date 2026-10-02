// Task 150b — dump FULL ordered pools (warm rounds) for the quality-ladder audit:
// Inception r2 (converged) + Toy Story 5 r2. Prints every card's rank sequence so
// any per-source "best-first" violation is visible by eye. Also computes, per
// source, whether its own cards are quality-descending in the shipped order.
const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const QUAL_TOKENS = [['4K', 2160], ['1440p', 1440], ['1080p', 1080], ['720p', 720], ['480p', 480]];
function qualityRankOf(stream) {
  // Exact-part match only — '4K' must be a standalone dot-segment so
  // '4KHDHub' never matches (that parser bug produced a fake violation).
  const parts = String(stream?.name || '').split('·').map(s => s.trim());
  for (const p of parts) for (const [tok, rank] of QUAL_TOKENS) if (p === tok) return rank;
  return 0;
}
function sourceOf(stream) {
  const parts = String(stream?.name || '').split('·').map(s => s.trim());
  return parts[2] || parts[1] || '?';
}

async function pool(path) {
  const t0 = Date.now();
  const r = await fetch(BASE + path, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(90000) });
  const j = await r.json();
  const streams = j.streams || [];
  const rows = streams.map(x => ({ name: x.name, rank: qualityRankOf(x), src: sourceOf(x) }));
  return { ms: Date.now() - t0, rows };
}

for (const [label, path] of [
  ['INCEPTION r2 (warm)', '/stream/movie/tt1375666.json'],
  ['TOY STORY 5 r2 (warm)', '/stream/movie/tmdb:1084244.json'],
]) {
  const { ms, rows } = await pool(path);
  console.log(`\n===== ${label}: ${rows.length} cards @${(ms / 1000).toFixed(1)}s =====`);
  // global ladder check
  let viol = -1;
  for (let i = 1; i < rows.length; i++) if (rows[i].rank > rows[i - 1].rank) { viol = i; break; }
  console.log(`global ladder violation: ${viol === -1 ? 'NONE ✓' : `at #${viol}: ${JSON.stringify(rows.slice(viol - 1, viol + 1))}`}`);
  // per-source best-first check
  const perSrc = new Map();
  for (const r of rows) { if (!perSrc.has(r.src)) perSrc.set(r.src, []); perSrc.get(r.src).push(r.rank); }
  console.log('per-source sequences (should each be non-increasing):');
  for (const [src, seq] of perSrc) {
    let bad = false;
    for (let i = 1; i < seq.length; i++) if (seq[i] > seq[i - 1]) { bad = true; break; }
    console.log(`  ${bad ? '✗' : '✓'} ${src}: [${seq.join(',')}]`);
  }
  console.log('full order:');
  rows.forEach((r, i) => console.log(`  ${String(i + 1).padStart(3)} r=${String(r.rank).padEnd(4)} ${r.name.slice(0, 90)}`));
}
