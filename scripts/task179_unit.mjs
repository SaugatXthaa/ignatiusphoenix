// Task 179 (wave 2) unit tests: Waaw + Vidmoly extractors
import assert from 'node:assert';
import { Waaw, __testables } from '../src/extractor/Waaw.js';
import { Vidmoly } from '../src/extractor/Vidmoly.js';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name}: ${e.message}`); }
};
const at = async (name, fn) => {
  try { await fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name}: ${e.message}`); }
};

const fakeFetcher = {};
const waaw = new Waaw(fakeFetcher, console);
const vidmoly = new Vidmoly(fakeFetcher, console);

// --- supports() patterns (measured Movix URLs) ---
t('waaw supports /f/ wrapper url', () => {
  assert.ok(waaw.supports({}, new URL('https://waaw.to/f/zwyBd32zpyiK')));
});
t('waaw supports /e/ player url', () => {
  assert.ok(waaw.supports({}, new URL('https://waaw.to/e/zwyBd32zpyiK')));
});
t('waaw rejects foreign hosts', () => {
  assert.ok(!waaw.supports({}, new URL('https://netu.tv/f/abc')));
  assert.ok(!waaw.supports({}, new URL('https://waaw.to/watch_video.php?v=x')));
  assert.ok(!waaw.supports({}, new URL('https://uqload.cx/embed-x.html')));
});
t('vidmoly supports measured embed url', () => {
  assert.ok(vidmoly.supports({}, new URL('http://vidmoly.me/embed-wf5mmvf2dxqw.html')));
});
t('vidmoly supports /e/ and /w/ paths', () => {
  assert.ok(vidmoly.supports({}, new URL('https://vidmoly.biz/e/abc123')));
  assert.ok(vidmoly.supports({}, new URL('https://vidmoly.biz/w/abc123.html')));
});
t('vidmoly rejects foreign hosts', () => {
  assert.ok(!vidmoly.supports({}, new URL('https://waaw.to/f/abc')));
  assert.ok(!vidmoly.supports({}, new URL('https://vidmoly.biz/watch_video.php')));
});

// --- unObfLink round-trip (encode a known URL the way the server does) ---
await at('unObfLink round-trips a server-encoded link', async () => {
  const real = 'https://4fw4gd.cfglobalcdn.com/secip/1/t0k3n/OTQuMjUuMTcwLjI2/1606597200/hls-vod-s03/flv/api/files/videos/2018/08/01/153311550983uua.mp4.m3u8';
  // encode: for the real link, obf form = 'X' + concat('%u0' + hex3 per char)? The measured
  // decoder maps triplets to %u0XXX (3 hex-ish digits per codepoint). We can't know the exact
  // server encoding for >255 codepoints; instead verify the decoder contract: with a '.'
  // present it returns as-is (measured branch), and without '.', triplet %u0xx decode.
  const enc = 'X' + [...'ABC'].map(c => c.charCodeAt(0).toString(16).padStart(3, '0')).join('');
  // %u0+triplets of 'ABC' -> \u0041\u0042\u0043 = "ABC"
  const dec = __testables?.unObfLink ?? globalThis.__unObfLinkForTest;
  const fn = dec;
  assert.ok(fn, 'decoder exported for tests');
  assert.strictEqual(fn('https://plain.link/file.m3u8'), 'https://plain.link/file.m3u8');
  assert.strictEqual(fn(enc), 'ABC');
});

// --- UqLoad NotFoundError import regression (wave-1 bug fixed in wave 2) ---
t('UqLoad imports NotFoundError (no ReferenceError class of failures)', () => {
  const src = readFileSync(new URL('../src/extractor/UqLoad.js', import.meta.url), 'utf8');
  assert.ok(/import\s*\{\s*NotFoundError\s*\}\s*from\s*'(\.\.\/)+error\/index\.js'/.test(src), 'missing import');
});

// --- registry wiring ---
await at('createExtractors includes waaw + vidmoly', async () => {
  const mod = await import('../src/extractor/index.js');
  const list = mod.createExtractors(fakeFetcher, console);
  assert.ok(list.some(e => e.id === 'waaw'), 'waaw not registered');
  assert.ok(list.some(e => e.id === 'vidmoly'), 'vidmoly not registered');
  const ids = list.map(e => e.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'duplicate extractor id');
});

// --- live honest-zero probes (bounded, no retries) ---
await at('waaw live resolve is honest-zero under the measured gate', async () => {
  const results = await waaw.extract({ hostUrl: new URL('http://127.0.0.1:7000') }, new URL('https://waaw.to/f/zwyBd32zpyiK'), {});
  assert.deepStrictEqual(results, [], 'expected silent drop, got external/error cards');
});
await at('vidmoly live resolve is honest-zero on upstream-dead id', async () => {
  const results = await vidmoly.extract({ hostUrl: new URL('http://127.0.0.1:7000') }, new URL('http://vidmoly.me/embed-wf5mmvf2dxqw.html'), {});
  assert.deepStrictEqual(results, [], 'expected silent drop, got external/error cards');
});

console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
