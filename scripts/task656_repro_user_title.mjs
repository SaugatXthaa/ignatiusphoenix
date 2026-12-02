#!/usr/bin/env node
// Task 656 repro — the owner's live complaint on prod 1.9.474 (trace 1a2363b88a97b3e1):
// "refreshed more than 4, 5 times and only 5-6 streams from 2-3 sources".
// The loopStallRecent ring already shows their 4 refreshes of movie tt29355505 at
// ~10:18Z riding 8.7s/5.9s stalls, with an SWR store landing at 10:18:19.
// This repro walks the EXACT title 5 sequential refreshes (the owner's shape),
// records per-round wall/count/census, snapshots /debug/streamcache before+after,
// then fires ONE /debug/stream live resolve (bypasses the serve path) to compare
// what the pipeline CAN deliver vs what the serve path returns.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TYPE = 'movie';
const ID = 'tt29355505';
const ROUNDS = 5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const streamUrl = `${BASE}/stremio/${UUID}/stream/${TYPE}/${ID}.json`;

// census regex lifted verbatim from task644_e2e_verify.mjs (same counting law)
const SRC_RE = /PhoeniX|HubCloud|HubDrive|4KHDHub|MoviesDrive|CineCat|Vidlink|Vidfast|Vivarium|Devid|Atlanti|Vespera|Chione|Lyra|Theia|Helios|Moscow|Vidora|Gogo|AnimeGG|Asiantv|Onetouch|AnimeKai|Hindmovie|Anisnatch|Animesalt|Toonworld|Itachi|Anikoto|Animesuge|Anichan|Anivibe|Kadar|Cinesrc|Nikastream|Tenies|HDHub4u|MoviesHun|Katdrama|Bollyflix|Rogmovies|Moviesmod|Framex|Cinejoy|Nekowatch|Animecube|Cinelite|Vegamovies|Cinehd|Vidzee|Allwish|Castle|Movix|Desiflix|Dexter|Vidbolt|Filmpalast|Megakino|Kdrama|Imdb|Peckle|Aether|Hianime|Animegg|Movieblast|UhdMovies|Videasy|Streamx|Verhd|Rivestream|Cinewave|Watchseries|Necro|Vidsrc|Animeflix|2E?Hive|Anidoor|Animo|Anipm|Playimdb|Animesdigital|Animekoto|FourKhd|Wishonly|Coflix|Veev|Vidmoly|Waaw|Unlimplay|Vidsrcme|Uqload|Supervideo|Mixdrop|Vidsonic|Vidara|Streamembed|Savefiles|Filemoon|Fsst|Hdstream|Lulustream|Vidking|Directstream|Vidhawk|Hblinks|Doodstream|Dropload|Fembed|Speedy/i;

function cardFamily(s) {
  const nm = `${s.name || ''} ${s.title || ''}`;
  const hits = String(nm).match(SRC_RE) || [];
  const real = hits.find((h) => !/^phoenix$/i.test(h));
  if (real) return real;
  const lines = String(s.name || s.title || '').split(/\n/);
  return (lines[1] || lines[0] || 'other').trim().slice(0, 20);
}
function sourceCensus(streams) {
  const labels = {};
  for (const s of streams) {
    const key = cardFamily(s);
    labels[key] = (labels[key] || 0) + 1;
  }
  return Object.entries(labels).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(', ') || '-';
}

// stall watcher: 3s /health cadence, diff loopStallRecent by `at`
const seenStalls = new Set();
const newStalls = [];
let watcherOn = true;
let maxLast = 0;
async function watcher() {
  while (watcherOn) {
    try {
      const h = await (await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })).json();
      const last = h.loopLag?.lastMs ?? 0;
      if (last > maxLast) maxLast = last;
      for (const st of h.loopStallRecent || []) {
        if (!seenStalls.has(st.at)) {
          seenStalls.add(st.at);
          newStalls.push(st);
          console.log(`  [watcher] NEW stall: at=${st.at} lagMs=${st.lagMs} sweepRunning=${st.sweep?.sweepRunning} routes=${JSON.stringify(st.routes || []).slice(0, 120)}`);
        }
      }
    } catch { /* never break */ }
    await sleep(3000);
  }
}

async function streamRound(rn) {
  const t0 = Date.now();
  try {
    const r = await fetch(streamUrl, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(100000) });
    const ms = Date.now() - t0;
    if (!r.ok) return { status: r.status, wall: ms, count: 0, streams: [] };
    const j = await r.json();
    const streams = j.streams || [];
    return { status: 200, wall: ms, count: streams.length, streams };
  } catch (e) {
    return { status: 0, wall: Date.now() - t0, count: 0, streams: [], err: String(e?.message || e).slice(0, 80) };
  }
}

async function scSnapshot(tag) {
  try {
    const j = await (await fetch(`${BASE}/debug/streamcache`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) })).json();
    const swr = j.swr || {};
    const mem = j.mem || {};
    const line = `swr[h=${swr.hits} m=${swr.misses} st=${swr.stores} mSt=${swr.mergedStores} rf=${swr.refreshes} rfFail=${swr.refreshFails} rfDedup=${swr.refreshDeduped} ufd=${swr.urlFreshDrops} staleMost=${swr.staleMostDropped ?? '-'} entries=${swr.entries}] mem[h=${mem.hits} m=${mem.misses} keys=${mem.keys} entries=${mem.entries}] eager[${JSON.stringify(j.eager)}] writes[q=${j.writesQueued} ok=${j.writesOk} fail=${j.writesFailed}]`;
    console.log(`[${tag}] ${line}`);
    return j;
  } catch (e) {
    console.log(`[${tag}] streamcache fetch failed: ${e.message}`);
    return null;
  }
}

const w = watcher();
(async () => {
  console.log(`=== TASK 656 REPRO — ${TYPE}:${ID} x${ROUNDS} sequential refreshes (owner shape) ===`);
  const before = await scSnapshot('before');

  for (let r = 1; r <= ROUNDS; r++) {
    const res = await streamRound(r);
    const flag = res.wall > 47000 ? '  << WALL>47s FLAG' : '';
    console.log(`R${r}: status=${res.status} wall=${res.wall}ms count=${res.count} ${res.err || ''}${flag}`);
    if (res.count) {
      console.log(`    sources: ${sourceCensus(res.streams)}`);
      const names = res.streams.slice(0, 10).map((s) => String(s.name || s.title || '').replace(/\n/g, ' | ').slice(0, 60));
      for (const n of names) console.log(`      card: ${n}`);
    }
    const fs = await import('node:fs');
    fs.writeFileSync(`/tmp/task656_round${r}.json`, JSON.stringify(res.streams, null, 1));
    await sleep(2000);
  }
  const after = await scSnapshot('after');
  if (before && after) {
    const d = (a, b, k) => (b?.[k] ?? 0) - (a?.[k] ?? 0);
    console.log(`DELTAS: swr hits+${d(before.swr, after.swr, 'hits')} misses+${d(before.swr, after.swr, 'misses')} stores+${d(before.swr, after.swr, 'stores')} mergedStores+${d(before.swr, after.swr, 'mergedStores')} refreshes+${d(before.swr, after.swr, 'refreshes')} refreshFails+${d(before.swr, after.swr, 'refreshFails')} refreshDeduped+${d(before.swr, after.swr, 'refreshDeduped')} urlFreshDrops+${d(before.swr, after.swr, 'urlFreshDrops')} staleMostDropped+${d(before.swr, after.swr, 'staleMostDropped')} | mem hits+${d(before.mem, after.mem, 'hits')} misses+${d(before.mem, after.mem, 'misses')} | writes ok+${d(before, after, 'writesOk')} fail+${d(before, after, 'writesFailed')}`);
  }

  // the comparison leg: ONE live resolve through /debug/stream (bypasses serve path)
  console.log(`\n=== LIVE-RESOLVE COMPARISON via /debug/stream?type=${TYPE}&id=${ID}&max_timeout=45 ===`);
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/stream?type=${TYPE}&id=${encodeURIComponent(ID)}&max_timeout=45`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120000) });
    const wall = Date.now() - t0;
    const j = await r.json();
    const streams = j.streams || [];
    console.log(`live: status=${r.status} wall=${wall}ms count=${streams.length} sourceCount=${j.sourceCount ?? j.debug?.sourceCount ?? '-'}`);
    if (streams.length) console.log(`  sources: ${sourceCensus(streams)}`);
    const fs = await import('node:fs');
    fs.writeFileSync('/tmp/task656_live.json', JSON.stringify(j, null, 1));
    const dbgKeys = j.debug ? Object.keys(j.debug) : [];
    if (dbgKeys.length) console.log(`  debug keys: ${dbgKeys.join(',')}`);
  } catch (e) {
    console.log(`live resolve failed: ${String(e?.message || e).slice(0, 100)} (wall=${Date.now() - t0}ms)`);
  }

  watcherOn = false;
  await sleep(3400);
  console.log(`\nwatcher: maxLast=${maxLast}ms newStalls=${newStalls.length}`);
  console.log('done');
  process.exit(0);
})();
