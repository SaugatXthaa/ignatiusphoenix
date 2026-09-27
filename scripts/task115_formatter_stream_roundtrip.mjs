// Task 115 — formatter → real /stream roundtrip reproduction.
// The user reports: preview/editor show the configured format, but Stremio
// and Nuvio show native cards (formatter not adopted) for ALL sources.
// This script exercises the REAL /stream route with UI-shaped configs and
// pinpoints where the templates die:
//   A. plain URI-encoded JSON segment (no query params)
//   B. compressed z<base64url> segment (the UI's preferred encoding)
//   C. segment + EMPTY formatter query params (simulates a client that
//      appends untouched text fields — suspected clobber)
//   D. segment + OLD_DEFAULT pair (Task 102 migration → must unset = native)
//   E. query-only request (no segment) — Stremio native-configure installs
import zlib from 'node:zlib';

const BASE = 'http://localhost:7100';
const MOVIE = 'tt1375666'; // Inception — proven mainstream title across the task39 prod probes

const NAME_TPL = 'ZTEST·{stream.source}·{stream.resolution}';
const DESC_TPL = 'ZDESC|{stream.title}';

function buildConfig() {
  const config = {};
  // UI-shaped source keys (providerKey = `source_${id}`)
  for (const id of ['vidlink2', 'videasy', 'vidking', 'moviebox', 'cineby']) config[`source_${id}`] = 'on';
  for (const r of [2160, 1440, 1080, 720, 480, 360]) config[`res_${r}`] = 'on';
  config.max_timeout = 15;
  config.formatter_name = NAME_TPL;
  config.formatter_description = DESC_TPL;
  return config;
}

function plainSegment(json) {
  return encodeURIComponent(json);
}
function zSegment(json) {
  const deflated = zlib.deflateRawSync(Buffer.from(json, 'utf8'));
  return 'z' + deflated.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function fetchStream(url) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(75000) });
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

const cfg = buildConfig();
const json = JSON.stringify(cfg);

console.log('=== Task 115: formatter → /stream roundtrip ===');
console.log(`name template: ${NAME_TPL}`);

// ── A. plain segment ──
{
  const url = `${BASE}/${plainSegment(json)}/stream/movie/${MOVIE}.json`;
  const r = await fetchStream(url);
  const s = r.streams[0];
  console.log(`\n[A] plain segment — ${r.streams.length} streams in ${r.ms}ms`);
  if (r.streams.length) console.log(`  card0 name: ${JSON.stringify(s?.name)}\n  card0 desc: ${JSON.stringify((s?.title || '').slice(0, 90))}`);
  check('A: streams returned', r.streams.length > 0, `${r.streams.length}`);
  check('A: name carries template marker', r.streams.some(x => String(x.name).includes('ZTEST')), s ? s.name : 'no cards');
  check('A: desc carries template marker', r.streams.some(x => String(x.title).startsWith('ZDESC|')));
}

// ── B. compressed segment ──
{
  const seg = zSegment(json);
  const url = `${BASE}/${seg}/stream/movie/${MOVIE}.json`;
  const r = await fetchStream(url);
  console.log(`\n[B] z-segment (${seg.length}b) — ${r.streams.length} streams in ${r.ms}ms`);
  if (r.streams.length) console.log(`  card0 name: ${JSON.stringify(r.streams[0]?.name)}`);
  check('B: streams returned', r.streams.length > 0, `${r.streams.length}`);
  check('B: name carries template marker', r.streams.some(x => String(x.name).includes('ZTEST')), r.streams[0]?.name || 'no cards');
}

// ── C. segment + EMPTY formatter query params (clobber simulation) ──
{
  const url = `${BASE}/${plainSegment(json)}/stream/movie/${MOVIE}.json?formatter_name=&formatter_description=`;
  const r = await fetchStream(url);
  console.log(`\n[C] segment + empty formatter params — ${r.streams.length} streams in ${r.ms}ms`);
  if (r.streams.length) console.log(`  card0 name: ${JSON.stringify(r.streams[0]?.name)}`);
  check('C: streams returned', r.streams.length > 0, `${r.streams.length}`);
  check('C: template SURVIVES empty query params', r.streams.some(x => String(x.name).includes('ZTEST')), r.streams[0]?.name || 'no cards');
}

// ── D. OLD_DEFAULT pair migration → native ──
{
  const oldCfg = { ...cfg, formatter_name: '🐦‍🔥 PhoeniX · {stream.resolution::exists["{stream.resolution}"||""]}{stream.source::exists[" · {stream.source}"||""]}', formatter_description: '{stream.title}' };
  const url = `${BASE}/${plainSegment(JSON.stringify(oldCfg))}/stream/movie/${MOVIE}.json`;
  const r = await fetchStream(url);
  console.log(`\n[D] OLD_DEFAULT pair (migrates to native) — ${r.streams.length} streams in ${r.ms}ms`);
  if (r.streams.length) console.log(`  card0 name: ${JSON.stringify(r.streams[0]?.name)}`);
  check('D: streams returned', r.streams.length > 0, `${r.streams.length}`);
  check('D: native format (no ZTEST marker)', !r.streams.some(x => String(x.name).includes('ZTEST')), r.streams[0]?.name || 'no cards');
}

// ── E. query-only (Stremio native configure install) ──
{
  const q = new URLSearchParams({ source_vidlink2: 'on', source_videasy: 'on', res_2160: 'on', res_1440: 'on', res_1080: 'on', res_720: 'on', res_480: 'on', res_360: 'on', formatter_name: NAME_TPL, formatter_description: DESC_TPL });
  const url = `${BASE}/stream/movie/${MOVIE}.json?${q.toString()}`;
  const r = await fetchStream(url);
  console.log(`\n[E] query-only config — ${r.streams.length} streams in ${r.ms}ms`);
  if (r.streams.length) console.log(`  card0 name: ${JSON.stringify(r.streams[0]?.name)}`);
  check('E: streams returned', r.streams.length > 0, `${r.streams.length}`);
  check('E: name carries template marker', r.streams.some(x => String(x.name).includes('ZTEST')), r.streams[0]?.name || 'no cards');
}

// ── F. segment + STALE NON-EMPTY client echo (native screen saved values) ──
{
  const q = new URLSearchParams({ formatter_name: 'STALE native screen template', formatter_description: 'STALE desc', source_moviebox: 'on', source_cineby: 'on', min_size_gb: '500' });
  const url = `${BASE}/${plainSegment(json)}/stream/movie/${MOVIE}.json?${q.toString()}`;
  const r = await fetchStream(url);
  console.log(`\n[F] segment + stale non-empty echo — ${r.streams.length} streams in ${r.ms}ms`);
  if (r.streams.length) console.log(`  card0 name: ${JSON.stringify(r.streams[0]?.name)}`);
  check('F: streams returned', r.streams.length > 0, `${r.streams.length}`);
  check('F: segment template wins over stale echo', r.streams.some(x => String(x.name).includes('ZTEST')), r.streams[0]?.name || 'no cards');
}

// ── G. segment + full client noise (empty texts + checkbox echoes + unknown keys) ──
{
  const q = new URLSearchParams({ formatter_name: '', formatter_description: '', source_vidlink2: 'on', source_videasy: 'on', source_vidking: 'on', source_moviebox: 'on', source_cineby: 'on', res_2160: 'on', res_1440: 'on', res_1080: 'on', res_720: 'on', res_480: 'on', res_360: 'on', group_by: '', provider_order: '', unknown_future_key: 'x' });
  const url = `${BASE}/${plainSegment(json)}/stream/movie/${MOVIE}.json?${q.toString()}`;
  const r = await fetchStream(url);
  console.log(`\n[G] segment + full client noise — ${r.streams.length} streams in ${r.ms}ms`);
  if (r.streams.length) console.log(`  card0 name: ${JSON.stringify(r.streams[0]?.name)}`);
  check('G: streams returned', r.streams.length > 0, `${r.streams.length}`);
  check('G: template survives full noise', r.streams.some(x => String(x.name).includes('ZTEST')), r.streams[0]?.name || 'no cards');
}

console.log(`\n=== RESULT: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
