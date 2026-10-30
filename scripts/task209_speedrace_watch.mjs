// Task 209 — speedracelight edge sentinel (cineby / videasy / videasyto).
//
// Context: all three sources hit api.speedracelight.com — GET /seed?mediaId=
// <tmdbId> → { seed }, then per-provider sources-with-title endpoints. The
// edge 502s in windows (Task 148 health audit: "speedracelight seed 502
// self-heals — cineby/videasy/videasyto recover when the edge heals"). The
// sources need NO code change to recover — this sentinel watches for the
// heal and auto-tracks the NEXT DOMAIN ROTATION (the family's known
// adversarial-rotation class: zxcstream 9 route rotations, movielinkbd
// subdomain family, moviesdrive TLD family).
//
// What a cycle does:
//   1. EDGE probe — GET api.speedracelight.com/seed?mediaId=27205 (Inception)
//      with the vidking.net Origin/Referer the modules send. Classifies:
//        SEED_OK          200 + seed (edge healthy)
//        HTTP_<n>         502/403/… (self-heal window when 502)
//        DNS_FAIL / TIMEOUT / TLS — possible rotation signals
//   2. ADDON probes — prod /debug/source/{cineby,videasy,videasyto}
//      ?type=movie&id=tmdb:27205. count>0 = end-to-end recovery.
//   3. VERDICT:
//        RECOVERED_END_TO_END    any addon count>0
//        EDGE_UP_ADDON_PENDING   seed OK but all addons 0
//        EDGE_DOWN_SELFHEAL      seed 502/429 (documented self-recover class)
//        EDGE_DOWN_OTHER         DNS fail / TLS / other → rotation suspect
//   4. ROTATION AUTO-TRACK — on EDGE_DOWN_OTHER (and every 12th cycle while
//      down), run the discovery pass:
//        a. fetch the vidking.net homepage + first player bundle
//           (VideoPlayer-*.js — the bundle Task 40 RE'd the API from)
//        b. extract https://api.<host> candidates + bare speedracelight-like
//           hosts; probe each candidate's /seed (max 5, 8s cap)
//        c. any candidate answering with a valid seed is recorded in the
//           history JSON as a rotation event {at, from, to, evidence} and
//           printed with a "PATCH ME" pointer at src/nuvio/{cineby,videasy,
//           videasyto}.cjs SPEEDRACELIGHT_API_BASE / WINGS_API_BASE.
//
// History: scripts/task209_speedrace_watch.json — bounded 240-cycle history,
// firstRecoveryAt, rotations[], edge classes per cycle.
// Usage:
//   node scripts/task209_speedrace_watch.mjs              # single cycle
//   node scripts/task209_speedrace_watch.mjs --watch N    # N cycles, 5min apart
// Exit: 0 = recovered end-to-end, 1 = still down, 2 = probe error.

import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'task209_speedrace_watch.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

const API = 'https://api.speedracelight.com';
const SRL_HEADERS = {
  'Origin': 'https://www.vidking.net',
  'Referer': 'https://www.vidking.net/',
  'User-Agent': UA,
  'Accept': 'application/json, text/plain, */*',
};
const ADDONS = ['cineby', 'videasy', 'videasyto'];
const TMDB_MOVIE = 'tmdb:27205'; // Inception
const SEED_MEDIA_ID = '27205';

const KNOWN_API_HOSTS = new Set(['api.speedracelight.com']);

async function fetchWithTimeout(url, opts = {}, timeoutMs = 15000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

// ─── edge probe ──────────────────────────────────────────────────────────────
async function probeEdge() {
  const t0 = Date.now();
  const entry = { url: `${API}/seed?mediaId=${SEED_MEDIA_ID}` };
  try {
    const res = await fetchWithTimeout(`${API}/seed?mediaId=${SEED_MEDIA_ID}`, { headers: SRL_HEADERS }, 12000);
    entry.status = res.status;
    entry.ms = Date.now() - t0;
    if (res.status === 200) {
      const body = await res.text();
      try {
        const json = JSON.parse(body);
        entry.seed = typeof json.seed === 'string' && json.seed.length > 4;
      } catch { entry.seed = false; }
    }
  } catch (e) {
    const code = String(e?.cause?.code || e?.name || e.message || e);
    entry.error = code.slice(0, 60);
    entry.cls = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED/.test(code) ? 'DNS_FAIL'
      : /ABORT|TIMEOUT/.test(code) ? 'TIMEOUT' : 'OTHER';
    entry.ms = Date.now() - t0;
  }
  return entry;
}

// ─── addon probes ────────────────────────────────────────────────────────────
async function probeAddon(id) {
  const t0 = Date.now();
  try {
    const res = await fetchWithTimeout(`${PROD}/debug/source/${id}?type=movie&id=${TMDB_MOVIE}`, {}, 90000);
    const d = await res.json();
    const seedLog = (d.logs || []).find((l) => /Seed HTTP|seed|502|403/i.test(l)) || '';
    return {
      count: d.count ?? null,
      ms: d.durationMs ?? (Date.now() - t0),
      error: (d.error || '').slice(0, 100) || null,
      log: String(seedLog).slice(0, 140),
    };
  } catch (e) {
    return { count: null, ms: Date.now() - t0, error: String(e.message || e).slice(0, 100), log: '' };
  }
}

// ─── rotation discovery ──────────────────────────────────────────────────────
async function discoverRotationCandidates() {
  const candidates = new Set();
  try {
    // vidking player bundle — the exact bundle Task 40 RE'd the API base from
    const home = await fetchWithTimeout('https://www.vidking.net/', { headers: { 'User-Agent': UA } }, 12000).then((r) => r.text()).catch(() => '');
    const bundles = [...home.matchAll(/(?:src|href)=["']([^"']*VideoPlayer[^"']*\.js)["']/gi)].map((m) => new URL(m[1], 'https://www.vidking.net/').href);
    const toFetch = bundles.slice(0, 2);
    if (home && !toFetch.length) {
      // SPA shell — also scan the home HTML itself
      for (const m of home.matchAll(/https:\/\/api\.[a-z0-9-]+\.[a-z.]{2,6}/gi)) candidates.add(m[0]);
    }
    for (const b of toFetch) {
      const js = await fetchWithTimeout(b, { headers: { 'User-Agent': UA } }, 15000).then((r) => r.text()).catch(() => '');
      for (const m of js.matchAll(/https:\/\/api\.[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi)) candidates.add(m[0]);
      for (const m of js.matchAll(/https:\/\/[a-z0-9-]*speedracelight[a-z0-9-]*\.[a-z.]{2,6}/gi)) candidates.add(m[0]);
      // baseless strings: api.xxx / xxx.speedracelight.xxx in configs
      for (const m of js.matchAll(/["'](https?:\/\/[a-z0-9.-]+\/(?:seed|cdn\/sources))["']/gi)) candidates.add(m[1]);
    }
  } catch { }
  return [...candidates].filter((c) => !KNOWN_API_HOSTS.has(c.replace(/\/$/, ''))).slice(0, 5);
}

async function probeCandidateSeed(base) {
  try {
    const res = await fetchWithTimeout(`${base.replace(/\/$/, '')}/seed?mediaId=${SEED_MEDIA_ID}`, { headers: SRL_HEADERS }, 8000);
    if (res.status !== 200) return { base, status: res.status, seed: false };
    const json = await res.json().catch(() => null);
    return { base, status: res.status, seed: typeof json?.seed === 'string' && json.seed.length > 4 };
  } catch (e) {
    return { base, status: 0, seed: false, error: String(e?.cause?.code || e.message).slice(0, 40) };
  }
}

// ─── verdict ─────────────────────────────────────────────────────────────────
function judge(edge, addons) {
  const anyDelivers = addons.some((a) => typeof a.count === 'number' && a.count > 0);
  if (anyDelivers) return 'RECOVERED_END_TO_END';
  const edgeUp = edge.status === 200 && edge.seed === true;
  if (edgeUp) return 'EDGE_UP_ADDON_PENDING';
  if (edge.status === 502 || edge.status === 429 || edge.status === 503) return 'EDGE_DOWN_SELFHEAL';
  return 'EDGE_DOWN_OTHER';
}

// ─── cycle ───────────────────────────────────────────────────────────────────
async function cycle(n) {
  console.log(`\n===== speedracelight watch cycle ${n} @ ${new Date().toISOString()} =====`);
  const edge = await probeEdge();
  console.log(`  edge ${API}/seed → ${edge.status ?? edge.cls} seed=${edge.seed === true ? 'OK' : edge.seed === false ? 'no' : '?'} ${edge.error ? `err=${edge.error}` : ''} (${edge.ms}ms)`);

  const addons = [];
  for (const id of ADDONS) {
    const a = await probeAddon(id);
    addons.push(a);
    console.log(`  addon ${id.padEnd(10)} → count=${a.count} ${a.error ? `err=${a.error}` : ''} ${a.log ? `[${a.log}]` : ''} (${a.ms}ms)`);
  }

  const verdict = judge(edge, addons);
  console.log(`  VERDICT: ${verdict}`);

  let hist = { startedAt: new Date().toISOString(), knownApi: [...KNOWN_API_HOSTS], cycles: [], rotations: [] };
  if (existsSync(OUT)) {
    try {
      const prev = JSON.parse(readFileSync(OUT, 'utf8'));
      if (prev && Array.isArray(prev.cycles)) hist = prev;
    } catch { }
  }

  // rotation auto-track — on suspicious edge classes, and periodically while down
  const downCycles = hist.cycles.filter((c) => String(c.verdict).startsWith('EDGE_DOWN')).length;
  const suspect = verdict === 'EDGE_DOWN_OTHER' || (verdict !== 'RECOVERED_END_TO_END' && downCycles > 0 && n % 12 === 0);
  let rotationEvent = null;
  if (suspect) {
    console.log('  rotation discovery pass (edge suspect / periodic-while-down)…');
    const candidates = await discoverRotationCandidates();
    console.log(`  candidates: ${candidates.length ? candidates.join(', ') : 'none'}`);
    for (const c of candidates) {
      const r = await probeCandidateSeed(c);
      console.log(`  probe ${c}/seed → ${r.status} seed=${r.seed} ${r.error || ''}`);
      if (r.seed) {
        rotationEvent = { at: new Date().toISOString(), from: API, to: c, evidence: 'seed 200 + valid seed' };
        hist.rotations.push(rotationEvent);
        console.log(`  ⚠️ ROTATION DETECTED: ${API} → ${c} — patch SPEEDRACELIGHT_API_BASE (cineby.cjs) + WINGS_API_BASE (videasy.cjs/videasyto.cjs) + this sentinel's API const`);
        break;
      }
    }
  }

  hist.cycles.push({
    at: new Date().toISOString(),
    verdict,
    edge: { status: edge.status ?? null, cls: edge.cls || null, ms: edge.ms, seed: edge.seed === true },
    addons: addons.map((a) => ({ count: a.count, ms: a.ms, error: a.error })),
    discovery: suspect ? (rotationEvent ? 'rotation-found' : 'no-rotation') : 'skipped',
  });
  if (hist.cycles.length > 240) hist.cycles = hist.cycles.slice(-240);
  const recIdx = hist.cycles.findIndex((c) => c.verdict === 'RECOVERED_END_TO_END');
  hist.firstRecoveryAt = recIdx >= 0 ? hist.cycles[recIdx].at : null;
  writeFileSync(OUT, JSON.stringify(hist, null, 2));
  return verdict;
}

const arg = process.argv[2];
const n = Number(process.argv[3] || 1);
if (arg === '--watch' && Number.isFinite(n) && n > 0) {
  for (let i = 1; i <= n; i++) {
    const v = await cycle(i);
    if (v === 'RECOVERED_END_TO_END') { console.log('Recovered — watch stopped.'); process.exit(0); }
    if (i < n) await new Promise((r) => setTimeout(r, 5 * 60 * 1000));
  }
  process.exit(1);
} else {
  const v = await cycle(1).catch((e) => { console.error('cycle error:', e.message); return 'EDGE_DOWN_OTHER'; });
  process.exit(v === 'RECOVERED_END_TO_END' ? 0 : 1);
}
