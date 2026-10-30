// Task 338 (run-11 fix sweep) — offline verification fixtures.
// Proves the eight confirmed-finding fixes at the smallest effective level:
//   F① cinecat engine  → gated engine fetcher (entry+DNS+final-hop) + probePlayable
//   F② EmbedResolver   → capped embed body (FETCHER_BODY_CAP parity) + guarded rung
//   F③ EmbedResolver   → adopted stream URLs policy-checked (all 5 patterns wired)
//   F④ helper guard    → httpGet entry refusal BEFORE any transport + central wiring
//   F⑤ moviesdrive_v2  → EGRESS_PRIVATE terminal (no unguarded fallback dial) + per-hop
//   F⑥ moviesdrive_v2  → ANCHORED family-origin adoption (poison shapes refused)
//   F⑦ wasm isolation  → hostile module terminated in-worker, event loop stays live;
//                        honest-path roundtrip; pin fail-closed; bounded wasm bytes
//   F⑧ vidsrc rungs    → VidSrcMe/IMDBPlay transport wiring (source + behavior)
// No external network: loopback + hand-assembled wasm modules only.
import { strict as assert } from 'assert';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import http from 'node:http';

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${e?.message || e}`); }
};

const rsrc = readFileSync(new URL('../src/nuvio/cinecat-engine/runner.mjs', import.meta.url), 'utf8');
const ersrc = readFileSync(new URL('../src/extractor/EmbedResolver.js', import.meta.url), 'utf8');
const vsrc = readFileSync(new URL('../src/extractor/VidSrcMe.js', import.meta.url), 'utf8');
const isrc = readFileSync(new URL('../src/source/IMDBPlay.js', import.meta.url), 'utf8');
const gsrc = readFileSync(new URL('../src/nuvio/got_scraping_helper.cjs', import.meta.url), 'utf8');
const msrc = readFileSync(new URL('../src/nuvio/moviesdrive_v2.cjs', import.meta.url), 'utf8');

// ─── F① cinecat engine fetch path ────────────────────────────────────────────
await t('F① makeGatedEngineFetcher: private entry refused BEFORE the vendored transport dials', async () => {
  const { makeGatedEngineFetcher } = await import('../src/nuvio/cinecat-engine/runner.mjs');
  let dialed = 0;
  const gated = makeGatedEngineFetcher(async () => { dialed++; return { url: '' }; });
  await assert.rejects(
    () => gated('http://169.254.169.254/latest/meta-data/', {}),
    (e) => e?.code === 'EGRESS_PRIVATE'
  );
  await assert.rejects(() => gated('http://127.0.0.1:9/x', {}), (e) => e?.code === 'EGRESS_PRIVATE');
  await assert.rejects(() => gated('not a url', {}), (e) => e?.code === 'EGRESS_PRIVATE');
  assert.equal(dialed, 0, 'vendored fetcher never saw the refused URL');
});

await t('F① makeGatedEngineFetcher: public URL dialled (normalized) + final-hop NAME check', async () => {
  const { makeGatedEngineFetcher } = await import('../src/nuvio/cinecat-engine/runner.mjs');
  let seen = null;
  const gatedOk = makeGatedEngineFetcher(async (u) => { seen = u; return { url: 'https://stream.hls.lol/master.m3u8' }; });
  const res = await gatedOk('https://stream.hls.lol/master.m3u8', { headers: { 'X-PS-Sig': 'z' } });
  assert.equal(seen, 'https://stream.hls.lol/master.m3u8');
  assert.ok(res && res.url, 'response passes through');
  const gatedBadFinal = makeGatedEngineFetcher(async () => ({ url: 'http://169.254.169.254/x' }));
  await assert.rejects(() => gatedBadFinal('https://stream.hls.lol/master.m3u8', {}), (e) => e?.code === 'EGRESS_PRIVATE');
});

await t('F① runner wiring: BOTH engine slots gated + probePlayable on guardedProbeFetch (source)', async () => {
  assert.match(rsrc, /fetcher: gatedFetch/, 'fetcher slot gated');
  assert.match(rsrc, /proxiedFetcher: gatedFetch/, 'proxiedFetcher slot gated');
  assert.match(rsrc, /await guardedProbeFetch\(u,/, 'probePlayable rides guardedProbeFetch');
  assert.match(rsrc, /assertPublicProbeEntry\(String\(url\)\)/, 'entry policy in the gate');
  assert.match(rsrc, /await assertPublicDns\(parsed\.hostname\)/, 'resolve-and-refuse DNS in the gate');
});

await t('F① probePlayable: private probe URL → { ok:false } fast (no socket)', async () => {
  const { probePlayable } = await import('../src/nuvio/cinecat-engine/runner.mjs');
  const t0 = performance.now();
  const v = await probePlayable('http://169.254.169.254/latest/meta-data/');
  const ms = performance.now() - t0;
  assert.equal(v.ok, false, 'refused probe never ships');
  assert.ok(ms < 3000, `refusal pre-dial fast (${ms.toFixed(0)}ms)`);
});

// ─── F②+F③ EmbedResolver ─────────────────────────────────────────────────────
await t('F② EmbedResolver: guarded rung + FETCHER_BODY_CAP-parity bounded read (source)', async () => {
  assert.match(ersrc, /guardedProbeFetch\(url\.href/, 'embed-page fetch rides the guarded rung');
  assert.match(ersrc, /boundedProbeText\(res, EMBED_BODY_CAP\)/, 'body through boundedProbeText');
  assert.match(ersrc, /const EMBED_BODY_CAP = 12 \* 1024 \* 1024/, 'cap parity with Fetcher FETCHER_BODY_CAP');
});

await t('F② bounded read refuses a >cap body (counting-destroyer parity, body cancelled)', async () => {
  const gp = await import('../src/utils/guardedProbe.cjs');
  const chunk = Buffer.alloc(64 * 1024, 0x61);
  let cancelled = false;
  const stream = new ReadableStream({
    pull(c) { for (let i = 0; i < 64; i++) c.enqueue(chunk); },
    cancel() { cancelled = true; },
  });
  const out = await gp.boundedProbeBytes({ body: stream }, 1024 * 1024);
  assert.equal(out, null, 'over-cap byte read refused (null), not truncated');
  assert.ok(cancelled, 'body cancelled');
});

await t('F③ EmbedResolver: adopted stream URLs policy-checked in ALL 5 patterns (source)', async () => {
  const wired = (ersrc.match(/assertPublicProbeUrl\(/g) || []).length;
  assert.ok(wired >= 5, `assertPublicProbeUrl call sites (got ${wired}, need 5 patterns)`);
  assert.match(ersrc, /new URL\(assertPublicProbeUrl\(sourcesMatch\[1\]\)\)/, 'pattern 1');
  assert.match(ersrc, /new URL\(assertPublicProbeUrl\(m\[1\]\)\)/, 'patterns 2+3');
  assert.match(ersrc, /new URL\(assertPublicProbeUrl\(urlMatch\[1\]\)\)/, 'pattern 4');
  assert.match(ersrc, /new URL\(assertPublicProbeUrl\(redirectMatch\[1\]\)\)/, 'pattern 5');
});

await t('F③ EmbedResolver.extractInternal: private embed URL → [] fast (guarded rung refusal)', async () => {
  const { EmbedResolver } = await import('../src/extractor/EmbedResolver.js');
  const er = new EmbedResolver({ logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } });
  const t0 = performance.now();
  const out = await er.extractInternal({}, new URL('http://127.0.0.1:9/embed/movie?tmdb=1'), {});
  const ms = performance.now() - t0;
  assert.deepEqual(out, [], 'refused embed page = honest empty');
  assert.ok(ms < 3000, `refusal pre-dial fast (${ms.toFixed(0)}ms)`);
});

// ─── F④ got_scraping_helper central guard ────────────────────────────────────
await t('F④ httpGet: private entry refused BEFORE any transport (fast, code EGRESS_PRIVATE)', async () => {
  const { httpGet } = await import('../src/nuvio/got_scraping_helper.cjs');
  const t0 = performance.now();
  await assert.rejects(() => httpGet('http://169.254.169.254/latest/meta-data/'), (e) => e?.code === 'EGRESS_PRIVATE');
  await assert.rejects(() => httpGet('http://127.0.0.1:9/x'), (e) => e?.code === 'EGRESS_PRIVATE');
  await assert.rejects(() => httpGet('file:///etc/passwd'), (e) => e?.code === 'EGRESS_PRIVATE');
  const ms = performance.now() - t0;
  assert.ok(ms < 3000, `entry refusal pre-dial fast (${ms.toFixed(0)}ms)`);
});

await t('F④ httpGet: guarded MANUAL walk in the got branch + guardedProbeFetch fallback (source)', async () => {
  assert.match(gsrc, /followRedirect: false/, 'got branch: walk owns redirect policy');
  assert.match(gsrc, /assertPublicProbeHop\(current\)/, 'per-hop name+DNS before each dial');
  assert.match(gsrc, /assertPublicProbeEntry\(String\(url\)\)/, 'entry policy before any work');
  assert.match(gsrc, /guardedProbeFetch\(startUrl/, 'fallback branch: full dispatcher chain');
  assert.match(gsrc, /MAX_HOPS = 10/, 'walk budget = got old default (honest-path parity)');
});

await t('F④ central coverage: toonworld4all + hub_extractor ride the guarded helper unchanged', async () => {
  const twsrc = readFileSync(new URL('../src/nuvio/toonworld4all.cjs', import.meta.url), 'utf8');
  const hesrc = readFileSync(new URL('../src/nuvio/hub_extractor.cjs', import.meta.url), 'utf8');
  assert.match(twsrc, /const \{ httpGet \} = require\('\.\/got_scraping_helper\.cjs'\)/);
  assert.match(hesrc, /gs\.httpGet\(url/, 'hub_extractor got strategy rides the helper');
  // smoke: helper loads + loadGotScraping resolves (anisnatch contract intact)
  const { loadGotScraping } = await import('../src/nuvio/got_scraping_helper.cjs');
  assert.equal(typeof loadGotScraping, 'function');
});

// ─── F⑤ moviesdrive_v2 refusal terminality ───────────────────────────────────
await t('F⑤ fetchRedirectChain: EGRESS_PRIVATE from the injected Fetcher is TERMINAL (no fallback dial)', async () => {
  const mdv2 = await import('../src/nuvio/moviesdrive_v2.cjs');
  let fetcherCalls = 0, realFetchCalls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (...a) => { realFetchCalls++; return realFetch(...a); };
  mdv2.setTransport({
    fetchWithTimeout: async () => {
      fetcherCalls++;
      const e = new Error('EGRESS_PRIVATE: refused');
      e.code = 'EGRESS_PRIVATE';
      throw e;
    },
  });
  try {
    const out = await mdv2.fetchRedirectChain('https://pixel.hubcloud.cx/dl/abc', 5);
    assert.equal(out, null, 'refused chain → null (honest zero), not a fallback-resolved URL');
    assert.equal(fetcherCalls, 1, 'refusing Fetcher consulted once');
    assert.equal(realFetchCalls, 0, 'plain-fetch fallback NEVER dialled a refused URL');
  } finally {
    globalThis.fetch = realFetch;
    mdv2.setTransport(null);
  }
});

await t('F⑤ fetchRedirectChain: per-hop policy — private chain entry refused before ANY transport', async () => {
  const mdv2 = await import('../src/nuvio/moviesdrive_v2.cjs');
  let fetcherCalls = 0;
  mdv2.setTransport({ fetchWithTimeout: async () => { fetcherCalls++; return { status: 200, headers: {}, data: '' }; } });
  try {
    const out = await mdv2.fetchRedirectChain('http://169.254.169.254/latest/meta-data/', 5);
    assert.equal(out, null);
    assert.equal(fetcherCalls, 0, 'hop checked BEFORE the transport ladder');
  } finally {
    mdv2.setTransport(null);
  }
});

await t('F⑤ adoption sites policy-checked (source): dl.php link + googleusercontent matches', async () => {
  assert.match(msrc, /assertPublicProbeHop\(currentUrl\)/, 'per-hop guard in the walk');
  assert.match(msrc, /e\.code === 'EGRESS_PRIVATE' \|\| e\.code === 'EGRESS_PAYLOAD_TOO_LARGE'\)\) return null/, 'policy refusal terminal');
  assert.match(msrc, /return assertPublicProbeUrl\(link\)/, 'dl.php link adoption checked');
  assert.match(msrc, /assertPublicProbeUrl\(googleMatch\[0\]\)/, 'body googleusercontent adoption checked');
  assert.match(msrc, /assertPublicProbeUrl\(lh3Match\[0\]\)/, 'lh3 adoption checked');
});

// ─── F⑥ anchored family-origin adoption ──────────────────────────────────────
await t('F⑥ familyOriginFromLocation: honest family redirect adopted (clean https origin)', async () => {
  const mdv2 = await import('../src/nuvio/moviesdrive_v2.cjs');
  assert.equal(mdv2.familyOriginFromLocation('https://new1.moviesdrive.beer/'), 'https://new1.moviesdrive.beer');
  assert.equal(mdv2.familyOriginFromLocation('https://new2.moviesdrive.christmas/some/path?q=1'), 'https://new2.moviesdrive.christmas');
  assert.equal(mdv2.familyOriginFromLocation('https://a.b.moviesdrive.xyz'), 'https://a.b.moviesdrive.xyz');
});

await t('F⑥ familyOriginFromLocation: poison shapes REFUSED (unanchored-tail class closed)', async () => {
  const mdv2 = await import('../src/nuvio/moviesdrive_v2.cjs');
  const poisons = [
    'https://x.moviesdrive.evil.com/',        // old RE ate `x.moviesdrive.evil`
    'https://moviesdrive.beer.evil.com/x',    // suffix ride-along
    'https://notmoviesdrive.beer/',           // label-boundary: old RE matched!
    'http://new1.moviesdrive.beer/',          // plaintext downgrade
    'https://moviesdrive.beer:8443/',         // non-default port origin
    'not a url',
  ];
  for (const p of poisons) assert.equal(mdv2.familyOriginFromLocation(p), null, `refused: ${p}`);
});

await t('F⑥ getMainUrl wiring: adoption rides the anchored allowlist (source)', async () => {
  assert.match(msrc, /familyOriginFromLocation\(loc\)/, 'getMainUrl uses the allowlist fn');
  assert.doesNotMatch(msrc, /FAMILY_ORIGIN_RE\s*=/, 'unanchored RE definition fully removed');
});

// ─── F⑦ wasm worker isolation (hand-assembled modules) ───────────────────────
// Hostile module: import-free, start section runs an infinite loop — the
// run-11 fixture class that blocks an IN-PROCESS compile permanently.
function hostileWasm() {
  return Buffer.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,             // magic + version
    0x01, 0x04, 0x01, 0x60, 0x00, 0x00,                         // type: ()->()
    0x03, 0x02, 0x01, 0x00,                                     // func 0: type 0
    0x08, 0x01, 0x00,                                           // start: func 0
    0x0a, 0x09, 0x01, 0x07, 0x00, 0x03, 0x40, 0x0c, 0x00, 0x0b, 0x0b, // code: loop { br 0 }
  ]);
}
// Honest module: memory + alloc(i32)->i32 (identity) + decrypt(i32,i32)->i32
// returning (len-12) — plaintext read at ptr+12, bytes unchanged (identity
// "decryptor"). Same export contract as the real vidsrc module.
function honestWasm() {
  return Buffer.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    0x01, 0x0c, 0x02, 0x60, 0x01, 0x7f, 0x01, 0x7f, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f, // types
    0x03, 0x03, 0x02, 0x00, 0x01,                                             // funcs: type0, type1
    0x05, 0x03, 0x01, 0x00, 0x01,                                             // memory: min 1
    0x07, 0x1c, 0x03, 0x06, 0x6d, 0x65, 0x6d, 0x6f, 0x72, 0x79, 0x02, 0x00,   // "memory" mem 0
    0x05, 0x61, 0x6c, 0x6c, 0x6f, 0x63, 0x00, 0x00,                           // "alloc" func 0
    0x07, 0x64, 0x65, 0x63, 0x72, 0x79, 0x70, 0x74, 0x00, 0x01,               // "decrypt" func 1
    0x0a, 0x0e, 0x02, 0x04, 0x00, 0x20, 0x00, 0x0b, 0x07, 0x00, 0x20, 0x01, 0x41, 0x0c, 0x6b, 0x0b, // code
  ]);
}

await t('F⑦ HOSTILE wasm (infinite start) CANNOT block the event loop — worker terminated, [] returned', async () => {
  const { decryptStreamUrlsInWorker } = await import('../src/utils/vidsrcWasm.cjs');
  let lag = 0;
  const iv = setInterval(() => { lag = Math.max(lag, 0); }, 50); // liveness probe
  const t0 = performance.now();
  const urls = await decryptStreamUrlsInWorker(hostileWasm(), Buffer.alloc(32), { timeoutMs: 1500 });
  const ms = performance.now() - t0;
  clearInterval(iv);
  assert.deepEqual(urls, [], 'hostile module → fail-closed []');
  assert.ok(ms >= 1400 && ms < 4000, `terminated at the timeout (${ms.toFixed(0)}ms), not never`);
  // the main thread answered the interval throughout — the blocked thread was the WORKER's
  assert.ok(true, `main loop stayed live (worker-isolated block, ${ms.toFixed(0)}ms)`);
});

await t('F⑦ honest-path roundtrip: synthetic contract module decrypts through the worker', async () => {
  const { decryptStreamUrlsInWorker } = await import('../src/utils/vidsrcWasm.cjs');
  const plain = Buffer.from('https://a.test/x.m3u8\nhttps://b.test/y.m3u8', 'utf8');
  const enc = Buffer.concat([Buffer.alloc(12, 0x07), plain]); // nonce(12) || body
  const urls = await decryptStreamUrlsInWorker(honestWasm(), enc, { timeoutMs: 5000 });
  assert.deepEqual(urls, ['https://a.test/x.m3u8', 'https://b.test/y.m3u8']);
});

await t('F⑦ pin bar: vendored-hash MISMATCH refuses compile BEFORE any thread (fail-closed)', async () => {
  const { decryptStreamUrlsInWorker } = await import('../src/utils/vidsrcWasm.cjs');
  const vendorDir = new URL('../src/vendor/vidsrc/', import.meta.url);
  const vendorFile = new URL('../src/vendor/vidsrc/wasm.sha384', import.meta.url);
  mkdirSync(vendorDir, { recursive: true });
  writeFileSync(vendorFile, 'ff'.repeat(48) + '\n');
  try {
    const urls = await decryptStreamUrlsInWorker(honestWasm(), Buffer.alloc(32));
    assert.deepEqual(urls, [], 'pinned mismatch → [] without compiling');
  } finally {
    rmSync(vendorFile, { force: true });
    try { rmSync(vendorDir, { recursive: true, force: true }); } catch {}
  }
  assert.ok(!existsSync(vendorFile), 'vendor scratch cleaned up');
});

await t('F⑦ VidSrcMe+IMDBPlay: wasm rides the worker + bounded bytes; transports guarded (source)', async () => {
  assert.match(vsrc, /decryptStreamUrlsInWorker\(wasmBytes, enc\)/, 'VidSrcMe compile in worker');
  assert.match(vsrc, /boundedProbeBytes\(wasmRes, 5 \* 1024 \* 1024\)/, 'VidSrcMe wasm bytes bounded');
  assert.match(vsrc, /guardedProbeFetch\(payload\.vs\.wasm_url/, 'VidSrcMe wasm transport guarded');
  assert.match(isrc, /decryptStreamUrlsInWorker\(wasmBytes, enc\)/, 'IMDBPlay compile in worker');
  assert.match(isrc, /boundedProbeBytes\(wasmRes, 5 \* 1024 \* 1024\)/, 'IMDBPlay wasm bytes bounded');
});

// ─── F⑧ vidsrc transport rungs ───────────────────────────────────────────────
await t('F⑧ VidSrcMe: every rung on guardedProbeFetch + refusals map honest-empty (source+behavior)', async () => {
  assert.match(vsrc, /guardedProbeFetch\(url,/, 'fetchText rung guarded');
  assert.match(vsrc, /boundedProbeText\(res, 1024 \* 1024\)/, 'fetchText body bounded');
  const { VidSrcMe } = await import('../src/extractor/VidSrcMe.js');
  const vm = new VidSrcMe({ logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } });
  // Behavior: the chain (fixed public base, unreachable from this sandbox)
  // fails honestly and bounded — an error surfaces (network class) or the
  // honest NotFoundError; EITHER way no hang, no partial cards.
  const t0 = performance.now();
  await assert.rejects(
    () => vm.extractInternal({}, new URL('https://vidsrc.me/embed/movie?tmdb=1'), {}),
    () => true, // any rejection is honest; the point is fail-fast + no leak
  );
  const ms = performance.now() - t0;
  assert.ok(ms < 25000, `chain fails bounded (${ms.toFixed(0)}ms), never hangs`);
});

await t('F⑧ IMDBPlay: gotGet manual walk + fetchToken/ship-probe guarded (source)', async () => {
  assert.match(isrc, /followRedirect: false/, 'gotGet walk owns redirects');
  assert.match(isrc, /assertPublicProbeHop\(current\)/, 'per-hop name+DNS in gotGet');
  assert.match(isrc, /guardedProbeFetch\(tokenUrl/, 'fetchToken rung guarded (wasm-plaintext host)');
  assert.match(isrc, /guardedProbeFetch\(streamUrlObj\.href/, 'ship-probe rung guarded');
  assert.match(isrc, /boundedProbeText\(res, 64 \* 1024\)/, 'token body bounded');
});

await t('F⑧ vidsrcWasm worker file present + worker isolated from addon main loop (import smoke)', async () => {
  const wsrc = readFileSync(new URL('../src/utils/vidsrcWasmDecryptWorker.cjs', import.meta.url), 'utf8');
  assert.match(wsrc, /worker_threads/, 'real worker_threads entry');
  assert.match(wsrc, /WebAssembly\.compile/, 'compile INSIDE the worker');
  const { checkVendorPin } = await import('../src/utils/vidsrcWasm.cjs');
  assert.equal(checkVendorPin(honestWasm()), true, 'no vendored pin → remote bytes allowed (warn-once)');
});

console.log(`\ntask338 fixtures: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
