// Task 163b: movielinkbd static-shard discovery coverage validation
const BASE = 'https://w23gdv.movielinkbd.pw';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

// [normalized title, shard key (first 2 chars), expected substring match]
const TESTS = [
  ['inception', 'in', 'nception'],
  ['the dark knight', 'th', 'dark knight'],
  ['your name', 'yo', 'your name'],
  ['frieren beyond journeys end', 'fr', 'frieren'],
  ['hawa', 'ha', 'hawa'],
  ['squid game', 'sq', 'squid game'],
  ['interstellar', 'in', 'nterstellar'],
  ['oppenheimer', 'op', 'ppenheimer'],
  ['avengers endgame', 'av', 'vengers'],
  ['monpura', 'mo', 'onpura'],
];

const manifest = await (await fetch(`${BASE}/search-suggest/manifest`, { headers: { 'User-Agent': UA } })).json();
console.log(`manifest v=${manifest.v} count=${manifest.count} shards=${manifest.shards} limit=${manifest.limit}`);

const shardCache = new Map();
async function getShard(key) {
  if (shardCache.has(key)) return shardCache.get(key);
  const res = await fetch(`${BASE}/search-suggest/${manifest.v}/${key}`, { headers: { 'User-Agent': UA } });
  const rows = res.ok ? await res.json().catch(() => []) : [];
  shardCache.set(key, rows);
  return rows;
}

let hits = 0;
for (const [title, shard, needle] of TESTS) {
  const rows = await getShard(shard);
  const matches = rows.filter(r => String(r[0]).toLowerCase().includes(needle));
  const ok = matches.length > 0;
  if (ok) hits++;
  console.log(`${ok ? 'HIT ' : 'MISS'} "${title}" shard=${shard} rows=${rows.length} matches=${matches.length}${ok ? ` → ${matches.slice(0, 2).map(m => `${m[0]} [${m[3]}/${m[1]}]`).join(' | ')}` : ''}`);
  await new Promise(r => setTimeout(r, 700));
}
console.log(`\ncoverage: ${hits}/${TESTS.length}`);
const sizes = [...shardCache.values()].map(r => r.length);
console.log(`shard row counts: min=${Math.min(...sizes)} max=${Math.max(...sizes)}`);
