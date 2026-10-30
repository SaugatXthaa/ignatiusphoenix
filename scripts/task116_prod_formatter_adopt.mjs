// Task 116 — PROD formatter-adoption roundtrip for the user's report:
// "Still same no changes for format and make it work for nxsha, moviesdrive
//  and other sources as well."
// Exercises the REAL prod /stream route with:
//   A. z-segment (UI install) carrying formatter templates + nxsha/moviesdrive/videasy
//   B. same segment + EMPTY formatter query params (client noise — Task 115 class)
//   C. query-only (native Stremio-configure install, no segment)
// Verifies the templates reach the FINAL cards for every source class.
import zlib from 'node:zlib';

const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const MOVIE = 'tt1375666'; // Inception

const NAME_TPL = 'ZTEST·{stream.source}·{stream.resolution}';
const DESC_TPL = 'ZDESC|{stream.title}';

function buildConfig(extra = {}) {
  const config = {};
  // user-named classes: nxsha + moviesdrive + a couple of always-healthy sources
  for (const id of ['nxsha', 'moviesdrivev2', 'videasy', 'vidlink2', 'fourkhdhubone', 'hdhub4uv2']) config[`source_${id}`] = 'on';
  for (const r of [2160, 1440, 1080, 720, 480, 360]) config[`res_${r}`] = 'on';
  config.formatter_name = NAME_TPL;
  config.formatter_description = DESC_TPL;
  return { ...config, ...extra };
}

function zSegment(json) {
  const deflated = zlib.deflateRawSync(Buffer.from(json, 'utf8'));
  return 'z' + deflated.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function fetchStream(url) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
    const ms = Date.now() - t0;
    if (!res.ok) return { ok: false, status: res.status, ms, streams: [] };
    const j = await res.json();
    return { ok: true, status: res.status, ms, streams: j.streams || [] };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - t0, streams: [], err: String(e.message || e) };
  }
}

let pass = 0, fail = 0;
function check(label, cond, extra = '') {
  if (cond) { pass++; console.log(`  PASS  ${label}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL  ${label}${extra ? ' — ' + extra : ''}`); }
}
function bySource(streams) {
  const map = {};
  for (const s of streams) {
    const m = String(s.name || '');
    for (const probe of ['NxSHA', 'MoviesDrive', 'VidEasy', 'VidLink', '4KHDHub', 'HDHub4u', 'PhoeniX']) {
      if (m.includes(probe)) { (map[probe] ||= []).push(s); break; }
    }
  }
  return map;
}

const json = JSON.stringify(buildConfig());
const seg = zSegment(json);

console.log(`=== Task 116: PROD formatter adoption — ${BASE} ===`);
console.log(`name template: ${NAME_TPL}\n`);

// ── A. z-segment only ──
let rA;
{
  const url = `${BASE}/${seg}/stream/movie/${MOVIE}.json`;
  rA = await fetchStream(url);
  console.log(`[A] z-segment (UI install) — ${rA.streams.length} streams in ${rA.ms}ms`);
  if (rA.streams.length) {
    console.log(`  card0 name: ${JSON.stringify(rA.streams[0]?.name)}`);
    console.log(`  card0 desc: ${JSON.stringify((rA.streams[0]?.title || '').slice(0, 90))}`);
  }
  check('A: streams returned', rA.streams.length > 0, `${rA.streams.length}`);
  check('A: EVERY card name carries template marker', rA.streams.length > 0 && rA.streams.every(x => String(x.name).includes('ZTEST')));
  check('A: EVERY card desc carries template marker', rA.streams.length > 0 && rA.streams.every(x => String(x.title).startsWith('ZDESC|')));
  const m = bySource(rA.streams);
  console.log(`  sources seen: ${Object.keys(m).join(', ') || '(none matched probes)'}`);
  for (const [k, v] of Object.entries(m)) {
    check(`A: ${k} cards formatted (${v.length})`, v.every(x => String(x.name).includes('ZTEST')));
  }
}

// ── B. segment + client noise (empty formatter query params) ──
{
  const url = `${BASE}/${seg}/stream/movie/${MOVIE}.json?formatter_name=&formatter_description=&source_nxsha=on&res_2160=on`;
  const r = await fetchStream(url);
  console.log(`\n[B] z-segment + EMPTY formatter query noise — ${r.streams.length} streams in ${r.ms}ms`);
  check('B: streams returned', r.streams.length > 0, `${r.streams.length}`);
  check('B: cards STILL formatted (segment wins)', r.streams.length > 0 && r.streams.every(x => String(x.name).includes('ZTEST')));
  const m = bySource(r.streams);
  for (const [k, v] of Object.entries(m)) {
    check(`B: ${k} cards formatted (${v.length})`, v.every(x => String(x.name).includes('ZTEST')));
  }
}

// ── C. query-only install (no segment) ──
{
  const q = new URLSearchParams(buildConfig()).toString();
  const url = `${BASE}/stream/movie/${MOVIE}.json?${q}`;
  const r = await fetchStream(url);
  console.log(`\n[C] query-only install — ${r.streams.length} streams in ${r.ms}ms`);
  check('C: streams returned', r.streams.length > 0, `${r.streams.length}`);
  check('C: cards formatted (query install path)', r.streams.length > 0 && r.streams.every(x => String(x.name).includes('ZTEST')));
}

console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
