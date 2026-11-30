#!/usr/bin/env node
// Task 408 — 4K sources + config-UI polish unit suite.
// Pins the verify-first 4K fixes (measured wave reorder, movieshuntv2 removal)
// and the Sources-grid / Formatter-tab polish (4K chip, 4K meta, de-NxSHA'd
// preview copy). Static pins + real-server E2E (boot → /sources.json →
// manifest → /configure → /stream contract smoke).
import fs from 'node:fs';
import { spawn } from 'child_process';

const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = 7158;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) pass += 1;
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); }
}

// ── Part A: WAVE1_SOURCE_ORDER measured reorder ─────────────────────────────
{
  const src = fs.readFileSync(`${ROOT}/src/utils/StreamResolver.js`, 'utf8');
  const start = src.indexOf('const WAVE1_SOURCE_ORDER = [');
  const end = src.indexOf('];', start);
  const body = src.slice(start, end).split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
  const ids = [...body.matchAll(/'([a-z0-9]+)'/g)].map(m => m[1]);
  const idx = (id) => ids.indexOf(id);

  // Task 465 re-pin 31→30: vegamovies removed (Task 462, owner-authorized) —
  // the wave repacked to 30 (measured that session).
  // Task 486 re-pin 30→31: nexa joined the light batch (Task 485 r2, owner
  // order "add this new source"; light WASM plan + parallel POSTs, measured
  // 3-14s productive starter) — A/B-proven pre-existing on 1.9.280: these
  // pins failed IDENTICALLY on pristine 1.9.280 before this re-aim.
  // Task 487 re-pin 31→32: onetouchtv joined the light batch (pmor-repo
  // integration; light AES API chain measured 4-7s productive).
  // Task 489 re-pin 32→33: antarctica joined the light batch (pixeldrain
  // direct-file lanes — one index read + ≤2 list calls, the lightest source
  // in the registry; zero merged-round deliveries measured before promotion).
  // Task 570 re-pin 33→32: 'cineby' REMOVED from the wave list with the
  // source (owner order, verified dead — filmu API 301s to vidly.pro).
  // Task 598 re-pin 32→31: 'nexa' REMOVED from the wave list with the source
  // (owner order; the sealed plane + vendored runtime deleted).
  t('wave-0 roster: 33 members (Task 616 kadar tail append after the Task-614 vivarium one — registry-last starvation class, front-slotted WAVE0_FRONT_IDS + wave-0 membership; no existing position shifts)', ids.length === 33, ids.length);
  // Task 410: movieshuntv2 REVIVED into the measured 4K group (position 16).
  t('wave-0: movieshuntv2 revived', ids.includes('movieshuntv2'), ids.join(','));
  // Task 497 re-pin: atlantic PROMOTED to the first-6 start batch (queueMs
  // 13.3s measured at position 15; the Task-495 dash bridge must land
  // in-round) — movieshuntv2 now rides the 4K group after cinejoyaio.
  t('wave-0: atlantic rides the first-6 start batch (Task 497)', idx('atlantic') === 4, idx('atlantic'));
  t('wave-0: movieshuntv2 rides the 4K group (after cinejoyaio, before cinewave)', idx('movieshuntv2') > idx('cinejoyaio') && idx('movieshuntv2') < idx('cinewave'), idx('movieshuntv2'));
  const light = ids.slice(0, 12);
  // Task 465 re-pin (A/B-proven pre-existing drift): Task 462 removed
  // 'vegamovies' (owner-authorized verify-then-delete; family-covered by
  // vegamovies2) and the wave repacked MEASURED: uhdmovies promoted into the
  // freed light-tail slot, cinecat stays at position 9.
  // Task 487 re-pin: onetouchtv rides the light batch at position 9 (pmor
  // integration — light AES chain, starvation signature measured then
  // promoted), pushing animecube/cinecat/uhdmovies down one more.
  // Task 489 re-pin: antarctica rides the light batch right after onetouchtv
  // (pixeldrain direct-file lanes; the same starvation signature measured —
  // zero merged-round deliveries before promotion).
  // Task 497 re-pin: atlantic joins the light batch at position 5 (the
  // first-6 start batch; 12 members now), pushing anisnatch→animecube down
  // one; cinecat follows at 13 and the 4K group at 14-18.
  t('wave-0: light batch (positions 1-12, atlantic promoted Task 497)',
    JSON.stringify(light) === JSON.stringify(['moviebox', 'vidlink2', 'vidfast', 'vidsrcsbs', 'atlantic', 'anisnatch', 'devideosrc', 'dexter', 'onetouchtv', 'antarctica', 'animecube', 'cinecat']),
    light.join(','));
  // Task 465 re-pin: uhdmovies rides the light tail now; movieshuntv2 (Task 410
  // revival) rides the measured 4K group (after atlantic, before cinewave).
  // Task 497 re-pin: atlantic left the group (first-6 promotion) — the group
  // is uhdmovies/fourkhdhubone/hdhub4uv2/cinejoyaio/movieshuntv2.
  const fourKGroup = ['uhdmovies', 'fourkhdhubone', 'hdhub4uv2', 'cinejoyaio', 'movieshuntv2'];
  t('wave-0: 4K group all present', fourKGroup.every((g) => ids.includes(g)), fourKGroup.join(','));
  t('wave-0: 4K group placed AFTER cinecat (light batch first)', fourKGroup.every((g) => idx(g) > idx('cinecat')), fourKGroup.map((g) => idx(g)).join(','));
  t('wave-0: 4K group placed BEFORE cinewave (before the heavy medium group)', fourKGroup.every((g) => idx(g) < idx('cinewave')), fourKGroup.map((g) => idx(g)).join(','));
  // Task 487 re-pin: the 4K group still sits as one block right after the
  // light batch (uhdmovies idx 11, group at idx 12-16 0-based — nexa's and
  // onetouchtv's insertions shifted everything +1 each).
  // Task 489 re-pin: antarctica's insertion shifts the group one more
  // (0-based 13-17 → 14-18; 1-based 15-19).
  // Task 598 re-pin: nexa's removal shifts the group back one (0-based 12-16;
  // 1-based 13-17).
  t('wave-0: 4K group occupies positions 13-17 (shifted back by the Task-598 nexa removal)', fourKGroup.every((g) => idx(g) >= 12 && idx(g) <= 16), fourKGroup.map((g) => idx(g)).join(','));
  t('wave-0: bollyflix at the TAIL (after hindmoviez)', idx('bollyflix') > idx('hindmoviez'), `${idx('bollyflix')} vs ${idx('hindmoviez')}`);
  t('wave-0: bollyflix still wave-0 (in-request)', idx('bollyflix') !== -1, idx('bollyflix'));
  t('wave-0: no duplicate entries', ids.length === new Set(ids).size, 'dups');
  // Task 615: WAVE0_FRONT_IDS front-slot mechanism — vivarium's Task-614b
  // tail append (index 32) measured NEVER-STARTING on prod (6-slot semaphore
  // drains wave-0 by array position; index-15 cinejoyaio queued 23.0s in the
  // 36.2s /debug/stream sweep while solo vivarium delivered 13 cards @~4s).
  // The front-slot tier (6 = first-reserve, after anisnatch) starts it on the
  // first freed slot WITHOUT touching this array — every idx() pin above and
  // below stays byte-identical, and the wave-0 ship gate keeps counting it
  // (gate membership is WAVE1_SOURCE_ORDER-based, not tier-based).
  t('Task 615: WAVE0_FRONT_IDS front-slots vivarium (never-starting tail measured)', /WAVE0_FRONT_IDS = new Set\(\[\s*'vivarium'/.test(src), 'set member');
  t('Task 615: front-slot guard present in BOTH waveOf copies (mirror law)', (src.match(/if \(WAVE0_FRONT_IDS\.has\(sourceId\)\) return 5;/g) || []).length === 2, (src.match(/if \(WAVE0_FRONT_IDS\.has\(sourceId\)\) return 5;/g) || []).length);
  t('Task 615: live waveOf guard runs BEFORE the indexOf tier (front-slot wins)', (() => { const fnStart = src.indexOf('export function orderSourcesForRequest'); const guard = src.indexOf("if (WAVE0_FRONT_IDS.has(sourceId)) return 5;", fnStart); const w1 = src.indexOf('WAVE1_SOURCE_ORDER.indexOf(sourceId)', fnStart); return guard !== -1 && w1 !== -1 && guard < w1; })(), 'guard-before-index');
  // Task 497-r2: BOOSTED-FRONT CAP — the Task-225 learned tier (-1) must not
  // starve the static wave-0 backbone (measured: vidfast q=26.0s at static
  // position 3 with ~20 productive sources learned; atlantic q=14.6s from
  // its first-6 slot). Only the first STREAM_BOOSTED_FRONT_CAP (default 4)
  // boosted sources keep tier -1.
  t('ranker: boosted-front cap present (default 4)', /STREAM_BOOSTED_FRONT_CAP, 10\) \|\| 4\)/.test(src), 'cap literal');
  t('ranker: boosted set precomputed once (boostedFront)', src.includes('let boostedFront = null;') && src.includes('boostedFront.size >= BOOSTED_FRONT_CAP'), 'precompute');

  // WAVE2 untouched set sanity
  const w2start = src.indexOf('const WAVE2_SOURCE_IDS = new Set([');
  const w2end = src.indexOf(']);', w2start);
  const w2 = [...src.slice(w2start, w2end).matchAll(/'([a-z0-9]+)'/g)].map(m => m[1]);
  t('wave-2: no movieshuntv2 drift', !w2.includes('movieshuntv2'), w2.join(','));
}

// ── Part B: source/registration revival (movieshuntv2, Task 410) ────────────
{
  const sidx = fs.readFileSync(`${ROOT}/src/source/index.js`, 'utf8');
  t('source/index.js: MoviesHuntV2 import present', /import \{ MoviesHuntV2 \}/.test(sidx), 'import line');
  t('source/index.js: new MoviesHuntV2 instance present', /new MoviesHuntV2\(/.test(sidx), 'instance line');
  const reg = fs.readFileSync(`${ROOT}/src/utils/sourceRegistry.cjs`, 'utf8');
  t('sourceRegistry: movieshuntv2 routed', reg.includes("'movieshuntv2'"), 'routing row');
  const cfg = fs.readFileSync(`${ROOT}/src/utils/addonConfig.cjs`, 'utf8');
  t('addonConfig: movieshuntv2 static tags row present (4K)', /'movieshuntv2':\s*\['4K'/.test(cfg), 'tags row');
  t('MoviesHuntV2.js present', fs.existsSync(`${ROOT}/src/source/MoviesHuntV2.js`), 'file');
  t('movieshunt_v2.cjs present', fs.existsSync(`${ROOT}/src/nuvio/movieshunt_v2.cjs`), 'file');
  const cjs = fs.readFileSync(`${ROOT}/src/nuvio/movieshunt_v2.cjs`, 'utf8');
  t('scraper: new4 origin', cjs.includes('https://new4.movieshunt.website'), 'ORIGIN');
  t('scraper: R2 Range-verify rung present', cjs.includes('r2RangeOk'), 'Task-410 R2 rung');
  const vIdx = fs.readFileSync(`${ROOT}/src/index.js`, 'utf8');
  t('VERSION is a 1.9.x literal (shape pin, memory s66 — stops the per-task drift)', /const VERSION = '1\.9\.\d+';/.test(vIdx), 'version const');
}

// ── Part C: config-UI polish (Sources grid + Formatter tab) ─────────────────
{
  const ui = fs.readFileSync(`${ROOT}/public/configure.js`, 'utf8');
  t('UI: 4K lead rides .provider-tag-best', ui.includes('provider-tag-lead${lead === "4K" ? " provider-tag-best" : ""}'), 'conditional class');
  t('UI: Providers header reports 4K-capable count', ui.includes('can deliver 4K'), 'section-meta');
  t('UI: no FUNCTIONAL NxSHA left in configure.js (comments may document the removal)', !ui.includes('sourceLabel: "NxSHA"'), (ui.match(/sourceLabel: "NxSHA"/g) || []).length);
  t('UI: series scenario uses live HDHub4u', ui.includes('sourceLabel: "HDHub4u"'), 'series scenario');
  t('UI: season-pack scenario uses live UHDMovies', ui.includes('sourceLabel: "UHDMovies"'), 'season-pack scenario');
  t('UI: series scenario filename preserved', ui.includes('Series.Title.S02E05.The.Episode.Name.1080p.WEB-DL.DDP5.1.H.264-GROUP.mkv'), 'filename line');
  t('UI: season-pack filename preserved', ui.includes('Series.Title.S02.COMPLETE.2160p.WEB-DL.DV.HDR10.DDP5.1.H.265-GROUP'), 'filename line');
  const html = fs.readFileSync(`${ROOT}/public/configure.html`, 'utf8');
  // Task 523 re-aim: forward-only — the needles ride the CURRENT tags (js v=284,
  // css v=269); the intent (html pins the fresh tags so caches bust) is unchanged.
  t('buster: configure.html pins js v=303 (Task 543 forward-only chain; Task 604 bump)', html.includes('/public/configure.js?v=303'), 'v pin');
  t('buster: css pin v=271 (Task 537, forward-only)', html.includes('/public/configure.css?v=271'), 'v pin');
}

// ── Part D: real-server E2E ──────────────────────────────────────────────────
const server = spawn('node', ['src/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), SOURCE_MONITOR_ENABLED: '0', EGRESS_WATCH_ENABLED: '0', SELF_PING_ENABLED: '0', CACHE_KEEPER_ENABLED: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLogs = '';
server.stdout.on('data', (d) => { serverLogs += d; });
server.stderr.on('data', (d) => { serverLogs += d; });

async function waitForHealth(timeoutMs = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return true;
    } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

try {
  const up = await waitForHealth();
  t('server boots', up, serverLogs.slice(-500));

  if (up) {
    const health = await (await fetch(`${BASE}/health`)).json();
    t('health: version is a current 1.9.x (shape pin)', /^1\.9\.\d+$/.test(health.version || ''), health.version);
    // Task 420 re-pin 75→76: Task 419 added 'tenies' as the 76th registered source
    // (task408 was not in the 419 battery, so the pin aged silently; the identical
    // 2-fail set reproduces on pristine origin/main — pre-existing, test-only change).
    // Task 446 re-pin 76→77: 'animesalt' (animesalt.cx, ravok multi-audio HLS).
    // Task 448 re-pin 77→78: 'gotaku' (gotaku.to, addon-served signed /gotaku HLS).
    // Task 452 re-pin 78→79: 'vidly' (vidly.pro sealed multi-server aggregator).
    // Task 456 re-pin 80→79: Task 455 'nekowatch' removed — its signed relay
    // binds the resolver's egress IP (Render egress is per-connection), /proxy
    // replay 403s upstream 100% reproducibly; removed per the owner's own
    // 'Only add if it works' gate (worklog Task 455 records + Task 456).
    // Task 459 re-pin 79→80: 'nekowatch' RESTORED per the owner's direct order
    // ('Make it work and make sure to add if it works') — the egress-IP binding
    // is now defeated at the transport layer (connection-pinned dispatcher:
    // mint+replay share one TCP flow ⇒ one egress IP) + a bounded 403 self-heal
    // (fresh resolve + rung re-location); the owner's production gate
    // (task455_prod_proxy_check, re-aimed) is the final only-add-if-it-works
    // verdict on live Render.
    // Task 465 re-pin 80→79 (A/B-proven pre-existing): Task 462 removed
    // 'vegamovies' per the owner's own verify-then-delete order (the
    // placeholder measured dead; family-covered by vegamovies2) — the roster
    // is 79 since that session; this suite's Task-459-era 80-pin was never
    // re-aimed (dropped silently from the floor listings) and failed
    // IDENTICALLY on pristine HEAD before this re-pin.
    // Task 570 re-pin 83→79: 'vidly' + 'vidy' + 'cineby' + 'hdfilme' REMOVED
    // per the owner's explicit order after production verification (all four
    // measured dead — Task-569/570 evidence trails). No source added.
    // Task 571 re-pin 79→80: 'kdramain' ADDED (k-drama.in — KatDrama's own
    // TMDB-keyed drama/anime/movie site; VidSync shards + FrameX API).
    // Task 595 re-pin 80→81: 'movies4u' ADDED (movies4u.gp — WordPress
    // dual-audio download site, prints up to 2160p; fastdl direct rows +
    // hubcloud play-time hub rows via HubExtractor).
    // Task 596 re-pin 81→82: 'vidbolt' ADDED (vidbolt.xyz — multi-server HLS:
    // orion direct + callisto multi-language DASH-bridge + quantum; real
    // bytes verified per lane before the code landed).
    // Task 598 re-pin 82→78: animelover/kinoger/nexa/persianstremio REMOVED
    // (owner order; measured-dead lanes documented in the worklog).
    // Task 605/606 re-pin 78→79: 'vidora' ADDED (vidora.ac — TMDB/MAL embed
    // API, the same hls.lol backend family as atlantic: Dizipal + the anime
    // trio + the shared 4K lanes surfaced under the Vidora name via the
    // atlantic shared-resolution memo).
    // Task 619 re-pin 81→82: 'cinesrc' ADDED (cinesrc.st seal-port — the
    // site's own challenge chain replayed server-side, owner-ordered).
    t('health: 83 sources (Task 646 mkvdrama addition after katdrama)', (health.sources || []).length === 83, (health.sources || []).length);
    t('health: cinesrc in boot roster (Task 619)', (health.sources || []).includes('cinesrc'), 'roster');
    t('health: vidora in boot roster (Task 605)', (health.sources || []).includes('vidora'), 'roster');
    t('health: vidbolt in boot roster (Task 596)', (health.sources || []).includes('vidbolt'), 'roster');
    t('health: movies4u in boot roster (Task 595)', (health.sources || []).includes('movies4u'), 'roster');
    t('health: movieshuntv2 back in boot roster', (health.sources || []).includes('movieshuntv2'), 'roster');
    t('health: animesalt in boot roster (Task 446)', (health.sources || []).includes('animesalt'), 'roster');
    t('health: gotaku in boot roster (Task 448)', (health.sources || []).includes('gotaku'), 'roster');
    t('health: removed sources absent (Task 570)', ['vidly', 'vidy', 'cineby', 'hdfilme'].every((id) => !(health.sources || []).includes(id)), 'roster');
    t('health: anivibe in boot roster (Task 565)', (health.sources || []).includes('anivibe'), 'roster');
    t('health: nekowatch in boot roster (Task 459 restore)', (health.sources || []).includes('nekowatch'), 'roster');

    const sj = await (await fetch(`${BASE}/sources.json`)).json();
    const rows = sj.sources || sj;
    const arr = Array.isArray(rows) ? rows : Object.values(rows);
    // Task 595 re-pin 80→81: 'movies4u' ADDED (movies4u.gp dual-audio download site).
    // Task 596 re-pin 81→82: 'vidbolt' ADDED (vidbolt.xyz multi-server HLS).
    // Task 605/606 re-pin 78→79: 'vidora' ADDED (vidora.ac).
    // Task 619 re-pin 81→82: 'cinesrc' ADDED (cinesrc.st seal-port).
    t('/sources.json: 83 rows (Task 646 mkvdrama addition after katdrama)', arr.length === 83, arr.length);
    const crow = arr.find((s) => s.id === 'cinesrc');
    t('/sources.json: cinesrc row present (Task 619)', !!crow, 'row');
    t('/sources.json: cinesrc carries the HLS tag (Task 619)', crow && (crow.tags || []).includes('HLS'), JSON.stringify(crow?.tags));
    t('/sources.json: cinesrc label is domain-free (Task 575 law)', crow && crow.label === 'CineSrc', JSON.stringify(crow?.label));
    const vrow = arr.find((s) => s.id === 'vidora');
    t('/sources.json: vidora row present (Task 605)', !!vrow, 'row');
    t('/sources.json: vidora carries the Anime tag (Task 605)', vrow && (vrow.tags || []).includes('Anime'), JSON.stringify(vrow?.tags));
    t('/sources.json: vidora label is domain-free (Task 575 law)', vrow && vrow.label === 'Vidora', JSON.stringify(vrow?.label));
    const vb = arr.find((s) => s.id === 'vidbolt');
    t('/sources.json: vidbolt row present (Task 596)', !!vb, 'row');
    t('/sources.json: vidbolt carries the Multi-Audio tag', vb && (vb.tags || []).includes('Multi-Audio'), JSON.stringify(vb?.tags));
    t('/sources.json: vidbolt label is domain-free (Task 575 law)', vb && vb.label === 'VidBolt', JSON.stringify(vb?.label));
    const kdi = arr.find((s) => s.id === 'kdramain');
    t('/sources.json: kdramain row present (Task 571)', !!kdi, 'row');
    t('/sources.json: kdramain carries the Anime tag', kdi && (kdi.tags || []).includes('Anime'), JSON.stringify(kdi?.tags));
    const m4u = arr.find((s) => s.id === 'movies4u');
    t('/sources.json: movies4u row present (Task 595)', !!m4u, 'row');
    t('/sources.json: movies4u carries the Dual Audio tag', m4u && (m4u.tags || []).includes('Dual Audio'), JSON.stringify(m4u?.tags));
    t('/sources.json: movies4u label is domain-free (Task 575 law)', m4u && m4u.label === 'Movies4u', JSON.stringify(m4u?.label));
    t('/sources.json: kdramain carries the Drama tag', kdi && (kdi.tags || []).includes('Drama'), JSON.stringify(kdi?.tags));
    const anv = arr.find((s) => s.id === 'anivibe');
    t('/sources.json: anivibe row present (Task 565)', !!anv, 'row');
    const antx = arr.find((s) => s.id === 'antarctica');
    t('/sources.json: antarctica row present (Task 489)', !!antx, 'row');
    t('/sources.json: movieshuntv2 row present', arr.some((s) => s.id === 'movieshuntv2'), 'row');
    const asx = arr.find((s) => s.id === 'animesalt');
    t('/sources.json: animesalt row present (Task 446)', !!asx, 'row');
    t('/sources.json: animesalt carries the Anime tag', asx && (asx.tags || []).includes('Anime'), JSON.stringify(asx?.tags));
    const mhv2 = arr.find((s) => s.id === 'movieshuntv2');
    t('/sources.json: movieshuntv2 carries the 4K tag', mhv2 && (mhv2.tags || []).includes('4K'), JSON.stringify(mhv2?.tags));
    const uhd = arr.find((s) => s.id === 'uhdmovies');
    t('/sources.json: uhdmovies carries the 4K tag', uhd && (uhd.tags || []).includes('4K'), JSON.stringify(uhd?.tags));

    const man = await (await fetch(`${BASE}/manifest.json`)).json();
    t('/manifest.json: version is a current 1.9.x (shape pin)', /^1\.9\.\d+$/.test(man.version || ''), man.version);
    t('/manifest.json: stream resource intact', JSON.stringify(man.resources).includes('stream'), 'resources');

    const cfgPage = await (await fetch(`${BASE}/configure`)).text();
    // Task 407 content-derived busters: /configure rewrites the hand pin to a
    // 12-hex sha1 of the ASSET BYTES — assert the derived shape + the exact
    // hash of the current file (a stale served bundle would fail the equality).
    const { createHash } = await import('node:crypto');
    const wantJsV = createHash('sha1').update(fs.readFileSync(`${ROOT}/public/configure.js`)).digest('hex').slice(0, 12);
    t('/configure: serves content-derived js buster', /configure\.js\?v=[0-9a-f]{12}/.test(cfgPage), (cfgPage.match(/configure\.js\?v=[0-9a-f]+/) || [])[0]);
    t('/configure: served js buster == sha1(configure.js bytes)', cfgPage.includes(`configure.js?v=${wantJsV}`), `want ${wantJsV}`);
    const jsRes = await fetch(`${BASE}/public/configure.js?v=284`);
    t('/public/configure.js?v=284 → 200', jsRes.status === 200, jsRes.status);

    // /stream contract smoke (cold then warm — Task 56 partial-response class)
    const r1 = await (await fetch(`${BASE}/stream/movie/tt1375666.json`)).json();
    t('/stream: returns streams array', Array.isArray(r1.streams), (r1.streams || []).length);
    t('/stream: card shape has name', (r1.streams || []).every((s) => typeof s.name === 'string'), 'shape');
    const r2 = await (await fetch(`${BASE}/stream/movie/tt1375666.json`)).json();
    t('/stream warm: contract holds', Array.isArray(r2.streams) && r2.streams.length >= (r1.streams || []).length, `${(r2.streams || []).length} vs ${(r1.streams || []).length}`);
  }
} catch (e) {
  t('E2E harness', false, e?.message || e);
} finally {
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 400));
  try { server.kill('SIGKILL'); } catch { /* gone */ }
}

console.log(`\ntask408_4k_sources_unit: ${pass} pass, ${fail} fail`);
for (const f of failures) console.log(`  ✗ ${f.name} — got: ${f.got}`);
process.exit(fail === 0 ? 0 : 1);
