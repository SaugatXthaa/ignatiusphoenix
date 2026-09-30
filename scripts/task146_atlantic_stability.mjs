#!/usr/bin/env node
// Atlantic stability probe: 3 fresh resolves, walk any shipped card's tree
const BASE = process.env.BASE || 'http://localhost:7166';
for (let i = 0; i < 3; i++) {
  const dbg = await (await fetch(`${BASE}/debug/source/atlantic?type=movie&id=tt32820897`, { signal: AbortSignal.timeout(90000) })).json();
  const c = (dbg.results || [])[0];
  console.log(`── run ${i + 1}: ${dbg.count} card(s) ──`);
  console.log('  logs:', (dbg.logs || []).slice(-3).join(' | ').slice(0, 220));
  if (c) {
    const inner = decodeURIComponent(c.url.split('url=')[1] || '');
    try {
      const r = await fetch(c.url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(25000) });
      const body = await r.text();
      const seg = body.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#'));
      const segAbs = seg ? new URL(seg, inner).href : '(none)';
      console.log(`  card: HTTP ${r.status}, first seg: ${segAbs.slice(0, 100)}`);
      const placeholder = /test-video|atlantic\.st/i.test(segAbs);
      console.log(`  PLACEHOLDER: ${placeholder}`);
    } catch (e) { console.log('  card probe FAIL:', e.message.slice(0, 60)); }
  }
  await new Promise(r => setTimeout(r, 1500));
}
