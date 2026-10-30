// Task 409 clean prod measurement: debug/stream full resolve + 2 /stream rounds.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const j = async (url, ms) => {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: c.signal, headers: { accept: 'application/json' } });
    const body = await r.json().catch(() => null);
    return { status: r.status, wall: Date.now() - t0, body };
  } catch (e) { return { status: 0, wall: Date.now() - t0, error: String(e).slice(0, 100) }; }
  finally { clearTimeout(t); }
};
const k4of = (s) => /4k|2160/i.test(`${s.title || ''} ${s.description || ''} ${s.name || ''}`);

console.log('=== A) /debug/stream full resolve (tmdb:157336 Interstellar) ===');
const d = await j(`${BASE}/debug/stream?type=movie&id=tmdb:157336`, 120000);
const b = d.body || {};
console.log(`HTTP ${d.status} wall=${d.wall}ms totalMs=${b.totalMs} streams=${b.totalStreams} partial=${b.partial} budget=${b.clientBudgetMs} perSrcTO=${b.perSourceTimeoutMs}`);
if (b.error) console.log('ERROR:', b.error);
const src = (b.sources || []).filter(s => s.count > 0).sort((a, b2) => b2.count - a.count);
console.log(`delivering sources: ${src.length}/${(b.sources || []).length}`);
for (const s of src) console.log(`  ${s.id}: count=${s.count} ms=${s.durationMs} queue=${s.queueMs} status=${s.status}`);
const zero = (b.sources || []).filter(s => s.count === 0 && s.status !== 'idle');
console.log('zero-count non-idle:', zero.map(s => `${s.id}(${s.status},${s.durationMs}ms)`).join(', ') || 'none');

console.log('\n=== B) /stream round 2 (tt0816692 — cache-warm path) ===');
const r2 = await j(`${BASE}/stream/movie/tt0816692.json`, 90000);
const s2 = r2.body?.streams || [];
console.log(`HTTP ${r2.status} wall=${r2.wall}ms streams=${s2.length} 4K=${s2.filter(k4of).length}`);

console.log('\n=== C) /stream round 3 (same id) ===');
const r3 = await j(`${BASE}/stream/movie/tt0816692.json`, 90000);
const s3 = r3.body?.streams || [];
console.log(`HTTP ${r3.status} wall=${r3.wall}ms streams=${s3.length} 4K=${s3.filter(k4of).length}`);
if (s3.length) {
  const from = {};
  for (const s of s3) {
    const m = (s.title || '').match(/—\s*\[([^\]]+)\]/);
    const name = m ? m[1].split(' ')[0] : (s.name || '?').slice(0, 20);
    from[name] = (from[name] || 0) + 1;
  }
  console.log('per-source in served round:', Object.entries(from).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' '));
  console.log('4K cards served:');
  for (const s of s3.filter(k4of).slice(0, 12)) console.log('  ', (s.title || '').slice(0, 110));
}
