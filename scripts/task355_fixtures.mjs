// Task 355 — run-14 wave-3 fixtures (task339 V③ style, offline).
// R14-13/14/15: the long-tail unbounded-body sweep — shared throw-semantics
//   fetch-Response readers (bounded-read.cjs) swapped in at all 74 triaged
//   sites; the sweep scanner is the pin (0 real sites remain).
// R14-16: nuvioHelpers probe faces no longer spread scraper s.headers
//   verbatim — transport-safe allowlist at all three faces; Aether's
//   documented shegu contract probe untouched.
// R14-17: node-callback accumulators (desiflix/rivestream) capped inline;
//   stellar engine rungs ride the shared bounded readers.
// No external network; source assertions + tiny behavioral units only.
import { strict as assert } from 'assert';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { boundedFetchText, boundedFetchJson, boundedFetchBytes } from '../src/utils/bounded-read.cjs';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { const r = fn(); if (r && typeof r.then === 'function') throw new Error('async test leaked into sync t()'); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${e?.message || e}`); }
};
const tA = async (name, fn) => {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${String(e?.message || e).slice(0, 300)}`); }
};

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

// ──────────── V1: the shared readers exist and behave (behavioral) ────────────
function streamRes(chunks, { delay = 0 } = {}) {
  const enc = new TextEncoder();
  const s = new ReadableStream({
    async start(ctrl) {
      for (const c of chunks) {
        if (delay) await new Promise((r) => setTimeout(r, delay));
        ctrl.enqueue(typeof c === 'string' ? enc.encode(c) : c); // Uint8Array passes through
      }
      ctrl.close();
    },
  });
  return { ok: true, status: 200, body: s };
}

await tA('V1a boundedFetchText under-cap = byte-identical text', async () => {
  const r = streamRes(['hello ', 'wave-3']);
  assert.equal(await boundedFetchText(r), 'hello wave-3');
});

await tA('V1b boundedFetchText over-cap destroyed in-flight → terminal EGRESS_PAYLOAD_TOO_LARGE', async () => {
  const big = 'x'.repeat(2048);
  const r = streamRes([big, big, big, big]); // 8KB
  await assert.rejects(() => boundedFetchText(r, 1024), (e) => e.code === 'EGRESS_PAYLOAD_TOO_LARGE');
});

await tA('V1c boundedFetchJson parses under-cap and throws EGRESS on over-cap', async () => {
  const ok = streamRes([JSON.stringify({ a: 1, b: 'wave3' })]);
  assert.deepEqual(await boundedFetchJson(ok), { a: 1, b: 'wave3' });
  const bad = streamRes(['y'.repeat(4096)]);
  await assert.rejects(() => boundedFetchJson(bad, 1024), (e) => e.code === 'EGRESS_PAYLOAD_TOO_LARGE');
});

await tA('V1d boundedFetchBytes returns Buffer; missing body = empty success', async () => {
  const r = streamRes([Uint8Array.from([1, 2, 3]), Uint8Array.from([4])]);
  const buf = await boundedFetchBytes(r, 1024);
  assert.ok(Buffer.isBuffer(buf) && buf.length === 4 && buf[3] === 4);
  const none = await boundedFetchBytes({ ok: true, body: null }, 1024);
  assert.equal(none.length, 0);
});

await tA('V1e JSON.parse failure propagates honestly (same class as .json())', async () => {
  const r = streamRes(['not json at all']);
  await assert.rejects(() => boundedFetchJson(r), SyntaxError);
});

// ──────────── V2: the sweep is complete — zero real unbounded sites remain ────────────
// Minimal re-implementation of the wave-3 scanner (scripts/task355_wave3_sweep.cjs)
// with the triage rules: cheerio-DOM .text() and fix-history comments are not
// body reads; nxsha's curl sniff writes to a kill-capped temp file.
t('V2a sweep: no unbounded fetch-Response body reads remain in the swept surface', () => {
  const out = execFileSync('node', [new URL('./task355_wave3_sweep.cjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 60000 });
  const d = JSON.parse(out);
  const real = [];
  for (const [f, items] of Object.entries(d.detail)) {
    const src = readFileSync(new URL('../' + f, import.meta.url), 'utf8').split('\n');
    for (const it of items) {
      const s = src[it.line - 1].trim();
      const isComment = s.startsWith('//') || s.startsWith('*') || s.startsWith('/*');
      const isCheerio = /\$\w+\s*\.\s*(text|json|attr|find|closest)\s*\(|\$\(/.test(s); // $var.text() = cheerio DOM read, never an HTTP body
      const isNxshaStdout = f === 'src/nuvio/nxsha.cjs' && s.includes('wout');
      if (!isComment && !isCheerio && !isNxshaStdout) real.push(`${f}:${it.line} ${s.slice(0, 80)}`);
    }
  }
  assert.deepEqual(real, []);
});

t('V2b every swept file imports the bounded readers (wiring)', () => {
  const files = [
    // (AcerMovies.js REMOVED from this list — source removed by user request.)
    'src/extractor/UnlimPlay.js', 'src/source/AniDoor.js', 'src/source/AnimeGG.js',
    'src/source/AnimeKai.js', 'src/source/AnimeLover.js', 'src/source/CineLite.js', 'src/source/Gogo.js',
    'src/source/Itachi.js', 'src/source/PlayImdb.js', 'src/source/VerHdLink.js',
    'src/nuvio/4khdhub_one.cjs', 'src/nuvio/anikoto_chain.cjs', 'src/nuvio/animecube.cjs', 'src/nuvio/animesdigital.cjs',
    'src/nuvio/animesuge.cjs', 'src/nuvio/animotvslash.cjs', 'src/nuvio/anisnatch.cjs', 'src/nuvio/atlantic.cjs',
    'src/nuvio/bollyflix.cjs', 'src/nuvio/castle.cjs', 'src/nuvio/cinecat.cjs', 'src/nuvio/cinejoy_all_in_one.cjs',
    'src/nuvio/desiflix.cjs', 'src/nuvio/framextv.cjs', 'src/nuvio/hdhub4u_v2.cjs', 'src/nuvio/hindmovie.cjs',
    'src/nuvio/hindmoviez.cjs', 'src/nuvio/katdrama.cjs', 'src/nuvio/megaplay_decrypt.cjs', 'src/nuvio/moviesdrive_v2.cjs',
    'src/nuvio/nxsha.cjs', 'src/nuvio/persianstremio.cjs', 'src/nuvio/streamxtv.cjs', 'src/nuvio/uhdmovies.cjs',
    'src/nuvio/vegamovies.cjs', 'src/nuvio/vidlink.cjs', 'src/nuvio/vidy.cjs',
  ];
  for (const f of files) {
    const src = read('../' + f);
    assert.ok(src.includes('bounded-read.cjs'), `${f} missing the bounded-read import`);
    assert.ok(/boundedFetch(Text|Json|Bytes)/.test(src), `${f} missing the bounded reader usage`);
  }
});

t('V2c uhdmovies discard reads are cancellations now (was: await r.text() then ignore)', () => {
  const src = read('../src/nuvio/uhdmovies.cjs');
  const discardCount = (src.match(/\/\/ Task 355 R14-15: body never needed/g) || []).length;
  assert.ok(discardCount >= 2, `expected the 2 discard sites cancelled, got ${discardCount}`);
  assert.ok(!/\bawait r\.text\(\);/.test(src), 'an await r.text() discard read remains');
});

t('V2d stellar engine rungs ride the bounded readers (R14-17)', () => {
  const src = read('../src/nuvio/stellar_engine.cjs');
  assert.ok(src.includes("require('../utils/bounded-read.cjs')"));
  assert.ok(src.includes('boundedGotBuffer(url,'), 'asset got rung must dial through boundedGotBuffer');
  assert.ok(src.includes('boundedGotBuffer(STELLAR_API + route,'), 'encrypted-API got rung must dial through boundedGotBuffer');
  assert.ok(!src.includes('return Buffer.from(await r.arrayBuffer())'), 'fetch asset rung must not read unbounded');
  assert.ok(src.includes('await boundedFetchBytes(res)'), 'resolve fetch branch must read bounded');
  assert.ok(!/res = await gotScraping\(\{/.test(src), 'the raw buffered gotScraping dial must be gone');
});

t('V2e node-callback accumulators carry the 12MB cap (R14-17)', () => {
  const des = read('../src/nuvio/desiflix.cjs');
  const riv = read('../src/nuvio/rivestream.cjs');
  for (const [name, src] of [['desiflix', des], ['rivestream', riv]]) {
    assert.ok(src.includes("12 * 1024 * 1024"), `${name} missing the cap constant`);
    assert.ok(src.includes("EGRESS_PAYLOAD_TOO_LARGE"), `${name} missing the terminal refusal`);
    assert.ok(!/res\.on\('data',\s*c?\s*=>\s*chunks\.push\(c\)\);\s*\n\s*res\.on\('end'/.test(src), `${name} still has the uncapped accumulate shape`);
  }
});

// ──────────── V3: R14-16 — the probe faces are transport-safe ────────────
t('V3a nuvioHelpers: all three verbatim spreads are gone; the filter is applied', () => {
  const src = read('../src/source/nuvioHelpers.js');
  const code = src.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n'); // strip inline comments too
  assert.ok(!code.includes('...(s.headers || {})'), 'filterDeadStreams still spreads s.headers verbatim');
  assert.ok(!code.includes('...(headers || {})'), 'an HLS probe face still spreads headers verbatim');
  const uses = (code.match(/transportSafeProbeHeaders\(/g) || []).length;
  assert.ok(uses >= 4, `expected the filter at 4 call sites (585/715/827/874), got ${uses}`);
});

t('V3b the allowlist drops credentials + connection headers, keeps the measured gates, caps values', () => {
  const src = read('../src/source/nuvioHelpers.js');
  // Extract JUST the function (start → the first lone closing brace at col 0).
  const start = src.indexOf('function transportSafeProbeHeaders');
  const end = src.indexOf('\n}\n', start);
  const fnSrc = src.slice(start, end + 3);
  const filter = new Function(`const PROBE_HEADER_ALLOW = /^(user-agent|referer|origin|accept)$/i; const PROBE_HEADER_VALUE_CAP = 512; return (${fnSrc});`)();
  const out = filter({
    'User-Agent': 'UA', Referer: 'https://ref', Origin: 'https://org', Accept: '*/*',
    Cookie: 'ui=SECRET', Authorization: 'Bearer SECRET', 'Proxy-Authorization': 'x',
    Host: 'internal', Connection: 'keep-alive', 'Transfer-Encoding': 'chunked',
    'X-Custom': 'nope',
  });
  assert.deepEqual(out, { 'User-Agent': 'UA', Referer: 'https://ref', Origin: 'https://org', Accept: '*/*' });
  const capped = filter({ Referer: 'r'.repeat(4096) });
  assert.deepEqual(capped, {}, 'over-cap value must be dropped');
  const arrayVal = filter({ Referer: ['first', 'second'] });
  assert.equal(arrayVal.Referer, 'first');
  assert.deepEqual(filter(null), {});
  assert.deepEqual(filter(undefined), {});
});

t('V3c Aether shegu contract probe untouched (owner-visible residual stays by documented contract)', () => {
  const src = read('../src/source/Aether.js');
  assert.ok(src.includes("headers: { 'User-Agent': UA, Cookie: cookieHeader, Range: 'bytes=0-64' }"), 'validateShegu gate-1 cookie contract must remain byte-identical');
});

// ──────────── V4: prior-wave pins still hold ────────────
t('V4a bounded-read exports keep the wave-2 shape (got family + new fetch family)', () => {
  const src = read('../src/utils/bounded-read.cjs');
  assert.ok(src.includes('async function boundedGotBuffer'), 'wave-2 got reader gone');
  assert.ok(src.includes('async function boundedGotText'), 'wave-2 got text reader gone');
  assert.ok(src.includes('async function boundedFetchText'), 'wave-3 fetch text reader missing');
  assert.ok(src.includes('async function boundedFetchJson'), 'wave-3 fetch json reader missing');
  assert.ok(src.includes('async function boundedFetchBytes'), 'wave-3 fetch bytes reader missing');
  assert.ok(src.includes("module.exports = { boundedGotBuffer, boundedGotText, boundedFetchBytes, boundedFetchText, boundedFetchJson, PROXY_BUFFER_CAP };"));
});

t('V4b R14-11 pins intact: Aether/movieshunt_v2 still use the wave-2 wrappers', () => {
  assert.ok(read('../src/source/Aether.js').includes('boundedProbeText(res, 12 * 1024 * 1024)'));
  assert.ok(read('../src/nuvio/movieshunt_v2.cjs').includes('boundedGotText'));
});

console.log(`\ntask355 fixtures: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
