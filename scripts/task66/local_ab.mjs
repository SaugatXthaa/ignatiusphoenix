// Task 66: LOCAL A/B — orig (7001) vs mine (7002), same egress, cold caches
const PORTS = { ORIG: 7001, MINE: 7002 };

function group(cards) {
  const byName = {};
  for (const c of cards) {
    const n = (c.name || '').split('·').map(s => s.trim()).filter(Boolean);
    const key = n.length >= 3 ? n[2] : (n[0] || 'unknown');
    byName[key] = (byName[key] || 0) + 1;
  }
  return byName;
}

async function probe(port, path, label) {
  const t0 = Date.now();
  try {
    const r = await fetch(`http://localhost:${port}${path}`, { signal: AbortSignal.timeout(150000) });
    const j = await r.json().catch(() => null);
    const cards = j?.streams || [];
    const dur = ((Date.now() - t0) / 1000).toFixed(1);
    const g = group(cards);
    console.log(`[${label}] ${path}: ${cards.length} cards in ${dur}s`);
    console.log(`   ` + Object.entries(g).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' '));
    return g;
  } catch (e) {
    console.log(`[${label}] ${path}: ERROR ${e.message}`);
    return {};
  }
}

const FOCUS = ['cinewave', 'uhdmovies', 'desiflix', 'playimdb', 'videasy', 'videasyto', 'stellar', 'stellarrip', 'raflix', 'kmmovies', 'atlantic', 'movielinkbd', 'hdhub4u', '4khdhub', 'moviesdrive', 'cinefreak', 'bollyflix', 'framextv'];

const path = process.argv[2] || '/stream/movie/tt1375666.json';
const g1 = await probe(7001, path, 'ORIG');
const g2 = await probe(7002, path, 'MINE');

console.log('\n=== FOCUS DIFF (orig vs mine) ===');
for (const f of FOCUS) {
  const o = Object.entries(g1).filter(([k]) => k.toLowerCase().includes(f)).reduce((s, [, v]) => s + v, 0);
  const m = Object.entries(g2).filter(([k]) => k.toLowerCase().includes(f)).reduce((s, [, v]) => s + v, 0);
  if (o !== m) console.log(`${f.padEnd(14)} ORIG:${o}  MINE:${m}  ${o > m ? '← orig better' : m > o ? '← mine better' : ''}`);
  else if (o > 0) console.log(`${f.padEnd(14)} both:${o} ✓`);
}
console.log('\n=== ORIG-ONLY sources (orig has, mine has 0) ===');
for (const [k, v] of Object.entries(g1)) {
  if (!(k in g2)) console.log(`  ${k}:${v}`);
}
console.log('=== MINE-ONLY sources ===');
for (const [k, v] of Object.entries(g2)) {
  if (!(k in g1)) console.log(`  ${k}:${v}`);
}
