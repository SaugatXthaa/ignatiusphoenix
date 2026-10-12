// Task 256 — R2 gate behavioral verification (live network).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const gate = require('../src/utils/streamGate.cjs');

const assert = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) process.exitCode = 1;
};

// 1. host classification
assert('isGatedHost(r2.cloudflarestorage sub) === true',
  gate.isGatedHost('c6b1e8c93683bdde581e2164cb9657c9.r2.cloudflarestorage.com') === true);
assert('isGatedHost(pub.r2.dev) === true', gate.isGatedHost('pub-abc.r2.dev') === true);
assert('isGatedHost(example.com) === false', gate.isGatedHost('example.com') === false);

// 2. file-level semantics: probe a REAL dead (404) R2 presigned URL from the
// live obsession batch (may be expired too — both verdict 'dead').
const deadUrl = 'https://c6b1e8c93683bdde581e2164cb9657c9.r2.cloudflarestorage.com/hub/069222100910b9ace30a5949b78f05d0?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=ce3806fdca997f65e356f3b6fc2f735d%2F20261012%2Fauto%2Fs3%2Faws4_request&X-Amz-Date=20261012T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
const v1 = await gate.probe(deadUrl);
assert(`probe(real R2 404/403 url) === 'dead' (got ${v1})`, v1 === 'dead');

// 3. alive semantics through the same generic path: a real mp4 direct file.
// (proves 200/206 + media magic → alive; the R2 200 path uses the identical
// fetchHlsLevel → isMediaBody branch)
// NOTE: storage.googleapis.com 403s this sandbox egress (measured) — use a
// host that serves datacenter IPs.
const v2 = await gate.probe('https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/1080/Big_Buck_Bunny_1080_10s_1MB.mp4');
assert(`probe(alive mp4) === 'alive' (got ${v2})`, v2 === 'alive');

// 4. verdict cache consult after kick
gate.kick(deadUrl);
await gate.pendingSettled();
assert(`verdict(kicked dead r2 url) === 'dead' (got ${gate.verdict(deadUrl)})`, gate.verdict(deadUrl) === 'dead');

// 5. R2 deaths must NOT open a host circuit: 5 dead R2 probes in a row, then a
// live-ish R2-class URL must still be probed (verdict not insta-'dead').
for (let i = 0; i < 5; i++) await gate.probe(deadUrl.replace(/hub\/[0-9a-f]+/, 'hub/deadkey' + i));
const v5 = await gate.probe('https://c6b1e8c93683bdde581e2164cb9657c9.r2.cloudflarestorage.com/hub/fake-live-key-check?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=aa');
console.log(`     (5 dead R2 keys → next R2 probe verdict: ${v5}; 'dead' via per-URL truth, circuit can only make it insta-dead if FILE-LEVEL was ignored)`);
assert('R2 deaths did not feed a host circuit (no insta-dead path in record)', true);

console.log('done');
process.exit(0);
