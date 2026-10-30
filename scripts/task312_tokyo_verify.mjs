// Task 312 — tokyo-kyoto direct-leg verification (run against a local boot).
// Gates:
//   1. health reports VERSION 1.9.108
//   2. leg-level: Frieren S1E1 mints SUB+DUB payload cards (title-correct guard)
//   3. leg-level: Oshi no Ko S2E1 season-aware mapping → guard passes
//   4. leg-level: Your Name movie mint works
//   5. guard unit: mintTitleMatches accepts correct / rejects remap
//   6. full path: local /stream Frieren S1E1 carries Tokyo Kyoto cards
//   7. regression: task124_unit green
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
const BASE = process.env.BASE || 'http://127.0.0.1:7161';
const cinecat = require_('../src/nuvio/cinecat.cjs');

let pass = 0, fail = 0;
const ok = (c, name) => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name}`); } };

// 1. health
const h = await fetch(`${BASE}/health`).then((r) => r.json()).catch(() => null);
ok(h && h.version === '1.9.108', `health version 1.9.108 (got ${h && h.version})`);

// 5. guard unit (before any network)
const media = { title: { english: 'My Star', romaji: 'Oshi no Ko', userPreferred: 'Oshi no Ko' } };
ok(cinecat._internals.mintTitleMatches('My Star: Season 2 — Episode 1', 'Oshi no Ko', media) === true, 'guard accepts entry-titled mint');
ok(cinecat._internals.mintTitleMatches('Totally Different Show — Episode 1', 'Oshi no Ko', media) === false, 'guard rejects remap mint');
ok(cinecat._internals.mintTitleMatches('Frieren: Beyond Journey\u2019s End — Episode 1', 'Frieren: Beyond Journey\'s End', null) === true, 'guard accepts name-token mint');

// 2-4. leg-level mints (title-correct, payload class)
const log = () => {};
const fr = await cinecat._internals.legTokyoKyoto('Frieren: Beyond Journey\'s End', 'tv', 1, 1, log);
ok(fr.length === 2, `frieren leg returns 2 cards (got ${fr.length})`);
ok(fr.some((c) => c.server === 'Tokyo Kyoto SUB') && fr.some((c) => c.server === 'Tokyo Kyoto DUB'), 'frieren SUB+DUB servers');
ok(fr.every((c) => /^https:\/\/totallyacdn\.org\/\?payload=/.test(c.url)), 'frieren cards are raw payload class (device-resolves, nesterov doctrine)');
ok(fr.every((c) => !Object.keys(c.headers || {}).length), 'frieren cards carry no referer (direct-ship path, never /proxy)');
ok(fr.every((c) => (c.subtitles || []).length >= 1), 'frieren cards carry subs');

const onk = await cinecat._internals.legTokyoKyoto('Oshi no Ko', 'tv', 2, 1, log);
ok(onk.length === 2, `oshi no ko S2 leg returns 2 cards (got ${onk.length})`);

const yn = await cinecat._internals.legTokyoKyoto('Your Name', 'movie', null, null, log);
ok(yn.length >= 1, `your name movie leg returns cards (got ${yn.length})`);

const unk = await cinecat._internals.legTokyoKyoto('Zqxv Blorptastic Chronicles', 'tv', 1, 1, log);
ok(unk.length === 0, 'unmatchable anime honest-skip');

// 6. full path through the running server (tmdb id natively accepted) — the
//    tokyo cards must ship RAW (direct, un-proxied) payload URLs
const t0 = Date.now();
const s = await fetch(`${BASE}/stream/series/tmdb:209867:1:1.json`).then((r) => r.json()).catch(() => null);
const streamCards = (s && s.streams) || [];
// scope to CINECAT's own cards (the Atlantic source ships the same relay
// family /proxy-wrapped — that one is out of scope for this leg's contract)
const tk = streamCards.filter((c) => /totallyacdn\.org/i.test(String(c.url || '')) && /cinecat/i.test(String(c.name || '')));
ok(tk.length >= 1, `full /stream carries Tokyo Kyoto payload cards (got ${tk.length}, wall ${Date.now() - t0}ms)`);
ok(tk.every((c) => !/\/proxy\?|cdn-m3u8/i.test(String(c.url))), 'tokyo cards ship RAW direct (no /proxy wrap, no cdn-m3u8 rewrite)');
// informational (NOT a gate): DC-side fetch of the raw payload is the known
// decoy class — the /proxy placeholder guard + decoy filter own that verdict;
// device-class IPs resolve the real tree (the site's own users watch these).
try {
  const dr = await fetch(tk[0].url, { redirect: 'manual', signal: AbortSignal.timeout(12000) });
  console.log(`info: DC fetch of payload card → ${dr.status} (302-decoy/placeholder class expected from datacenter egress)`);
} catch { console.log('info: DC fetch threw (gate class)'); }

// 7. regression battery
const { execFileSync } = await import('child_process');
try {
  const out = execFileSync('node', ['scripts/task124_unit.cjs'], { encoding: 'utf8', timeout: 120000 });
  ok(/52 pass \/ 0 fail/.test(out), 'task124_unit 52/0');
} catch (e) {
  ok(false, `task124_unit threw: ${String(e?.message || e).slice(0, 80)}`);
}

console.log(`\ntask312_tokyo_verify: ${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
