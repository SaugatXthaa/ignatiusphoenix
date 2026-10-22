// Task 144 — PROD probe: "Animo is not showing — is it added and working?"
// 1. deployed asset version on /configure
// 2. /sources.json — animo entry present? tags? animeOnly?
// 3. /debug/stream per-source telemetry for an anime MOVIE (Your Name,
//    tt5311514) and an anime SERIES (Frieren S1E1, tt22248376:1:1)
// 4. plain /stream rounds (no config → all sources) — count Animo cards
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';

async function jget(url, ms = 150000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

console.log(`== prod probe: ${BASE} ==`);

// 1. deployed version
const html = await (await fetch(`${BASE}/configure`, { signal: AbortSignal.timeout(30000) })).text();
const v = /configure\.js\?v=(\d+)/.exec(html)?.[1];
console.log(`configure.js asset v=${v ?? 'MISSING'}`);

// 2. sources.json — animo registered?
const srcs = await jget(`${BASE}/sources.json`);
const animo = srcs.find((s) => s.id === 'animo');
console.log(`sources.json: ${srcs.length} sources; animo entry: ${animo ? JSON.stringify(animo) : 'ABSENT'}`);

// 3. per-source telemetry rounds
for (const [type, id, label] of [
  ['movie', 'tt5311514', 'Your Name (anime movie)'],
  ['series', 'tt22248376:1:1', 'Frieren S1E1 (anime series)'],
]) {
  console.log(`\n== /debug/stream ${type} ${id} (${label}) ==`);
  try {
    const d = await jget(`${BASE}/debug/stream?type=${type}&id=${encodeURIComponent(id)}`);
    const timings = d.sourceTimings || d.timings || d.sources || [];
    if (Array.isArray(timings) && timings.length) {
      for (const t of timings) {
        console.log(`  ${String(t.sourceId || t.id).padEnd(18)} ${String(t.status || t.state || '').padEnd(10)} ${t.streams ?? t.count ?? ''} ${t.ms ?? ''}ms ${t.error ? 'ERR:' + String(t.error).slice(0, 90) : ''}`);
      }
      const a = timings.find((t) => (t.sourceId || t.id) === 'animo');
      console.log(`  → animo telemetry: ${a ? JSON.stringify(a).slice(0, 300) : 'NOT IN TIMINGS'}`);
    } else {
      console.log(`  no per-source timings in payload; keys: ${Object.keys(d).join(',')}`);
      console.log(`  ${JSON.stringify(d).slice(0, 600)}`);
    }
  } catch (e) {
    console.log(`  debug round failed: ${String(e).slice(0, 140)}`);
  }

  // 4. plain stream round — count Animo cards by label
  try {
    const res = await fetch(`${BASE}/stream/${type}/${id}.json`, { signal: AbortSignal.timeout(180000) });
    const body = await res.json();
    const streams = body.streams || [];
    const byName = {};
    for (const s of streams) {
      const m = /^[^\[]*\[([^\]]+)\]/.exec(s.name || '') || [null, (s.name || '').split('\n')[0]];
      const key = (m[1] || '').split(' ')[0];
      byName[key] = (byName[key] || 0) + 1;
    }
    const animoCards = streams.filter((s) => /\[Animo/i.test(s.name || ''));
    console.log(`  /stream: ${streams.length} cards total; Animo cards: ${animoCards.length}`);
    if (animoCards.length) {
      for (const c of animoCards.slice(0, 4)) {
        console.log(`    · ${c.name?.slice(0, 110)} | ${c.title?.slice(0, 80)} | ${c.url?.slice(0, 90)}`);
      }
    } else {
      console.log(`  per-source counts: ${Object.entries(byName).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}:${n}`).join('  ')}`);
    }
  } catch (e) {
    console.log(`  stream round failed: ${String(e).slice(0, 140)}`);
  }
}
console.log('\nprobe done');
