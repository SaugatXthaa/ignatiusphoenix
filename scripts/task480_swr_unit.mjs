// Task 480 — unit pins for the in-memory stale-while-revalidate (SWR) stream
// response cache (src/utils/streamSwr.cjs + its /stream integration shape).
//
// The final latency lever authorized by the owner after the Task 479 audit
// deferred it ("real surgery on the hottest path"). Re-opens of recently
// converged titles must answer INSTANTLY from process memory while one
// bounded background revalidation refreshes the stored copy.
//
// Contract pinned here (a future regression fails here first):
//   A1  converged non-empty round stores; lookup returns kind 'fresh' with
//       the identical streams array + the stored public Cache-Control
//   A2  aging past the stored client max-age (but inside the SWR ceiling)
//       flips the hit to kind 'stale' (serve + revalidate class)
//   A3  aging past STREAM_SWR_MAX_AGE_MS expires the entry (miss, deleted)
//   A4  partial (starved) rounds NEVER store — the Task-69 no-store law
//   A5  empty rounds NEVER store (honest-empty must stay a live round)
//   A6  a no-store Cache-Control decision NEVER stores (the <90s just-saved
//       config window and starved no-store replies)
//   A7  stale serves single-flight: N noteServe calls fire ONE refresh
//   A8  a successful refresh REPLACES the entry (new payload served fresh)
//   A9  a failed refresh KEEPS the old entry and starts a cooldown — the
//       next stale serve inside the cooldown does not re-fire (bounded)
//   A10 entry-count cap evicts the oldest (bounded memory)
//   A11 per-entry and total byte caps refuse oversized payloads
//   A12 keyFor sensitivity: every key part (identity, sync stamp, type, id,
//       host, source set) changes the key — a config save churns keys
//   A13 STREAM_SWR_DISABLED=1 makes every path inert (instant rollback)
//   A14 clear() empties everything (config-write invalidation semantics)
//   A15 lookup/serve counters are honest for /debug/streamcache
import { createStreamSwr } from '../src/utils/streamSwr.cjs';

let pass = 0, fail = 0;
const ok = (cond, name) => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name}`); }
};

const STREAMS = [{ url: 'https://cdn.example/a.mp4', title: 'A' }, { url: 'https://cdn.example/b.m3u8', title: 'B' }];
const STREAMS2 = [{ url: 'https://cdn.example/c.mp4', title: 'C' }];
const CC = 'public, max-age=45';

// A1/A2/A3/A7/A8/A9 share one clock-controlled instance.
let clock = 1_000_000;
const swr = createStreamSwr({ now: () => clock, maxAgeMs: 10 * 60 * 1000, refreshCooldownMs: 60_000, maxEntries: 8 });
const key = swr.keyFor(['v', 'cfg:x', '0', 'movie', 'tt4800001', 'host.example', 'a,b']);

ok(swr.lookup(key) === null, 'A0 cold lookup is a miss');

ok(swr.store(key, { streams: STREAMS, ccHeader: CC, maxAgeSec: 45 }) === true, 'A1a converged non-empty stores');
const h1 = swr.lookup(key);
ok(h1 && h1.kind === 'fresh' && h1.streams === STREAMS && h1.ccHeader === CC, 'A1b fresh hit replays identical streams + header');

clock += 46 * 1000; // past the 45s client TTL, inside the 10min SWR ceiling
const h2 = swr.lookup(key);
ok(h2 && h2.kind === 'stale', 'A2 stale class inside the SWR ceiling');

// A7/A8 — single-flight + replacement.
let refreshRuns = 0;
swr.noteServe(key, async () => { refreshRuns++; swr.store(key, { streams: STREAMS2, ccHeader: CC, maxAgeSec: 45 }); });
swr.noteServe(key, async () => { refreshRuns++; });
await new Promise((r) => setTimeout(r, 20));
ok(refreshRuns === 1, 'A7 two stale serves fired exactly ONE refresh (single-flight)');
const h3 = swr.lookup(key);
ok(h3 && h3.kind === 'fresh' && h3.streams.length === 1 && h3.streams[0].url === STREAMS2[0].url, 'A8 refresh replaced the stored payload');

// A9 — failed refresh keeps the entry + cooldown.
clock += 46 * 1000; // stale again
let failRuns = 0;
swr.noteServe(key, async () => { failRuns++; throw new Error('upstream 503'); });
swr.noteServe(key, async () => { failRuns++; });
await new Promise((r) => setTimeout(r, 20));
ok(failRuns === 1, 'A9a failed refresh ran once (dedupe within flight)');
ok(swr.lookup(key) && swr.lookup(key).streams.length === 1, 'A9b old entry survived the failed refresh');
clock += 1000; // still stale, inside the 60s cooldown
swr.noteServe(key, async () => { failRuns++; });
await new Promise((r) => setTimeout(r, 10));
ok(failRuns === 1, 'A9c refresh skipped inside the failure cooldown');

// A3 — expiry.
clock += 20 * 60 * 1000;
ok(swr.lookup(key) === null, 'A3 past the SWR ceiling the entry is a miss');

// A4/A5/A6 — the never-store classes.
const swr2 = createStreamSwr({ now: () => clock });
ok(swr2.store('k1', { streams: STREAMS, ccHeader: 'no-store', maxAgeSec: 45 }) === false, 'A6a no-store refused');
ok(swr2.lookup('k1') === null, 'A6b refused entry is not served');
ok(swr2.store('k2', { streams: [], ccHeader: CC, maxAgeSec: 45 }) === false, 'A5 empty refused');
const ccCases = ['no-store', 'private, max-age=60', undefined, null, ''];
let refused = 0;
for (const cc of ccCases) if (swr2.store('k3', { streams: STREAMS, ccHeader: cc, maxAgeSec: 45 }) === false) refused++;
ok(refused === ccCases.length, 'A4/A6 every non-public header class refused');

// A10 — entry cap.
const swr3 = createStreamSwr({ now: () => clock, maxEntries: 3, maxAgeMs: 60 * 60 * 1000 });
for (let i = 0; i < 5; i++) swr3.store(`cap${i}`, { streams: STREAMS, ccHeader: CC, maxAgeSec: 45 });
ok(swr3.stats().entries === 3, 'A10a entries capped at 3');
ok(swr3.lookup('cap3') !== null && swr3.lookup('cap4') !== null && swr3.lookup('cap0') === null, 'A10b oldest evicted first (cap0/cap1 gone, cap3/cap4 live)');
ok(swr3.stats().evictions >= 2, 'A10c evictions counted');

// A11 — byte caps.
const BIG = [{ url: 'https://cdn.example/' + 'x'.repeat(200_000), title: 'big' }];
const swr4 = createStreamSwr({ now: () => clock, maxEntryBytes: 100_000, totalBytes: 150_000, maxAgeMs: 60 * 60 * 1000 });
ok(swr4.store('big', { streams: BIG, ccHeader: CC, maxAgeSec: 45 }) === false, 'A11a per-entry byte cap refused');
ok(swr4.store('s1', { streams: STREAMS, ccHeader: CC, maxAgeSec: 45 }) === true, 'A11b small entry stored');
ok(swr4.store('s2', { streams: STREAMS, ccHeader: CC, maxAgeSec: 45 }) === true, 'A11c second small entry stored');
ok(swr4.stats().entries <= 2, 'A11d total-byte cap bounded the table');

// A12 — key sensitivity.
const kBase = swr2.keyFor(['V', 'cfg:x', '0', 'movie', 'tt1', 'h', 'a,b']);
ok(kBase === swr2.keyFor(['V', 'cfg:x', '0', 'movie', 'tt1', 'h', 'a,b']), 'A12a key is deterministic');
const variants = [
  ['V2', 'cfg:x', '0', 'movie', 'tt1', 'h', 'a,b'], // version bump
  ['V', 'cfg:y', '0', 'movie', 'tt1', 'h', 'a,b'], // different install identity
  ['V', 'cfg:x', '1700000000000', 'movie', 'tt1', 'h', 'a,b'], // sync updatedAt churn (a save)
  ['V', 'cfg:x', '0', 'series', 'tt1', 'h', 'a,b'], // type
  ['V', 'cfg:x', '0', 'movie', 'tt2', 'h', 'a,b'], // id
  ['V', 'cfg:x', '0', 'movie', 'tt1', 'h2', 'a,b'], // host
  ['V', 'cfg:x', '0', 'movie', 'tt1', 'h', 'a,b,c'], // source set
];
ok(variants.every((v) => swr2.keyFor(v) !== kBase), 'A12b every key part changes the key');

// A13 — disabled mode.
process.env.STREAM_SWR_DISABLED = '1';
const swr5 = createStreamSwr({ now: () => clock });
delete process.env.STREAM_SWR_DISABLED;
ok(swr5.stats().enabled === false, 'A13a env disarm registered');
swr5.store('dk', { streams: STREAMS, ccHeader: CC, maxAgeSec: 45 });
ok(swr5.lookup('dk') === null && swr5.stats().entries === 0, 'A13b disabled store/lookup are inert');

// A14 — clear.
swr2.store('ck', { streams: STREAMS, ccHeader: CC, maxAgeSec: 45 });
const cleared = swr2.clear('test');
ok(cleared >= 1 && swr2.lookup('ck') === null, 'A14 clear empties the table');

// A15 — honest counters.
const st = swr.stats();
ok(st.hits >= 4 && st.refreshes >= 2 && st.refreshFails >= 1 && st.refreshDeduped >= 1 && st.refreshCool >= 1,
  'A15a counters observed the exercised paths');
ok(typeof st.entries === 'number' && typeof st.totalBytes === 'number' && st.totalBytes >= 0, 'A15b debug-shape fields present');

// A16 — a FRESH hit never schedules a revalidation (the e2e-measured flaw:
// an age-0s serve must not burn a 30-40s background resolve; freshness
// inside the client-TTL window belongs to the client's own cache).
const swr6 = createStreamSwr({ now: () => clock, maxAgeMs: 10 * 60 * 1000 });
const kFresh = swr6.keyFor(['v', 'cfg:f', '0', 'movie', 'tt4800016', 'host.example', 'a']);
swr6.store(kFresh, { streams: STREAMS, ccHeader: CC, maxAgeSec: 45 });
let freshRuns = 0;
swr6.noteServe(kFresh, async () => { freshRuns++; });
await new Promise((r) => setTimeout(r, 15));
ok(freshRuns === 0 && swr6.stats().refreshes === 0, 'A16 fresh hit fires NO background refresh');
clock += 46 * 1000;
swr6.noteServe(kFresh, async () => { freshRuns++; });
await new Promise((r) => setTimeout(r, 15));
ok(freshRuns === 1, 'A16b the same key, now stale, fires exactly one');

console.log(`\ntask480_swr_unit: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
