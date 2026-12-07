#!/usr/bin/env node
// Task 644 verify — END-TO-END PRODUCTION VERIFICATION of the deployed 1.9.464
// (the verdict-gate-off-loop build). Owner order: "Do a production verify pass
// on the deployed 1.9.464 — confirm the boot, walk titles/refreshes, and read
// loopStallRecent through a live sweep window."
// Harness doctrine = task642_e2e_verify.mjs, upgraded for the 1.9.464 order:
// the sampler now diff-tracks /health loopStallRecent entries (by `at`) so any
// NEW >=5s stall appearing DURING the walk/burst is caught, and records the
// sweep state per sample (proving the walk rode a live sweep window).
// Phases (argv[2]): boot | matrix | burst | subs | probe | telemetry
//   boot      — full /health snapshot: version must be 1.9.464 (Task-644 build)
//   matrix    — 5 titles x R1-R3 refresh walk, wall/count/census + stall watch
//   burst     — 4 concurrent /debug/stream cold resolves (Task-643 storm shape)
//               while a sweep runs, with the stall watcher running
//   subs      — /debug/subs sanity: the subtitle verdict lane still delivers
//               candidates after the Task-644 verify-protocol move
//   probe     — playability byte-probes of the stored converged cards
//   telemetry — final /health + /debug/streamcache + /api/status census

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087'; // owner stored-config law (keys stay server-side)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EXPECT_VERSION = '1.9.484';
const BUDGET_MS = 45000;      // owner maxTimeout (confirmed 45 via /debug/configsync in prior verifies)
const WALL_FLAG_MS = 47000;   // flag threshold (budget + small client margin)

const TITLES = [
  { key: 'COTW',      label: 'The Call of the Wild (2020)', type: 'movie',  id: 'tt7504726' },
  { key: 'STEPS',     label: 'STEPS (2026)',                type: 'movie',  id: 'tt14413964' },
  { key: 'INCEPTION', label: 'Inception (2010)',            type: 'movie',  id: 'tt1375666' },
  { key: 'GOT',       label: 'Game of Thrones S1E1',        type: 'series', id: 'tt0944947:1:1' },
  { key: 'FRIEREN',   label: 'Frieren S1E1',                type: 'series', id: 'tmdb:209867:1:1' },
];

// Task-643 storm-shape roster: fresh cold resolves fired CONCURRENTLY on top of
// a running sweep — the exact shape whose pre-fix loopStallRecent class was
// 6.0-18.5s stalls.
const BURST_TITLES = [
  { label: 'Shawshank',    type: 'movie',  id: 'tt0111161' },
  { label: 'Matrix',       type: 'movie',  id: 'tt0133093' },
  { label: 'Se7en',        type: 'movie',  id: 'tt0114369' },
  { label: 'PulpFiction',  type: 'movie',  id: 'tt0110912' },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const streamUrl = (type, id) => `${BASE}/stremio/${UUID}/stream/${type}/${encodeURIComponent(id)}.json`;

async function health() {
  const r = await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
  return r.json();
}

// ── stall watcher: 2s /health cadence; diffs loopStallRecent by `at`; ──
// records loopLag.lastMs max + the sweep state per sample.
function stallWatcher(tag) {
  const seen = new Set();
  let maxLast = 0;
  let samples = 0;
  let sweepOn = 0;
  let maxActiveProbes = 0;
  const newStalls = [];
  const marks = [];
  const hit = async () => {
    try {
      const h = await health();
      const last = h.loopLag?.lastMs ?? 0;
      if (last > maxLast) maxLast = last;
      samples++;
      const sw = h.sweep || {};
      if (sw.sweepRunning) sweepOn++;
      if ((sw.activeProbes || 0) > maxActiveProbes) maxActiveProbes = sw.activeProbes || 0;
      for (const st of h.loopStallRecent || []) {
        if (!seen.has(st.at)) {
          seen.add(st.at);
          newStalls.push({ caughtAt: new Date().toISOString(), ...st });
          console.log(`  [${tag}] NEW loopStallRecent entry: at=${st.at} lagMs=${st.lagMs} sweepRunning=${st.sweep?.sweepRunning} activeProbes=${st.sweep?.activeProbes} routes=${JSON.stringify(st.routes || []).slice(0, 160)}`);
        }
      }
      marks.push({ t: Date.now(), last, max10: h.loopLag?.max10minMs, sweepRunning: !!sw.sweepRunning, sweepCount: sw.sweepCount, activeProbes: sw.activeProbes });
    } catch { /* watcher never breaks the phase */ }
  };
  const iv = setInterval(hit, 2000); iv.unref?.();
  hit();
  return {
    stop: () => clearInterval(iv),
    maxLast: () => maxLast,
    newStalls: () => newStalls,
    summary: () => `${samples} samples, sweepRunning in ${sweepOn}/${samples}, maxActiveProbes=${maxActiveProbes}, maxLoopSample=${maxLast}ms, NEW stalls=${newStalls.length}`,
  };
}

// ── phase: boot ──
async function phaseBoot() {
  const h = await health();
  const ok = h.version === EXPECT_VERSION;
  console.log(`BOOT: version=${h.version} bootAt=${h.bootAt} uptime=${Math.round(h.uptime)}s (${(h.uptime / 3600).toFixed(2)}h) expected=${EXPECT_VERSION} => ${ok ? 'CONFIRMED' : 'MISMATCH <<'}`);
  console.log(`LOOP: max10min=${h.loopLag?.max10minMs}ms spikes=${h.loopLag?.spikes} last=${h.loopLag?.lastMs}ms`);
  console.log(`SWEEP: ${JSON.stringify(h.sweep)}`);
  console.log(`loopStallRecent visible buffer (last ${h.loopStallRecent?.length ?? 0} of ring):`);
  for (const st of h.loopStallRecent || []) {
    console.log(`  ${st.at} lagMs=${st.lagMs} sweepRunning=${st.sweep?.sweepRunning} sweepCount=${st.sweep?.sweepCount} activeProbes=${st.sweep?.activeProbes}`);
  }
  console.log(`MEM: rss=${h.memoryMB?.rss}MB heapUsed=${h.memoryMB?.heapUsed}MB`);
  if (!ok) process.exitCode = 1;
}

// ── phase: matrix ──
const SRC_RE = /PhoeniX|HubCloud|HubDrive|4KHDHub|MoviesDrive|CineCat|Vidlink|Vidfast|Vivarium|Devid|Atlanti|Vespera|Chione|Lyra|Theia|Helios|Moscow|Vidora|Gogo|AnimeGG|Asiantv|Onetouch|AnimeKai|Hindmovie|Anisnatch|Animesalt|Toonworld|Itachi|Anikoto|Animesuge|Anichan|Anivibe|Kadar|Cinesrc|Nikastream|Tenies|HDHub4u|MoviesHun|Katdrama|Bollyflix|Rogmovies|Moviesmod|Framex|Cinejoy|Nekowatch|Animecube|Cinelite|Vegamovies|Cinehd|Vidzee|Allwish|Castle|Movix|Desiflix|Dexter|Vidbolt|Filmpalast|Megakino|Kdrama|Imdb|Peckle|Aether|Hianime|Animegg|Movieblast|UhdMovies|Videasy|Streamx|Verhd|Rivestream|Cinewave|Watchseries|Necro|Vidsrc|Animeflix|2E?Hive|Anidoor|Animo|Anipm|Playimdb|Itachi|Animesdigital|Animekoto|FourKhd|Wishonly|Coflix|Veev|Vidmoly|Waaw|Unlimplay|Vidsrcme|Uqload|Supervideo|Mixdrop|Vidsonic|Vidara|Streamembed|Savefiles|Filemoon|Fsst|Hdstream|Lulustream|Vidking|Directstream|Vidhawk|Hblinks|Doodstream|Dropload|Fembed|Speedy/i;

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

async function streamRound(type, id) {
  const t0 = Date.now();
  try {
    const r = await fetch(streamUrl(type, id), { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(100000) });
    const ms = Date.now() - t0;
    if (!r.ok) return { status: r.status, wall: ms, count: 0, streams: [], err: 'http-' + r.status };
    const j = await r.json();
    const streams = j.streams || [];
    const errCards = streams.filter((s) => /error|failed/i.test(`${s.name || ''} ${s.title || ''}`) && !/debloon|errorless/i.test(`${s.name || ''}`));
    return { status: 200, wall: ms, count: streams.length, streams, errCards: errCards.length };
  } catch (e) {
    return { status: 0, wall: Date.now() - t0, count: 0, streams: [], err: String(e?.message || e).slice(0, 80) };
  }
}

async function phaseMatrix(subsetArg) {
  const fs = await import('node:fs');
  let prev = {};
  try { prev = JSON.parse(fs.readFileSync('/tmp/task644_matrix_cards.json', 'utf8')); } catch { /* fresh */ }
  const store = { ...prev };
  const keys = subsetArg ? subsetArg.split(',') : TITLES.map((t) => t.key);
  const titles = TITLES.filter((t) => keys.includes(t.key));
  for (const t of titles) {
    console.log(`\n=== ${t.key} — ${t.label} (${t.type}:${t.id}) ===`);
    store[t.key] = { ...t, rounds: [], lastStreams: [] };
    const s = stallWatcher(t.key);
    for (let r = 1; r <= 3; r++) {
      const res = await streamRound(t.type, t.id);
      store[t.key].lastStreams = res.streams.length ? res.streams : store[t.key].lastStreams;
      store[t.key].rounds.push({ r, status: res.status, wall: res.wall, count: res.count, err: res.err, errCards: res.errCards, maxLoopDuring: s.maxLast() });
      const flag = res.wall > WALL_FLAG_MS ? `  << WALL>${WALL_FLAG_MS / 1000}s FLAG` : '';
      console.log(`R${r}: status=${res.status} wall=${res.wall}ms count=${res.count} errCards=${res.errCards ?? 0} ${res.err || ''}${flag}`);
      if (res.count) console.log(`    sources: ${sourceCensus(res.streams)}`);
    }
    s.stop();
    console.log(`  watcher: ${s.summary()}`);
  }
  fs.writeFileSync('/tmp/task644_matrix_cards.json', JSON.stringify(store, null, 1));
  console.log('\ncards stored to /tmp/task644_matrix_cards.json');
}

// ── phase: burst — Task-643 storm shape: 4 concurrent cold resolves on top of
// a running sweep, stall watcher running the whole time. ──
async function phaseBurst() {
  const s = stallWatcher('burst');
  const t0 = Date.now();
  const jobs = BURST_TITLES.map(async (t) => {
    const st = Date.now();
    try {
      const u = `${BASE}/debug/stream?type=${t.type}&id=${encodeURIComponent(t.id)}&max_timeout=45`;
      const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(100000) });
      const j = await r.json();
      return { label: t.label, wall: Date.now() - st, status: r.status, count: (j.streams || []).length, src: j.sourceCount ?? j.debug?.sourceCount ?? '-' };
    } catch (e) {
      return { label: t.label, wall: Date.now() - st, status: 0, count: 0, src: '-', err: String(e?.message || e).slice(0, 60) };
    }
  });
  const results = await Promise.all(jobs);
  console.log(`BURST (4 concurrent cold resolves, max_timeout=45):`);
  for (const r of results) {
    const flag = r.wall > WALL_FLAG_MS ? '  << WALL FLAG' : '';
    console.log(`  ${r.label}: status=${r.status} wall=${r.wall}ms count=${r.count} sourceCount=${r.src} ${r.err || ''}${flag}`);
  }
  // post-burst observation tail: catch stalls that land just after the burst
  await sleep(30000);
  s.stop();
  console.log(`burst window wall=${Date.now() - t0}ms; watcher: ${s.summary()}`);
}

// ── phase: subs — the subtitle verdict lane (Task-644's own lane) still
// delivers candidates through the worker verify protocol. ──
async function phaseSubs() {
  const t0 = Date.now();
  try {
    const u = `${BASE}/debug/subs?type=series&id=${encodeURIComponent('tmdb:209867:1:1')}`;
    const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(280000) });
    const j = await r.json();
    const wall = Date.now() - t0;
    console.log(`SUBS (Frieren S1E1 via /debug/subs): status=${r.status} wall=${wall}ms count=${j.count} timedOut=${j.timedOut} durationMs=${j.durationMs}`);
    console.log(`  byProvider: ${JSON.stringify(j.byProvider || {}).slice(0, 300)}`);
    const ok = r.status === 200 && j.timedOut === false && (j.count || 0) > 0;
    console.log(`  verdict lane: ${ok ? 'DELIVERING (verdict/fingerprint path serving candidates)' : (j.timedOut ? 'ENGINE TIMED OUT (engine wall, not a verdict-path failure)' : 'HONEST ZERO')}`);
    const w = await new Promise(async (res) => { const s = stallWatcher('subs-tail'); await sleep(10000); s.stop(); res(s.summary()); });
    console.log(`  post-subs watcher: ${w}`);
    if (!ok) process.exitCode = 1;
  } catch (e) {
    console.log(`SUBS: err ${String(e?.message || e).slice(0, 100)}`);
    process.exitCode = 1;
  }
}

// ── phase: probe (Task-642 logic verbatim) ──
function sniff(buf) {
  if (!buf || buf.length < 8) return 'short';
  const hex = (n) => [...buf.slice(0, n)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const txt = buf.slice(0, 64).toString('latin1');
  if (hex(4) === '1a45dfa3') return 'matroska-ebml';
  if (buf.slice(4, 8).toString('latin1') === 'ftyp') return 'mp4-ftyp';
  if (txt.startsWith('#EXTM3U')) return 'hls-m3u8';
  if (txt.startsWith('<?xml') || txt.includes('<MPD')) return 'dash-mpd';
  if (buf[0] === 0x47) return 'mpegts-0x47';
  if (txt.startsWith('ID3') || txt.startsWith('\xff\xfb')) return 'mp3';
  if (txt.startsWith('OggS')) return 'ogg';
  if (txt.startsWith('RIFF')) return 'riff';
  if (txt.startsWith('fLaC')) return 'flac';
  if (/<!doctype html|<html/i.test(txt)) return 'html-page';
  return `unknown:${hex(8)}`;
}

const PLAYER_IP_CLASSES = /imdbplay|playimdb|hls\.lol|vidbox|streamtape|dood/i;

async function probeUrl(u, tag) {
  try {
    const r = await fetch(u, { headers: { 'User-Agent': UA, Range: 'bytes=0-1023', Referer: BASE }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (!loc) return { tag, status: r.status, verdict: 'FAIL', note: '3xx no location' };
      return probeUrl(new URL(loc, u).toString(), tag + '>redirect');
    }
    const buf = Buffer.from(await (await r.arrayBuffer()));
    const magic = sniff(buf);
    const pass = r.status === 200 || r.status === 206;
    const okMagic = !/^(html-page|short|unknown)/.test(magic);
    const verdict = pass && okMagic ? 'PASS' : (pass && magic === 'html-page' ? 'FAIL' : (r.status === 403 && PLAYER_IP_CLASSES.test(u) ? 'FAIL(player-ip-class)' : 'FAIL'));
    return { tag, status: r.status, magic, bytes: buf.length, verdict, cr: r.headers.get('content-range') || '' };
  } catch (e) {
    return { tag, status: 0, verdict: 'FAIL', note: String(e?.message || e).slice(0, 60) };
  }
}

function urlShapeHost(u) {
  try {
    const url = new URL(u);
    if (url.pathname.startsWith('/range-proxy') || url.pathname === '/proxy' || url.pathname.startsWith('/proxy/')) {
      const inner = url.searchParams.get('url') || '';
      let host = '-'; try { host = new URL(inner).host; } catch { }
      return { shape: url.pathname.includes('range') ? 'range-proxy' : 'proxy', host };
    }
    if (url.pathname.startsWith('/dl/')) {
      let host = '-'; let r = '-';
      try { const p = JSON.parse(Buffer.from(url.pathname.slice(4), 'base64').toString('utf8')); r = p.r || '-'; try { host = new URL(p.u || '').host; } catch { } } catch { }
      return { shape: `dl(${r})`, host };
    }
    return { shape: 'direct', host: url.host };
  } catch { return { shape: 'bad-url', host: '-' }; }
}

async function phaseProbe(maxPerSource = 1) {
  const fs = await import('node:fs');
  const store = JSON.parse(fs.readFileSync('/tmp/task644_matrix_cards.json', 'utf8'));
  const seen = new Map();
  const results = [];
  for (const [key, t] of Object.entries(store)) {
    console.log(`\n=== ${key} — probing representative cards ===`);
    for (const s of t.lastStreams || []) {
      const url = s.url || '';
      if (!/^https?:/.test(url)) continue;
      const { shape, host } = urlShapeHost(url);
      const fam = `${shape}@${host}`;
      const n = seen.get(fam) || 0;
      if (n >= maxPerSource) continue;
      seen.set(fam, n + 1);
      let res;
      if (/\/dl\//.test(url)) {
        res = await probeUrl(url, `${key}/${fam}/dl-walk`);
      } else {
        res = await probeUrl(url, `${key}/${fam}`);
      }
      results.push(res);
      console.log(`  ${res.verdict}  ${res.tag}  status=${res.status} magic=${res.magic || '-'} ${res.note || res.cr || ''}`);
      await sleep(400);
    }
  }
  const pass = results.filter((r) => r.verdict === 'PASS').length;
  const fail = results.filter((r) => r.verdict.startsWith('FAIL')).length;
  const playerIp = results.filter((r) => r.verdict === 'FAIL(player-ip-class)').length;
  console.log(`\nPROBE TOTAL: ${results.length} probed, PASS=${pass} FAIL=${fail - playerIp} FAIL(player-ip documented class)=${playerIp}`);
}

// ── phase: telemetry ──
async function phaseTelemetry() {
  const h = await health();
  console.log(`HEALTH: version=${h.version} uptime=${Math.round(h.uptime)}s rss=${h.memoryMB?.rss}MB heapUsed=${h.memoryMB?.heapUsed}MB`);
  console.log(`LOOP: max10min=${h.loopLag?.max10minMs}ms spikes=${h.loopLag?.spikes} last=${h.loopLag?.lastMs}ms`);
  console.log(`SWEEP: ${JSON.stringify(h.sweep)}`);
  console.log(`loopStallRecent visible buffer (last ${h.loopStallRecent?.length ?? 0}):`);
  for (const st of h.loopStallRecent || []) {
    console.log(`  ${st.at} lagMs=${st.lagMs} sweepRunning=${st.sweep?.sweepRunning} sweepCount=${st.sweep?.sweepCount} activeProbes=${st.sweep?.activeProbes}`);
  }
  try {
    const r = await fetch(`${BASE}/debug/streamcache`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
    const j = await r.json();
    console.log(`STREAMCACHE: swr=${JSON.stringify(j.swr || {})} rows=${j.rowCount ?? j.rows ?? '-'} lastError=${String(j.lastError || 'none').slice(0, 60)}`);
  } catch (e) { console.log(`STREAMCACHE: unreachable ${String(e?.message || e).slice(0, 60)}`); }
  try {
    const r = await fetch(`${BASE}/api/status`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) });
    const j = await r.json();
    const provs = Object.values(j.providers || {});
    const up = provs.filter((p) => p.status === 'up').length;
    console.log(`PROVIDERS: ${provs.length} monitored, ${up} up, ${provs.length - up} down/recheck`);
  } catch (e) { console.log(`API/STATUS: unreachable ${String(e?.message || e).slice(0, 60)}`); }
}

const phase = process.argv[2] || 'boot';
const arg3 = process.argv[3];
if (phase === 'boot') await phaseBoot();
else if (phase === 'matrix') await phaseMatrix(arg3);
else if (phase === 'burst') await phaseBurst();
else if (phase === 'subs') await phaseSubs();
else if (phase === 'probe') await phaseProbe(Number(arg3) || 1);
else if (phase === 'telemetry') await phaseTelemetry();
else { console.log(`unknown phase ${phase}`); process.exitCode = 1; }
