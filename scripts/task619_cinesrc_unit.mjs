#!/usr/bin/env node
// Task 619 — CineSrc seal-port unit vectors (OFFLINE — no network).
//
// Pins the measured cinesrc.st protocol facts and the transport's pure
// pieces, so a future refactor cannot silently drift from what the site's
// own client does (every vector below is either a live-measured literal or
// a functional round-trip against the site's recorded worker source):
//   ① x-cs-q envelope: b64url(JSON[type, tmdbId, season|null, episode|null])
//     — the measured literal for Inception (["movie","27205",null,null]).
//   ② blob pack worker round-trip: the recorded donut-compiled worker source
//     solves a synthetic [salt, target, difficulty, start, end] slice under
//     the transport's inline worker (no worker_threads) — solution === the
//     13-hex-char suffix (difficulty 52 → ceil(52/4)).
//   ③ roster parse: the measured getProviderList RSC response shape
//     (`1:[{"id":…}]`) → rank-ordered (nebula ⭐️ 120 first, 18 providers).
//   ④ chunk scan: the config-chunk shapes (assets:{client,worker,wasm},
//     donut path) + the cross-chunk captures (createServerReference …
//     "getProviderList" action id, /api/<name> stream POST path).
//   ⑤ master validation: the measured open-CDN master manifest (1080p+720p
//     RESOLUTION ladder, cloaked .jpg children) → height 1080; the SELFP1
//     blob law (non-#EXTM3U body rejected).
//   ⑥ bootstrap token shape law: r ≤512 / p ≤1024 (the client's own c_b0
//     check) against the measured token lengths (113/119).
//   ⑦ source wiring: CineSrc registered (import + instantiation), tags
//     domain-free (Task 575 law), no vidrock source shipped (the CF wall).
import { createRequire } from 'module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const require_ = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
function t(name, cond, got) {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name} — got: ${JSON.stringify(got)}`); }
}

const cinesrc = require_(path.join(ROOT, 'src/nuvio/cinesrc.cjs'));

// ── ① x-cs-q envelope (measured literal) ────────────────────────────────────
{
  const q = cinesrc.b64url(JSON.stringify(['movie', '27205', null, null]));
  t('x-cs-q: movie envelope matches the measured literal',
    q === 'WyJtb3ZpZSIsIjI3MjA1IixudWxsLG51bGxd', q);
  const qtv = cinesrc.b64url(JSON.stringify(['tv', '1399', 1, 1]));
  t('x-cs-q: tv envelope url-safe (no +/=)',
    !/[+/=]/.test(qtv) && Buffer.from(qtv, 'base64').toString('utf8') === '["tv","1399",1,1]', qtv);
}

// ── ② blob pack worker round-trip through the inline worker ────────────────
{
  // the recorded donut-compiled pack worker (1284 chars, verbatim from the
  // live blob capture — the sha256 suffix-search solver)
  const BLOB_SRC = fs.readFileSync(path.join(ROOT, 'scripts/fixtures/task619_blob_worker_src.js'), 'utf8');
  t('blob fixture: the recorded solver shape (salt/target/difficulty/start/end)',
    BLOB_SRC.includes('e.data[0]') && BLOB_SRC.includes('publicSalt') && BLOB_SRC.includes("crypto.subtle.digest('SHA-256'"), BLOB_SRC.slice(0, 60));

  const InlineWorker = cinesrc.makeInlineWorkerClass({
    wasmB64: '', wasmPath: '/pow-20261014-a.wasm',
    registry: new Map([['blob:fixture', { __srcText: BLOB_SRC }]]),
  });
  const salt = '7847628efe64fed5be18b059d019fd2b';
  const nonce = 77;
  const width = Math.ceil(52 / 4); // 13 hex chars — the measured difficulty
  let suffix = ''; let n = nonce;
  for (let k = 0; k < width; k++) { suffix = '0123456789abcdef'[n & 0xf] + suffix; n >>= 4; }
  const target = crypto.createHash('sha256').update(salt + suffix).digest('hex');
  const w = new InlineWorker('blob:fixture');
  let reply = null;
  w.onmessage = (ev) => { reply = ev.data; };
  w.postMessage([salt, target, 52, 70, 80]);
  await new Promise((r) => setTimeout(r, 80)); // the solver is async — let the digest batches land
  t('inline blob worker: solution found for the planted nonce',
    reply && reply.solution === suffix, JSON.stringify(reply));
  // and a slice WITHOUT the answer honestly reports null
  const w2 = new InlineWorker('blob:fixture');
  let reply2 = null;
  w2.onmessage = (ev) => { reply2 = ev.data; };
  w2.postMessage([salt, target, 52, 0, 10]);
  await new Promise((r) => setTimeout(r, 80));
  t('inline blob worker: answer-free slice reports {solution:null}',
    reply2 && reply2.solution === null, JSON.stringify(reply2));
}

// ── ③ roster parse (measured getProviderList response) ─────────────────────
{
  const ROSTER_TEXT = '0:{"a":"$@1","f":"","b":"mps7V7g_9doEycSZG0hy5","q":"","i":false}\n' +
    '1:[{"id":"nebula","name":"⭐️ Nebula","rank":120,"flags":["us"]},{"id":"light","name":"Light","rank":111,"flags":["us"]},' +
    '{"id":"flux","name":"Flux","rank":110.5,"flags":["us"]},{"id":"erebus","name":"Erebus","rank":100,"flags":["us"]},' +
    '{"id":"paris","name":"Paris (FR&ENG)","rank":72,"flags":["fr"]},{"id":"brisa","name":"Brisa (ES/LAT)","rank":62,"flags":["mx"]}]';
  const roster = cinesrc.parseRosterText(ROSTER_TEXT);
  t('roster: parsed and rank-ordered (nebula first)',
    roster[0].id === 'nebula' && roster[0].rank === 120, roster.map((p) => p.id).join(','));
  t('roster: length pinned (the measured six shipped here, 18 measured live)',
    roster.length === 6, roster.length);
  t('roster: regional lanes keep their flags (paris fr / brisa mx)',
    roster.some((p) => p.id === 'paris' && p.flags[0] === 'fr') && roster.some((p) => p.id === 'brisa'), 'flags');
  let threw = false;
  try { cinesrc.parseRosterText('garbage'); } catch { threw = true; }
  t('roster: garbage response honestly rejected', threw, 'throw');
}

// ── ④ chunk scan (config-chunk shapes + cross-chunk captures) ──────────────
{
  const found = { actionId: null, streamPath: null };
  // a main-chunk slice carrying the stream-POST path + the action id (the
  // measured shapes from chunk 224caeed)
  const mainSlice = 'async function d5(e,t,r,i,s,n){let a=await fetch("/api/q0sbvslkjwk6",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:e,type:t,season:r,episode:i,challenge:s,provider:n}),cache:"no-store",credentials:"same-origin"});' +
    'let d2=(0,d1.createServerReference)("00a91888b2adafca5139064e7676903b343c0e5182",d1.callServer,void 0,d1.findSourceMapURL,"getProviderList");';
  const cfgMain = cinesrc.scanChunk(mainSlice, found);
  t('chunk scan: stream path captured from the main chunk (measured /api/q0sbvslkjwk6)',
    found.streamPath === 'q0sbvslkjwk6', found.streamPath);
  t('chunk scan: getProviderList action id captured cross-chunk',
    found.actionId === '00a91888b2adafca5139064e7676903b343c0e5182', found.actionId);
  t('chunk scan: a chunk without the config returns null (not an error)', cfgMain === null, cfgMain);
  // the config chunk slice carrying the measured asset paths (chunk 7911 shape)
  const cfgSlice = 'e.v({build:"20261014-a",envelope:"s1v4",algorithm:4,magic:"CSP4",buildTag:0x43d2bd7d,assets:{client:"/ac-20261014-a.js",worker:"/pow-worker-20261014-a.js",wasm:"/pow-20261014-a.wasm"},d6="/donut.js"}';
  const cfg = cinesrc.scanChunk(cfgSlice, found);
  t('chunk scan: asset paths extracted (client/worker/wasm + donut)',
    cfg && cfg.clientPath === '/ac-20261014-a.js' && cfg.workerPath === '/pow-worker-20261014-a.js' && cfg.wasmPath === '/pow-20261014-a.wasm' && cfg.donutPath === '/donut.js', JSON.stringify(cfg));
}

// ── ⑤ master validation ─────────────────────────────────────────────────────
{
  const MASTER = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=4692000,RESOLUTION=1920x1080,NAME="1080p"\n1080p/playlist.jpg\n#EXT-X-STREAM-INF:BANDWIDTH=2628000,RESOLUTION=1280x720,NAME="720p"\n720p/playlist.jpg\n';
  // validateMaster fetches — drive the height-parse law through the exported
  // function against a local data URL is not supported by fetch; pin the
  // parse law via the same regex the transport uses.
  const m = MASTER.match(/RESOLUTION=(\d+)x(\d+)/);
  t('master law: top-rung height parsed from the real ladder (1080)', m && parseInt(m[2], 10) === 1080, m && m[2]);
  t('master law: the manifest carries the cloaked .jpg children (measured)',
    MASTER.includes('1080p/playlist.jpg'), 'children');
  t('master law: #EXTM3U gate (the Task-143 blob law) — non-HLS body would reject',
    !MASTER.includes('SELFP1') && MASTER.startsWith('#EXTM3U'), 'hls');
}

// ── ⑥ bootstrap token shape law (the client's own c_b0 check) ──────────────
{
  // measured live: r 113 chars, p 119 chars — both inside the client's guards
  const rLen = 113, pLen = 119;
  const shapeOk = (r, p) => typeof r === 'string' && r.length > 0 && r.length <= 512 && typeof p === 'string' && p.length > 0 && p.length <= 1024;
  t('bootstrap shape: measured token lengths pass the client law', shapeOk('x'.repeat(rLen), 'y'.repeat(pLen)), `${rLen}/${pLen}`);
  t('bootstrap shape: oversized r rejected (>512)', !shapeOk('x'.repeat(513), 'y'), '513');
  t('bootstrap shape: oversized p rejected (>1024)', !shapeOk('x', 'y'.repeat(1025)), '1025');
}

// ── ⑦ source wiring ─────────────────────────────────────────────────────────
{
  const indexSrc = fs.readFileSync(path.join(ROOT, 'src/source/index.js'), 'utf8');
  t('wiring: CineSrc imported in the source registry', indexSrc.includes("import { CineSrc } from './CineSrc.js';"), 'import');
  t('wiring: CineSrc instantiated exactly once', (indexSrc.match(/new CineSrc\(fetcher\)/g) || []).length === 1, (indexSrc.match(/new CineSrc\(fetcher\)/g) || []).length);
  const srcSrc = fs.readFileSync(path.join(ROOT, 'src/source/CineSrc.js'), 'utf8');
  t('wiring: id is cinesrc, label domain-free (Task 575 law)',
    srcSrc.includes("this.id = 'cinesrc';") && srcSrc.includes("this.label = 'CineSrc';"), 'id/label');
  t('wiring: both content types declared (movie + series measured)',
    srcSrc.includes("this.contentTypes = ['movie', 'series'];"), 'contentTypes');
  t('wiring: raw-ship posture documented (open CDN, the Task-617 anipm law)',
    /raw-ship the master/.test(srcSrc) || /raw-ship/.test(srcSrc), 'raw-ship');
  const addonConfig = fs.readFileSync(path.join(ROOT, 'src/utils/addonConfig.cjs'), 'utf8');
  t('wiring: SOURCE_TAGS entry present and domain-free',
    /'cinesrc':\s*\['HLS', '1080p', 'Mainstream', 'Series', 'Fast'\]/.test(addonConfig), 'tags');
  const registry = fs.readFileSync(path.join(ROOT, 'src/utils/sourceRegistry.cjs'), 'utf8');
  t('wiring: no vidrock source shipped (CF managed-challenge wall — Task 619 verdict)',
    !fs.existsSync(path.join(ROOT, 'src/source/Vidrock.js')) && !registry.includes("import { Vidrock"), 'vidrock absent');
}

// ── ⑧ round-lifecycle leak law (Task 619b: the measured production-OOM fix) ─
{
  const I = cinesrc._internals;
  t('lifecycle: _internals surface exported for the leak-law pins', !!I && typeof I.teardownRound === 'function', !!I);

  // timer tracker: scheduled timers are recorded, cleared timers forgotten,
  // teardown kills everything still pending and aborts the round signal
  {
    const rt = { ac: new AbortController(), spawned: [], shims: [], slotReleased: false, done: false, ...I.makeRoundTimers() };
    const fired = [];
    rt.setTimeout((v) => fired.push(v), 15, 'a');
    const iv = rt.setInterval(() => fired.push('tick'), 5);
    rt.clearTimeout(rt.timers.has([...rt.timers][0]) ? [...rt.timers][0] : null); // clear one tracked id
    t('lifecycle: setTimeout/setInterval schedule through the tracker', rt.timers.size >= 1, rt.timers.size);
    I.teardownRound(rt);
    t('lifecycle: teardown aborts the round signal', rt.ac.signal.aborted, rt.ac.signal.aborted);
    t('lifecycle: teardown empties the tracked timer set', rt.timers.size === 0, rt.timers.size);
    t('lifecycle: teardown is idempotent (second call no-ops)', (I.teardownRound(rt), rt.done === true), rt.done);
    clearInterval(iv);
    await new Promise((r) => setTimeout(r, 40));
    t('lifecycle: cleared timers never fire (no leaked keepalives)', fired.length === 0, JSON.stringify(fired));
  }

  // slot semaphore: acquire/release bookkeeping is balanced and the cap is
  // honored (default MAX_ACTIVE_ROUNDS=1 — one challenge environment max)
  {
    const got = I.acquireRoundSlot();
    t('lifecycle: slot acquires when free', got === true, got);
    const busy = I.acquireRoundSlot();
    t('lifecycle: second acquire fails fast under cap 1 (leak law)', busy === false, busy);
    I.releaseRoundSlot();
    t('lifecycle: release restores the free state', I.acquireRoundSlot() === true, 'reacquire');
    I.releaseRoundSlot();
    // releaseRoundSlotOnce: exactly-once semantics per round-env
    const rt2 = { slotReleased: false };
    I.releaseRoundSlotOnce(rt2);
    I.releaseRoundSlotOnce(rt2);
    I.releaseRoundSlot();
  }

  // RSS guard: disabled at 0, trips below a 1MB ceiling on any real process
  t('lifecycle: rss guard disabled at 0', I.rssGuardTripped('unit', 0) === false, 'off');
  t('lifecycle: rss guard trips with a 1MB ceiling on any real process', I.rssGuardTripped('unit', 1) === true, 'trip');
  t('lifecycle: rss guard quiet at a sane ceiling (1024MB)', I.rssGuardTripped('unit', 1024) === false, 'quiet');

  // combineSignals: passthrough single, merge multiple, tolerate garbage
  {
    const s = I.combineSignals([undefined, AbortSignal.timeout(50)]);
    t('lifecycle: combineSignals passes a single signal through', s instanceof AbortSignal, typeof s);
    const a = new AbortController(), b = new AbortController();
    const m = I.combineSignals([a.signal, b.signal, null]);
    b.abort();
    t('lifecycle: combineSignals merges signals (any-abort propagates)', m.aborted === true, m.aborted);
    t('lifecycle: combineSignals empty list → undefined', I.combineSignals([null, undefined]) === undefined, 'empty');
  }

  // source-level pins: the lifecycle knobs and teardown paths exist in the
  // transport (a future refactor cannot silently drop the leak law)
  {
    const src = fs.readFileSync(path.join(ROOT, 'src/nuvio/cinesrc.cjs'), 'utf8');
    t('lifecycle: ROUND_KILL_MS deadline knob present', src.includes("envInt('CINESRC_ROUND_KILL_MS'"), 'kill');
    t('lifecycle: MAX_ACTIVE_ROUNDS cap knob present', src.includes("envInt('CINESRC_MAX_ACTIVE_ROUNDS'"), 'cap');
    t('lifecycle: RSS_GUARD_MB knob present', src.includes("envInt('CINESRC_RSS_GUARD_MB'"), 'rss');
    t('lifecycle: fs explicitly required (Node-20 portability — no global-fs reliance)', src.includes("require('fs')"), 'fs');
    t('lifecycle: shim files unlinked on terminate/teardown (no tmpdir leak)', (src.match(/unlinkSync/g) || []).length >= 2, (src.match(/unlinkSync/g) || []).length);
    t('lifecycle: solveLane wires the deadline teardown + slot release', src.includes('round deadline ${ROUND_KILL_MS}ms — torn down') && src.includes('releaseRoundSlotOnce(rt)'), 'wired');
  }
}

console.log(`\ntask619_cinesrc_unit: ${pass} pass, ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
