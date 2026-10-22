// Task 200 — triage the Inception google-family card: which source/button
// produced it, does it carry the honest noSeek marker (Task 199 fail-open),
// and is there a same-bytes seekable sibling (dedupe should have dropped it)?
import zlib from 'node:zlib';
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const r = await fetch(BASE + '/stream/movie/tt1375666.json', { signal: AbortSignal.timeout(150000) });
const j = await r.json();
const cards = j.streams || [];
console.log('total cards:', cards.length);
const goog = cards.filter((c) => {
  const m = /[?&]url=([^&]+)/.exec(c.url || '');
  const inner = m ? decodeURIComponent(m[1]) : (c.url || '');
  return /googleusercontent\.com|drive\.google|docs\.google/i.test(inner);
});
console.log('google-family cards:', goog.length);
for (const c of goog) {
  const m = /[?&]url=([^&]+)/.exec(c.url || '');
  const inner = m ? decodeURIComponent(m[1]) : (c.url || '');
  console.log('---');
  console.log('name:', c.name);
  console.log('title:', (c.title || '').split('\n')[0]);
  console.log('inner:', inner.slice(0, 110));
  console.log('behaviorHints:', JSON.stringify(c.behaviorHints || {}));
  console.log('meta.noSeek present:', !!(c.__meta?.noSeek) || /no seek|⚠/i.test(c.title || c.name || ''));
  // probe seekability
  try {
    const rr = await fetch(c.url, { headers: { Range: 'bytes=1048576-1049575' }, signal: AbortSignal.timeout(30000) });
    console.log('mid-file Range probe:', rr.status, 'cr=', (rr.headers.get('content-range') || '').slice(0, 40));
  } catch (e) { console.log('probe err', e.message); }
}
// same-bytes sibling check: group by title's size signature
const sizeOf = (c) => { const m = /([\d.]+)\s*(GB|MB)/i.exec(c.title || ''); return m ? m[1] + m[2].toUpperCase() : null; };
console.log('\nsizes across all Inception cards:');
const bySize = {};
for (const c of cards) { const s = sizeOf(c); if (s) (bySize[s] = bySize[s] || []).push(c.name); }
for (const [s, names] of Object.entries(bySize).sort()) console.log(' ', s, '→', names.length, 'card(s):', names.slice(0, 3).join(' | '));
