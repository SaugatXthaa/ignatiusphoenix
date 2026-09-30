// Task 144 — probe 2: why Animo is absent.
// 1. /api/status — animo row (per-source last probe state on prod)
// 2. /debug/env — ANIME_SOURCES_ON_MOVIES flag
// 3. /debug/source/animo — DIRECT animo run on prod's own egress (movie + series)
// 4. warm /stream series round ×2 — host-attributed card counts
const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';

async function jget(url, ms = 180000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  const text = await r.text();
  try { return JSON.parse(text); } catch { return { _status: r.status, _text: text.slice(0, 300) }; }
}

console.log(`== probe2: ${BASE} ==`);

const status = await jget(`${BASE}/api/status`, 30000);
const rows = status?.sources || status?.providers || status?.rows || [];
const animoRow = Array.isArray(rows) ? rows.find((s) => s.id === 'animo') : null;
console.log('status animo row:', animoRow ? JSON.stringify(animoRow).slice(0, 400) : 'none (keys: ' + Object.keys(status || {}).join(',') + ')');

const env = await jget(`${BASE}/debug/env`, 30000);
console.log('env ANIME_SOURCES_ON_MOVIES:', env?.env?.ANIME_SOURCES_ON_MOVIES ?? env?.ANIME_SOURCES_ON_MOVIES ?? '(absent → movie rounds skip anime-only)');
console.log('env STREAM_*:', JSON.stringify(Object.fromEntries(Object.entries(env?.env || env || {}).filter(([k]) => k.startsWith('STREAM') || k.startsWith('ANIME')))));

console.log('\n== /debug/source/animo direct runs ==');
for (const [type, id] of [['series', 'tt22248376:1:1'], ['movie', 'tt5311514']]) {
  const t0 = Date.now();
  const d = await jget(`${BASE}/debug/source/animo?type=${type}&id=${encodeURIComponent(id)}`);
  const streams = d?.streams || d?.results || [];
  console.log(`  ${type} ${id}: ${streams.length} cards in ${((Date.now() - t0) / 1000).toFixed(1)}s ${d?.error ? 'ERR: ' + String(d.error).slice(0, 120) : ''}`);
  for (const s of streams.slice(0, 3)) {
    console.log(`    · ${String(s.name || '').slice(0, 100)} | ${String(s.url || s.externalUrl || '').slice(0, 80)}`);
  }
}

console.log('\n== warm /stream rounds (host attribution) ==');
async function streamRound(label, type, id) {
  const t0 = Date.now();
  const body = await jget(`${BASE}/stream/${type}/${id}.json`);
  const streams = body.streams || [];
  const hosts = {};
  for (const s of streams) {
    const u = s.url || s.externalUrl || '';
    let host = '?';
    try { host = new URL(u).hostname; } catch {}
    hosts[host] = (hosts[host] || 0) + 1;
  }
  const animoCards = streams.filter((s) => /4animo\.xyz/.test(s.url || s.externalUrl || ''));
  console.log(`  ${label}: ${streams.length} cards in ${((Date.now() - t0) / 1000).toFixed(1)}s; cdn.4animo.xyz cards: ${animoCards.length}`);
  const top = Object.entries(hosts).sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log(`    hosts: ${top.map(([h, n]) => `${h}:${n}`).join('  ')}`);
  return streams.length;
}
await streamRound('series round A', 'series', 'tt22248376:1:1');
await new Promise((r) => setTimeout(r, 8000));
await streamRound('series round B (refresh)', 'series', 'tt22248376:1:1');
await streamRound('movie round A', 'movie', 'tt5311514');
console.log('\nprobe2 done');
