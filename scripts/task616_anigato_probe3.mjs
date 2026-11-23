// Task 616: compare audio lanes sub/hard/raw/cc + decode SELFP1 shape.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anigato.lol';
const H = { 'User-Agent': UA, Referer: BASE + '/' };

(async () => {
  const lanes = {};
  for (const kind of ['sub', 'dub', 'hard', 'raw', 'cc']) {
    try {
      const r = await fetch(`${BASE}/api/watch/171018/${kind}/1`, { headers: H, signal: AbortSignal.timeout(15000) });
      const j = await r.json();
      lanes[kind] = j.streams.map(s => `${s.serverName}:${s.name}:${(s.url || '').slice(0, 60)}`);
      console.log(`--- audio=${kind} (${j.streams.length} streams)`);
      for (const s of j.streams) console.log(`   ${s.serverName} | ${s.name} | type=${s.type} | ${(s.url || '').slice(0, 95)}`);
    } catch (e) { console.log(`audio=${kind}: ERROR ${e.message}`); }
  }
  console.log('sub==hard urls?', JSON.stringify(lanes.sub) === JSON.stringify(lanes.hard));
})();
