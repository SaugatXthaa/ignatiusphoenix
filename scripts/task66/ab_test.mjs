// Task 66: A/B test original phoenix-hgs3.onrender.com vs ignatiusphoenix-r82q.onrender.com
// User says original returns streams for cinewave, uhdmovies, desiflix, playimdb, videasy at ONE refresh.
const ORIG = 'https://phoenix-hgs3.onrender.com';
const MINE = 'https://ignatiusphoenix-r82q.onrender.com';

const NAMED = ['cinewave','uhdmovies','desiflix','playimdb','videasy','videasyto','playimdb'];

function cardsOf(json) {
  if (!json || !Array.isArray(json.streams)) return [];
  return json.streams;
}
function srcOf(card) {
  const n = card.name || card.title || '';
  return n;
}

async function probe(base, id, label) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${base}/stream/movie/${id}.json`, { signal: AbortSignal.timeout(120000) });
    const j = await r.json().catch(() => null);
    const cards = cardsOf(j);
    const dur = ((Date.now()-t0)/1000).toFixed(1);
    console.log(`[${label}] ${id}: ${cards.length} cards in ${dur}s`);
    // group by source name
    const byName = {};
    for (const c of cards) {
      const n = (c.name || '').split('·').map(s=>s.trim()).filter(Boolean);
      // name format: "PhoeniX · 1080p · Source · Server" typically
      const key = n.length >= 3 ? n[2] : (n[0] || 'unknown');
      byName[key] = (byName[key]||0)+1;
    }
    const sorted = Object.entries(byName).sort((a,b)=>b[1]-a[1]);
    console.log(`  sources (${sorted.length}):`, sorted.map(([k,v])=>`${k}:${v}`).join(' '));
    return cards;
  } catch (e) {
    console.log(`[${label}] ${id}: ERROR ${e.message} (${((Date.now()-t0)/1000).toFixed(1)}s)`);
    return [];
  }
}

const id = process.argv[2] || 'tt1375666'; // Inception
console.log(`=== A/B movie ${id} ===`);
const [origCards, mineCards] = [await probe(ORIG, id, 'ORIG'), await probe(MINE, id, 'MINE')];

// per-source diff for named sources
console.log('\n=== Named-source comparison ===');
function countFor(cards, key) {
  return cards.filter(c => (c.name||'').toLowerCase().includes(key.toLowerCase())).length;
}
for (const k of ['cinewave','uhdmovies','desiflix','playimdb','videasy','stellarrip','kmmovies','raflix','atlantic','movielinkbd']) {
  console.log(`${k.padEnd(12)} ORIG:${countFor(origCards,k)}  MINE:${countFor(mineCards,k)}`);
}
