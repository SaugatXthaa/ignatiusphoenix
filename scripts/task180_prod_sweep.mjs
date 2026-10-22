// Task 180 bug hunt: prod runtime sweep — subtitle counts, route health
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';

// 1. Frieren S1E1 series round — count cards WITH subs vs without (original complaint: "only 2-3 subtitles")
const r1 = await fetch(`${BASE}/stream/series/tt22248376:1:1.json`);
const j1 = await r1.json();
const streams1 = j1.streams || [];
let withSubs = 0, withoutSubs = 0, totalTracks = 0, trackMax = 0;
const langSet = new Set();
for (const s of streams1) {
  const subs = s.subs || [];
  if (subs.length) { withSubs++; totalTracks += subs.length; trackMax = Math.max(trackMax, subs.length); for (const t of subs) langSet.add(t.lang || t.id || '?'); }
  else withoutSubs++;
}
console.log(`[series Frieren S1E1] cards=${streams1.length} withSubs=${withSubs} withoutSubs=${withoutSubs} totalTracks=${totalTracks} maxOnOneCard=${trackMax} langs=${langSet.size}`);
console.log('sample langs:', [...langSet].slice(0, 20).join(','));

// 2. Inception movie round sanity
const r2 = await fetch(`${BASE}/stream/movie/tt1375666.json`);
const j2 = await r2.json();
const streams2 = j2.streams || [];
console.log(`[movie Inception] cards=${streams2.length}`);

// 3. /subfix health
const sf = await fetch(`${BASE}/subfix?url=https://cache.vdrk.site/zoom/530367.vtt`);
console.log(`[subfix] status=${sf.status} type=${sf.headers.get('content-type')}`);

// 4. /debug/configsync store summary
try {
  const cs = await fetch(`${BASE}/debug/configsync`);
  const body = await cs.text();
  console.log(`[configsync] status=${cs.status} len=${body.length} head=${body.slice(0, 150).replace(/\s+/g, ' ')}`);
} catch (e) { console.log('[configsync] failed:', e.message); }

// 5. manifest + sources
const man = await (await fetch(`${BASE}/manifest.json`)).json();
console.log(`[manifest] v=${man.version}`);
const srcs = await (await fetch(`${BASE}/sources.json`)).json();
const list = srcs.sources || srcs;
console.log(`[sources] count=${list.length}`);
