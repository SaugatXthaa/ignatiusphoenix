// Task 438 — unit pins for the Source.handle EMPTY-RESULT CACHE contract.
//
// User report (2026-11-02): "only 4 sources are returning streams, 4khdhub,
// cinewave, hdhub4u, framex — check properly in production as a user, don't
// guess." Production-measured root cause: the Task 69/70 empty-TTL LADDER
// (15s → 60s on consecutive empties) turned contended zeros into 60s
// refresh-window lockouts — three plain /stream rounds returned 0 cards at
// 15-18s (cached-empty replay) while solo probes delivered 4-21 cards each.
// Fix: flat 15s empty TTL (the pre-Task-69 semantics; failures still never
// cached). This suite pins the contract at the real Source.handle layer with
// a stub subclass, so a future ladder re-introduction fails here first.
//
// Pins:
//   P1 empty result is cached and replayed within the TTL (no re-scrape)
//   P2 the first empty's cache expires at ~15s (re-scrape happens)
//   P3 a SECOND consecutive empty does NOT climb to a 60s rung (re-scrapes
//      again at ~15s) — the exact lockout the user report exposed
//   P4 non-empty results are cached (replay) with the 15min-capped TTL
//   P5 a thrown (non-NotFound) error is NEVER cached — next call re-runs
//   P6 season/episode keys don't collide with the movie key
import { Source } from '../src/source/Source.js';

let pass = 0, fail = 0;
const ok = (cond, name) => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name}`); }
};

const ctx = { ip: '127.0.0.1', config: { multi: 'on', en: 'on' } }; // anon identity
const id = { id: 'tt4380001' };

class StubSource extends Source {
  constructor(mode) { super(); this.id = `stub_${mode}`; this.label = 'Stub'; this.domainKey = 'stub.example'; this.mode = mode; this.runs = 0; }
  async handleInternal(ctx, type, id2) {
    this.runs++;
    if (this.mode === 'empty') return [];
    if (this.mode === 'flip') return this.runs % 2 === 0 ? [] : [{ url: 'https://cdn.example/file.mp4', meta: { title: 'x' } }];
    if (this.mode === 'error') throw new Error('upstream 500');
    return [{ url: 'https://cdn.example/file.mp4', meta: { title: 'x' } }, { url: 'https://cdn.example/file2.mp4', meta: { title: 'y' } }];
  }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// P1 + P2 — first empty: replay inside 15s, re-run after expiry.
const emptySrc = new StubSource('empty');
await emptySrc.handle(ctx, 'movie', id);
const r1b = await emptySrc.handle(ctx, 'movie', id);
ok(emptySrc.runs === 1 && Array.isArray(r1b) && r1b.length === 0, 'P1 empty cached + replayed without re-run');
await sleep(15_400);
await emptySrc.handle(ctx, 'movie', id);
ok(emptySrc.runs === 2, 'P2 empty cache expires ~15s → re-scrape (no 60s rung after ONE empty)');

// P3 — second consecutive empty must ALSO expire at ~15s (ladder would pin 60s).
await sleep(15_400);
await emptySrc.handle(ctx, 'movie', id);
ok(emptySrc.runs === 3, 'P3 second consecutive empty still re-scrapes at ~15s (ladder climb dead)');

// P4 — non-empty caching (fresh identity so P1-P3 empties don't apply).
const fullSrc = new StubSource('full');
await fullSrc.handle(ctx, 'movie', id);
await fullSrc.handle(ctx, 'movie', id);
ok(fullSrc.runs === 1, 'P4 non-empty cached + replayed');

// P5 — thrown errors are never cached.
const errSrc = new StubSource('error');
let threw = 0;
for (let i = 0; i < 2; i++) {
  try { await errSrc.handle(ctx, 'movie', id); } catch { threw++; }
}
ok(threw === 2 && errSrc.runs === 2, 'P5 error re-thrown and re-run (never cached)');

// P6 — season/episode key separation.
const epSrc = new StubSource('full');
const s1 = { id: 'tt4380002', season: 1, episode: 1 };
const s2 = { id: 'tt4380002', season: 1, episode: 2 };
await epSrc.handle(ctx, 'series', s1);
await epSrc.handle(ctx, 'series', s2);
ok(epSrc.runs === 2, 'P6 S1E1 vs S1E2 do not collide');

console.log(`\ntask438_empty_cache_unit: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
