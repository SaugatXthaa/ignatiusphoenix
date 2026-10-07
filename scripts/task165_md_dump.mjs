// Task 165: moviesdrive live chain dump — final URL classes per quality tier
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const mod = require_('/home/z/my-project/phoenix-analysis/src/nuvio/moviesdrive_v2.cjs');

// Inception TMDB 27205 — movie
const streams = await mod.getStreams('27205', 'movie', null, null);
console.log(`\n=== ${streams.length} stream(s) ===`);
for (const s of streams) {
  const u = new URL(s.url);
  console.log(`${s.quality || '?'}  ${u.hostname}${u.pathname.slice(0, 40)}`);
  if (s._mirror || s.mirror) console.log('   mirror:', s._mirror || s.mirror);
  if (s.filename) console.log('   file:', String(s.filename).slice(0, 80));
}
// probe each URL class for Range support (1KB cap)
console.log('\n=== Range probe (bytes=0-1023) ===');
for (const s of streams.slice(0, 6)) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 8000);
  try {
    const r = await fetch(s.url, { headers: { Range: 'bytes=0-1023' }, signal: ac.signal, redirect: 'follow' });
    let consumed = 0;
    if (r.body) {
      const reader = r.body.getReader();
      try { while (consumed < 1024) { const { done, value } = await reader.read(); if (done) break; consumed += value.length; } } catch {}
      try { await reader.cancel(); } catch {}
    }
    console.log(`${r.status} cr=${r.headers.get('content-range') || '-'} ct=${(r.headers.get('content-type') || '-').slice(0, 30)} (${consumed}B) ${new URL(s.url).hostname}`);
  } catch (e) {
    console.log(`ERR ${String(e?.message || e).slice(0, 50)} ${new URL(s.url).hostname}`);
  } finally { clearTimeout(timer); }
}
