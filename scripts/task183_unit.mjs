// Task 183 unit checks: pixeldrain verdict fixes.
//  FIX A — file-level (pixeldrain) probes QUEUE on a busy concurrency budget
//          instead of insta-'unknown' (the starvation that leaked captcha'd
//          files onto cards fail-open, Endgame r1wpHyg5 live case).
//  FIX B — /info `availability` field is the download-state oracle: any
//          non-empty availability → 'dead' even when mime says video (the
//          Task 181 mime-upgrade blind spot).
// Both tests stub globalThis.fetch (no network).
import assert from 'node:assert';

const streamGate = (await import('../src/utils/streamGate.cjs')).default ?? (await import('../src/utils/streamGate.cjs'));

let pass = 0, fail = 0;
const tAsync = async (name, fn) => {
  try { await fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name}: ${e.message}`); }
};

const realFetch = globalThis.fetch;
function installFetch(handler) {
  globalThis.fetch = async (url, opts = {}) => handler(String(url), opts);
}
const restoreFetch = () => { globalThis.fetch = realFetch; };

// response stub helpers — the shapes fetchHlsLevel/probePixeldrain read:
// status, headers.get(...), text(), body (for cancel)
const H = (h = {}) => ({ get: (k) => h[k.toLowerCase()] ?? null });
const resText = (status, text, headers = {}) => ({
  status, ok: status >= 200 && status < 400, headers: H(headers), text: async () => text, body: null,
});

// 1) FIX B — plain-403 (no captcha marker in body) + /info availability=captcha
//    MUST be 'dead'. Before Task 183 this returned 'alive' (mime upgrade).
await tAsync('FIX B: plain-403 + /info availability=captcha → dead', async () => {
  const infoHits = [];
  installFetch((url, opts) => {
    const u = String(url);
    if (u.endsWith('/api/file/captest')) {
      if (opts.method === 'HEAD') return resText(403, '', { 'content-type': 'application/json' });
      // 403 body WITHOUT the captcha marker — the datacenter-gate class. The
      // /info availability oracle is then the ONLY correct detector.
      return resText(403, 'Forbidden', { 'content-type': 'text/plain' });
    }
    if (u.endsWith('/api/file/captest/info')) {
      infoHits.push(1);
      return resText(200, JSON.stringify({
        success: true, id: 'captest', name: 'Movie.2160p.mkv', mime_type: 'video/matroska',
        availability: 'file_rate_limited_captcha_required', availability_message: 'We have detected hotlinking.',
      }), { 'content-type': 'application/json' });
    }
    throw new Error('unexpected fetch ' + u);
  });
  try {
    const v = await streamGate.probe('https://pixeldrain.dev/api/file/captest');
    assert.strictEqual(v, 'dead');
    assert.strictEqual(infoHits.length, 1, 'the /info oracle must be consulted exactly once');
  } finally { restoreFetch(); }
});

// 2) FIX B — plain-403 + /info availability="" + video mime → 'alive' (unchanged)
await tAsync('FIX B: plain-403 + healthy /info → alive (no regression)', async () => {
  installFetch((url, opts) => {
    const u = String(url);
    if (u.endsWith('/api/file/oktest')) {
      if (opts.method === 'HEAD') return resText(403, '', { 'content-type': 'application/json' });
      return resText(403, 'Forbidden', { 'content-type': 'text/plain' });
    }
    if (u.endsWith('/api/file/oktest/info')) {
      return resText(200, JSON.stringify({
        success: true, id: 'oktest', name: 'Movie.2160p.mkv', mime_type: 'video/matroska',
        availability: '', availability_message: '',
      }), { 'content-type': 'application/json' });
    }
    throw new Error('unexpected fetch ' + u);
  });
  try {
    const v = await streamGate.probe('https://pixeldrain.dev/api/file/oktest');
    assert.strictEqual(v, 'alive');
  } finally { restoreFetch(); }
});

// 3) FIX B — HEAD-200 video path must NOT call /info (latency contract intact)
await tAsync('FIX B: HEAD-200 mkv → alive without /info round-trip', async () => {
  let infoCalls = 0;
  installFetch((url) => {
    if (String(url).endsWith('/api/file/headok/info')) infoCalls++;
    return resText(200, '', { 'content-type': 'video/x-matroska', 'content-disposition': 'inline; filename="Movie.2160p.mkv"' });
  });
  try {
    const v = await streamGate.probe('https://pixeldrain.dev/api/file/headok');
    assert.strictEqual(v, 'alive');
    assert.strictEqual(infoCalls, 0, 'healthy HEAD path must stay single-request');
  } finally { restoreFetch(); }
});

// 4) FIX B — zip mime with availability="" still dead (mime branch intact)
await tAsync('FIX B: zip mime still dead (mime branch preserved)', async () => {
  installFetch((url, opts) => {
    const u = String(url);
    if (u.endsWith('/api/file/ziptest')) {
      if (opts.method === 'HEAD') return resText(403, '', { 'content-type': 'application/json' });
      return resText(403, 'Forbidden', {});
    }
    if (u.endsWith('/api/file/ziptest/info')) {
      return resText(200, JSON.stringify({ success: true, name: 'pack.zip', mime_type: 'application/zip', availability: '' }), {});
    }
    throw new Error('unexpected fetch ' + u);
  });
  try {
    const v = await streamGate.probe('https://pixeldrain.dev/api/file/ziptest');
    assert.strictEqual(v, 'dead');
  } finally { restoreFetch(); }
});

// 5) FIX A — when all 6 slots are busy, a pixeldrain probe QUEUES (resolves
//    with a real verdict once a slot frees) instead of insta-'unknown'.
await tAsync('FIX A: busy-budget pixeldrain probe queues, lands verdict', async () => {
  // 6 hung probes occupy every slot: their HEAD is a manually-resolved deferred.
  const deferreds = [];
  const mkDeferred = () => { let r; const p = new Promise(res => { r = res; }); return { p, r }; };
  installFetch((url, opts) => {
    const u = String(url);
    const m = u.match(/api\/file\/(hung\d+)/);
    if (m && opts.method === 'HEAD') {
      const d = mkDeferred();
      deferreds.push({ id: m[1], r: d.r });
      return d.p;
    }
    // after release: healthy mkv answer
    return resText(200, '', { 'content-type': 'video/x-matroska', 'content-disposition': 'inline; filename="M.2160p.mkv"' });
  });
  try {
    const hung = ['hung1', 'hung2', 'hung3', 'hung4', 'hung5', 'hung6']
      .map(id => streamGate.probe(`https://pixeldrain.dev/api/file/${id}`));
    await new Promise(r => setTimeout(r, 60)); // let all six acquire their slots
    const queued = streamGate.probe('https://pixeldrain.dev/api/file/late7');
    // The queued probe must NOT settle instantly (the old insta-'unknown').
    const loser = await Promise.race([
      queued.then(() => 'settled'),
      new Promise(r => setTimeout(() => r('pending'), 250)),
    ]);
    assert.strictEqual(loser, 'pending', 'queued probe must wait for a slot (old code insta-unknown)');
    // Release the six → slots free → the queued probe lands a REAL verdict.
    for (const d of deferreds) d.r();
    const v = await Promise.race([queued, new Promise((_, rej) => setTimeout(() => rej(new Error('queued probe never settled')), 5000))]);
    assert.strictEqual(v, 'alive', 'queued probe must land the real verdict after a slot frees');
    await Promise.all(hung);
  } finally { restoreFetch(); }
});

// 6) FIX A — non-file-level (HLS) hosts keep the insta-'unknown' busy path
await tAsync('FIX A: HLS-class busy path stays insta-unknown (latency contract)', async () => {
  const mkDeferred = () => { let r; const p = new Promise(res => { r = res; }); return { p, r }; };
  const d = mkDeferred();
  installFetch((url, opts) => {
    if (String(url).includes('hung-hls.example')) return d.p;
    return resText(200, '', { 'content-type': 'video/x-matroska' });
  });
  try {
    // occupy one slot with a hung HLS-class probe (nexabloom = gated, not file-level)
    const slot = streamGate.probe('https://fetch.nexabloom.top/hung/master.m3u8');
    await new Promise(r => setTimeout(r, 40));
    // a second HLS-class probe while 1 slot busy and 5 free → runs normally;
    // force the busy condition instead: probe with 6 occupied is covered by
    // test 5's class; here assert the BUSY return for non-file hosts by
    // occupying all six.
    const six = [slot];
    // five more hung HLS probes
    for (let i = 0; i < 5; i++) six.push(streamGate.probe(`https://fetch.nexabloom.top/hung${i}/master.m3u8`));
    await new Promise(r => setTimeout(r, 60));
    const busy = await streamGate.probe('https://fetch.nexabloom.top/late/master.m3u8');
    assert.strictEqual(busy, 'unknown', 'non-file-level probes keep the insta-unknown busy path');
    d.r(); // release the hung fetches
    await Promise.allSettled(six);
  } finally { restoreFetch(); }
});

console.log(`\ntask183_unit: ${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
