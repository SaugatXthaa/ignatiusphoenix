#!/usr/bin/env node
// Task 642 verify — END-TO-END PRODUCTION VERIFICATION (no code changes here).
// Owner order: "its deployed check and verify everything end to end in production
// with multiple titles and multiple refreshes for streams and streams playability
// check for all sources streams. Make sure no errors for playbacks and no timingout
// from the users configured."
// Phases (argv[2]): wait | lanes | matrix | probe | telemetry
//   wait      — poll /health until version 1.9.463 boots (the Task-642 build proof)
//   lanes     — the freeze-storm acceptance: exercise the two FIXED lanes
//               (animekai + hindmovie via /debug/source) while sampling loopLag
//   matrix    — 5 titles x R1-R3 refresh walk, wall/count/source census + loopLag sampling
//   probe     — playability byte-probes of the stored converged cards (all source shapes)
//   telemetry — final /health + /debug/streamcache + /api/status census

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087'; // owner stored-config law (keys stay server-side)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EXPECT_VERSION = '1.9.463';
const BUDGET_MS = 45000;      // owner maxTimeout (confirmed 45 via /debug/configsync in prior verifies)
const WALL_FLAG_MS = 47000;   // flag threshold (budget + small client margin)

const TITLES = [
  { key: 'COTW',      label: 'The Call of the Wild (2020)', type: 'movie',  id: 'tt7504726' },
  { key: 'STEPS',     label: 'STEPS (2026)',                type: 'movie',  id: 'tt14413964' },
  { key: 'INCEPTION', label: 'Inception (2010)',            type: 'movie',  id: 'tt1375666' },
  { key: 'GOT',       label: 'Game of Thrones S1E1',        type: 'series', id: 'tt0944947:1:1' },
  { key: 'FRIEREN',   label: 'Frieren S1E1',                type: 'series', id: 'tmdb:209867:1:1' },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const streamUrl = (type, id) => `${BASE}/stremio/${UUID}/stream/${type}/${encodeURIComponent(id)}.json`;

// loopLag sampler — 1s cadence, returns { stop(), maxLastMs(), samples() }
function loopSampler() {
  let maxLast = 0; const marks = [];
  const hit = async () => {
    try {
      const r = await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
      const j = await r.json();
      const last = j.loopLag?.lastMs ?? 0;
      if (last > maxLast) maxLast = last;
      marks.push({ t: Date.now(), last, max10: j.loopLag?.max10minMs, spikes: j.loopLag?.spikes });
    } catch { /* sampler never breaks the phase */ }
  };
  const iv = setInterval(hit, 1000); iv.unref?.();
  return { stop: () => clearInterval(iv), maxLast: () => maxLast, marks: () => marks };
}

async function health() {
  const r = await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
  return r.json();
}

// ── phase: wait ──
async function phaseWait() {
  const deadline = Date.now() + 20 * 60 * 1000;
  while (Date.now() < deadline) {
    try {
      const h = await health();
      if (h.version === EXPECT_VERSION) {
        console.log(`DEPLOY CONFIRMED: version=${h.version} bootAt=${h.bootAt} uptime=${Math.round(h.uptime)}s`);
        console.log(`loopLag baseline: max10min=${h.loopLag?.max10minMs}ms spikes=${h.loopLag?.spikes}`);
        return;
      }
      console.log(`... version=${h.version} uptime=${Math.round(h.uptime)}s (waiting for ${EXPECT_VERSION})`);
    } catch (e) {
      console.log(`... /health unreachable (${String(e?.message || e).slice(0, 60)}) — deploy may be in flight`);
    }
    await sleep(20000);
  }
  console.log('TIMEOUT: deploy did not confirm within 20 minutes');
  process.exitCode = 1;
}

// ── phase: lanes ──
async function phaseLanes() {
  const before = await health();
  console.log(`BEFORE: max10min=${before.loopLag?.max10minMs} spikes=${before.loopLag?.spikes} loopStallRecent=${JSON.stringify(before.loopStallRecent || [])}`);
  const lanes = [
    { name: 'animekai (Task-642-fixed)', url: `${BASE}/debug/source/animekai?type=series&id=tmdb:209867:1:1&wait=20000` },
    { name: 'hindmovie (Task-642-fixed)', url: `${BASE}/debug/source/hindmovie?type=movie&id=tt1375666&wait=20000` },
  ];
  for (const lane of lanes) {
    const s = loopSampler();
    const t0 = Date.now();
    let out = null;
    try {
      const r = await fetch(lane.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) });
      out = await r.json();
    } catch (e) { out = { err: String(e?.message || e).slice(0, 80) }; }
    const wall = Date.now() - t0;
    s.stop();
    console.log(`LANE ${lane.name}: wall=${wall}ms count=${out.count ?? '-'} timedOut=${out.timedOut ?? '-'} err=${out.err || out.error || 'none'} maxLoopSampleDuring=${s.maxLast()}ms`);
  }
  const after = await health();
  console.log(`AFTER: max10min=${after.loopLag?.max10minMs} spikes=${after.loopLag?.spikes} loopStallRecent=${JSON.stringify(after.loopStallRecent || [])}`);
}

// ── phase: matrix ──
const SRC_RE = /PhoeniX|HubCloud|HubDrive|4KHDHub|MoviesDrive|CineCat|Vidlink|Vidfast|Vivarium|Devid|Atlanti|Vespera|Chione|Lyra|Theia|Helios|Moscow|Vidora|Gogo|AnimeGG|Asiantv|Onetouch|AnimeKai|Hindmovie|Anisnatch|Animesalt|Toonworld|Itachi|Anikoto|Animesuge|Anichan|Anivibe|Kadar|Cinesrc|Nikastream|Tenies|HDHub4u|MoviesHun|Katdrama|Bollyflix|Rogmovies|Moviesmod|Framex|Cinejoy|Nekowatch|Animecube|Cinelite|Vegamovies|Cinehd|Vidzee|Allwish|Castle|Movix|Desiflix|Dexter|Vidbolt|Filmpalast|Megakino|Kdrama|Imdb|Peckle|Aether|Hianime|Animegg|Movieblast|UhdMovies|Videasy|Streamx|Verhd|Rivestream|Cinewave|Watchseries|Necro|Vidsrc|Animeflix|2E?Hive|Anidoor|Animo|Anipm|Playimdb|Itachi|Animesdigital|Animekoto|FourKhd|Wishonly|Coflix|Veev|Vidmoly|Waaw|Unlimplay|Vidsrcme|Uqload|Supervideo|Mixdrop|Vidsonic|Vidara|Streamembed|Savefiles|Filemoon|Fsst|Hdstream|Lulustream|Vidking|Directstream|Vidhawk|Hblinks|Doodstream|Dropload|Fembed|Speedy/i;

function cardFamily(s) {
  const nm = `${s.name || ''} ${s.title || ''}`;
  // the brand prefix ("PhoeniX") is on every card — the SOURCE label is another token in the string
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
  try { prev = JSON.parse(fs.readFileSync('/tmp/task642_matrix_cards.json', 'utf8')); } catch { /* fresh */ }
  const store = { ...prev };
  const keys = subsetArg ? subsetArg.split(',') : TITLES.map((t) => t.key);
  const titles = TITLES.filter((t) => keys.includes(t.key));
  for (const t of titles) {
    console.log(`\n=== ${t.key} — ${t.label} (${t.type}:${t.id}) ===`);
    store[t.key] = { ...t, rounds: [], lastStreams: [] };
    const s = loopSampler();
    for (let r = 1; r <= 3; r++) {
      const res = await streamRound(t.type, t.id);
      store[t.key].lastStreams = res.streams.length ? res.streams : store[t.key].lastStreams;
      store[t.key].rounds.push({ r, status: res.status, wall: res.wall, count: res.count, err: res.err, errCards: res.errCards, maxLoopDuring: s.maxLast() });
      const flag = res.wall > WALL_FLAG_MS ? `  << WALL>${WALL_FLAG_MS / 1000}s FLAG` : '';
      console.log(`R${r}: status=${res.status} wall=${res.wall}ms count=${res.count} loopSampleMax=${s.maxLast()}ms errCards=${res.errCards ?? 0} ${res.err || ''}${flag}`);
      if (res.count) console.log(`    sources: ${sourceCensus(res.streams)}`);
    }
    s.stop();
  }
  fs.writeFileSync('/tmp/task642_matrix_cards.json', JSON.stringify(store, null, 1));
  console.log('\ncards stored to /tmp/task642_matrix_cards.json');
}

// ── phase: probe ──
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

const PLAYER_IP_CLASSES = /imdbplay|playimdb|hls\.lol|vidbox|streamtape|dood/i; // documented player-IP delivery / WAF egress classes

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

// dedup key = the delivery SHAPE + upstream host (what the player actually fetches)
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
  const store = JSON.parse(fs.readFileSync('/tmp/task642_matrix_cards.json', 'utf8'));
  const seen = new Map(); // shape|host -> probed count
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
  console.log(`LOOP: max10min=${h.loopLag?.max10minMs}ms spikes=${h.loopLag?.spikes} last=${h.loopLag?.lastMs}ms loopStallRecent=${JSON.stringify(h.loopStallRecent || [])}`);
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

const phase = process.argv[2] || 'wait';
const arg3 = process.argv[3];
if (phase === 'wait') await phaseWait();
else if (phase === 'lanes') await phaseLanes();
else if (phase === 'matrix') await phaseMatrix(arg3);
else if (phase === 'probe') await phaseProbe(Number(arg3) || 1);
else if (phase === 'telemetry') await phaseTelemetry();
else { console.log(`unknown phase ${phase}`); process.exitCode = 1; }
