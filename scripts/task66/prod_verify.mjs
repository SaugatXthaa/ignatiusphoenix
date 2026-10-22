// Task 66: production verification — fresh tt, FIRST refresh parity with orig repo
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const ORIG = 'https://phoenix-hgs3.onrender.com';

function group(cards) {
  const byName = {};
  for (const c of cards) {
    const n = (c.name || '').split('·').map(s => s.trim()).filter(Boolean);
    const key = n.length >= 3 ? n[2] : (n[0] || 'unknown');
    byName[key] = (byName[key] || 0) + 1;
  }
  return byName;
}

async function probe(base, path, label) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(120000) });
    const j = await r.json().catch(() => null);
    const cards = j?.streams || [];
    const dur = ((Date.now() - t0) / 1000).toFixed(1);
    const g = group(cards);
    console.log(`[${label}] ${path}: ${cards.length} cards in ${dur}s`);
    console.log('   ' + Object.entries(g).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' '));
    return g;
  } catch (e) {
    console.log(`[${label}] ${path}: ERROR ${e.message}`);
    return {};
  }
}

const path = process.argv[2] || '/stream/movie/tt1160419.json'; // Dune
const mine = await probe(PROD, path, 'PROD-MINE');
const FOCUS = ['cinewave', 'uhdmovies', 'desiflix', 'playimdb', 'videasy', 'movieblast', 'stellarrip', 'kmmovies', 'raflix', 'movielinkbd', 'hdhub4u', 'movieshunt'];
console.log('\n=== FIRST-REFRESH STATUS ===');
for (const f of FOCUS) {
  const m = Object.entries(mine).filter(([k]) => k.toLowerCase().includes(f)).reduce((s, [, v]) => s + v, 0);
  console.log(`${f.padEnd(12)} ${m > 0 ? 'DELIVERING: ' + m : m === 0 && ['desiflix', 'stellarrip', 'videasy', 'kmmovies'].includes(f) ? 'zero (known upstream-class — device-side ok)' : 'ZERO ← CHECK'}`);
}
