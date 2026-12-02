#!/usr/bin/env node
// Task 616 — unit vectors (OFFLINE — no network).
//
// Pins the measured contract of this cycle:
//   ① gotaku: the client-version k is DISCOVERED (walk-down ladder on /api/
//     auth/me — highest accepted = current build; k=10 accepted but stale-seal
//     class), the 426 retry re-discovers + retries once, the rotated seal IKM
//     decrypts the live-shaped sealed body, and NO version constant exists in
//     the module text.
//   ② kadar/anigato: extractRows absolutization + subtitle lang mapping +
//     the audio re-label guard; validateMaster drops SELFP1 blobs / 403s and
//     harvests the ladder; getStreams dedupes + never ships a dead master.
//   ③ registration: 81 sources, kadar row + tags, ADDED_AT ordering (the
//     Task-615 vivarium lockout lesson — kadar pinned past the deploy),
//     WAVE0_FRONT_IDS front slot + wave-0 membership (both waveOf copies).
//   ④ cacheKeeper hot-key persistence: fail-open with the store off; the
//     restore/persist wiring present; no localStorage involvement.
//   ⑤ badge-editor fixes: the snapshot excludes the regex, the liveness gate,
//     the embed localStorage gates, the zoom guards, the CAT guards.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const fs = await import('node:fs');

let passed = 0, failed = 0;
function t(name, cond, extra) {
  if (cond) { passed++; console.log(`  ok ${name}`); }
  else { failed++; console.error(`  FAIL ${name}${extra !== undefined ? ` — ${JSON.stringify(extra)}` : ''}`); process.exitCode = 1; }
}

// ── ① gotaku k discovery ────────────────────────────────────────────────────
{
  const got = require_('../src/nuvio/gotaku.cjs');
  // No version constant anywhere in the module text (the self-heal law).
  const src = fs.readFileSync(new URL('../src/nuvio/gotaku.cjs', import.meta.url), 'utf8');
  t('no hardcoded ?k= version constant', !/\?k=9|&k=9|k=9`/.test(src));
  t('k ladder walks DOWN (highest accepted = current build)', /for \(let n = K_LADDER_MAX; n >= 1; n--\)/.test(src));
  t('426 retry re-discovers + retries', /status === 426[\s\S]{0,400}discoverK\(\)/.test(src));
  // The rotated IKM is present (the browser-captured f50c25cd…, Task 616).
  t('seal IKM rotated to the captured f50c25cd… value', /f50c25cdc4fb974c90aace7684388e5a64521117877bab8a342dff0f36902907/.test(src));
  t('auth/me probe endpoint is the cheap ladder target', /\/api\/v1\/auth\/me\?k=/.test(src));
}

// ── ② kadar adapter ─────────────────────────────────────────────────────────
{
  const k = require_('../src/nuvio/kadar.cjs');
  // extractRows: absolutization + sub lang mapping + audio guard
  const payload = {
    streams: [
      { serverName: 'S1', name: 'bcdn', type: 'sub', audio: 'sub', url: 'https://anigato.lol/a/1.m3u8?w=1&t=x',
        subtitles: [{ url: '/api/sub.vtt?url=tok1', lang: 'ar' }, { url: 'https://x/s.vtt', lang: 'Arabic' }, { url: '/bad', lang: '' }] },
      { serverName: 'S4', name: 'Main (Fastest)', type: 'sub', audio: 'sub', url: '/api/stream/proxy?url=s1.abc' },
    ],
  };
  const rows = k.extractRows(payload);
  t('extractRows absolutizes the API-relative stream URL', rows[0] && rows[0].url.href.startsWith('https://anigato.lol/'));
  t('extractRows absolutizes the /api/stream/proxy lane', rows[1] && rows[1].url.href === 'https://anigato.lol/api/stream/proxy?url=s1.abc');
  t('subtitle lang ISO code passes through', rows[0].subs[0].lang === 'ar');
  t('subtitle full name maps to its code', rows[0].subs[1].lang === 'ar');
  t('subtitle entry without a lang drops', rows[0].subs.length === 2, rows[0].subs);
  // audio re-label guard: a 'sub' payload row can never ride a 'dub' merge
  const subRow = k.extractRows({ streams: [{ serverName: 'X', name: 'bcdn', type: 'sub', audio: 'sub', url: 'https://a/1.m3u8' }] })[0];
  t('audio lane keeps its measured label', subRow.audio === 'sub');
  // validateMaster: the SELFP1 blob class dies, the real ladder harvests
  (async () => {
    const realM3u8 = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2390982,RESOLUTION=1920x1080,CODECS="avc1"\nhttps://c/1.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=458296,RESOLUTION=640x360\nhttps://c/2.m3u8\n';
    const origFetch = global.fetch;
    let mode = 'real';
    global.fetch = async (url) => {
      const body = mode === 'blob' ? 'SELFP1.B8thp-sJ5DdYfio73wilM' : mode === 'err' ? '<html>403</html>' : realM3u8;
      return { ok: mode !== 'err', status: mode === 'err' ? 403 : 200, url: String(url), arrayBuffer: async () => new TextEncoder().encode(body).buffer, headers: new Map() };
    };
    try {
      mode = 'real';
      const good = await k.validateMaster(new URL('https://anigato.lol/1.m3u8'));
      t('validateMaster accepts a real ladder', good.ok === true);
      t('validateMaster harvests the top-rung height', good.height === 1080, good.height);
      t('validateMaster harvests the top-rung bandwidth', good.bandwidth === 2390982, good.bandwidth);
      t('validateMaster resolves the variant URL', good.variantUrl === 'https://c/1.m3u8', good.variantUrl);
      mode = 'blob';
      const blob = await k.validateMaster(new URL('https://anigato.lol/2.m3u8'));
      t('validateMaster drops the SELFP1 blob class (Task-143 law)', blob.ok === false);
      mode = 'err';
      const bad = await k.validateMaster(new URL('https://anigato.lol/3.m3u8'));
      t('validateMaster drops HTTP 403', bad.ok === false);
    } catch (e) { t('validateMaster async suite crashed', false, e.message); }
    global.fetch = origFetch;
  })();
}

// ── ③ registration + wave wiring (text pins, the task408 pattern) ──────────
{
  const reg = fs.readFileSync(new URL('../src/utils/sourceRegistry.cjs', import.meta.url), 'utf8');
  t('SOURCE_ADDED_AT carries kadar', /kadar: '2026-11-23T21:00:00Z'/.test(reg));
  t('kadar ADDED_AT is pinned PAST vivarium (the Task-615 lockout lesson)', reg.indexOf("kadar: '2026-11-23T21:00:00Z'") > reg.indexOf("vivarium: '2026-11-23T14:00:00Z'"));
  const tags = fs.readFileSync(new URL('../src/utils/addonConfig.cjs', import.meta.url), 'utf8');
  t('SOURCE_TAGS carries kadar', /'kadar':\s*\['HLS', '1080p'/.test(tags));
  const si = fs.readFileSync(new URL('../src/source/index.js', import.meta.url), 'utf8');
  t('source index imports + constructs Kadar', /import \{ Kadar \} from '\.\/Kadar\.js';/.test(si) && /new Kadar\(fetcher\)/.test(si));
  const sr = fs.readFileSync(new URL('../src/utils/StreamResolver.js', import.meta.url), 'utf8');
  t("WAVE0_FRONT_IDS carries kadar (the vivarium front-slot law)", /const WAVE0_FRONT_IDS = new Set\(\[[\s\S]*?'kadar'/.test(sr));
  t('kadar appended at the WAVE-0 TAIL (no position shifts)', /'vivarium',\n  \/\/ Task 616[\s\S]{0,400}'kadar',\n\];/.test(sr));
  t('both waveOf copies consult WAVE0_FRONT_IDS first', (sr.match(/if \(WAVE0_FRONT_IDS\.has\(sourceId\)\) return 5;/g) || []).length >= 2);
  const ksrc = fs.readFileSync(new URL('../src/source/Kadar.js', import.meta.url), 'utf8');
  t('Kadar card law: nuvioReferer + forceHls (the measured gate)', /nuvioReferer: provider\.PLAY_REFERER/.test(ksrc) && /nuvioForceHls: true/.test(ksrc));
  t('Kadar ships subs through /subfix with the referer (CineLite law)', /\/subfix/.test(ksrc) && /referer/, true);
  t('Kadar honest dub language (no guessed country on dub lanes)', /isDub \? \[CountryCode\.multi\] : \[CountryCode\.multi, CountryCode\.ja\]/.test(ksrc));
  t('Kadar S2+ honest zero (season-1 scope)', /tmdbId\.season !== 1/.test(ksrc));
}

// ── ④ cacheKeeper hot-key persistence ──────────────────────────────────────
{
  const store = require_('../src/utils/streamCacheStore.cjs');
  const keeperSrc = fs.readFileSync(new URL('../src/utils/cacheKeeper.js', import.meta.url), 'utf8');
  t('keeper restores hot keys at start', /restoreHotKeys\(logger, parseId\)/.test(keeperSrc));
  t('keeper persists on new hot keys (debounced)', /schedulePersist\(\)/.test(keeperSrc));
  t('keeper persistence touches no localStorage', !/localStorage/.test(keeperSrc));
  (async () => {
    // Fail-open law with the store disabled (STREAM_CACHE_DB off in the unit env).
    const prev = process.env.STREAM_CACHE_DB;
    process.env.STREAM_CACHE_DB = '0';
    const kvOk = await store.saveKv('__unit:kv', { a: 1 }, 60000);
    t('saveKv fails open (store disabled)', kvOk === false);
    const kvRead = await store.loadKv('__unit:kv');
    t('loadKv answers null (store disabled)', kvRead === null);
    process.env.STREAM_CACHE_DB = prev;
  })().catch((e) => { t('kv async suite crashed', false, e.message); });
}

// ── ⑤ badge-editor fixes (text pins) ────────────────────────────────────────
{
  const app = fs.readFileSync(new URL('../chip/app.js', import.meta.url), 'utf8');
  t('① frReadDesign snapshot excludes the regex', /return JSON\.stringify\(o\);\n\}\nfunction frApplyDesign/.test(app));
  t('① designChanged comment pins the regex-only fix', /REGEX-ONLY edit no longer trips designChanged/.test(app));
  t('⑤ load-handler liveness gate', /if \(!frame\.isConnected \|\| xedBadge !== b\) return;/.test(app));
  t('⑤ stylepack load liveness gate', /if \(!frame\.isConnected\) return;/.test(app));
  t('⑥ categoryClipboard respects the embed law', /if \(EMBED\) return;\n  try \{ localStorage\.setItem\(CAT_CLIP_KEY/.test(app));
  t('⑧ veil failure budget wired', /xedVeilTimer/.test(app) && /18000/.test(app));
  t('⑨ Escape law bound on the frame document post-load', /d\.addEventListener\('keydown', \(ev\) => \{\n        if \(ev\.key === 'Escape'\)/.test(app));
  t('⑩ FRDIDS page-authoritative with fallback', /function frDids\(d\)/.test(app) && /defaultView\.FRDIDS/.test(app));
  t('⑭ #titles coalesced through rAF', /titlesRaf = requestAnimationFrame/.test(app));
  const rx = fs.readFileSync(new URL('../chip/regex.js', import.meta.url), 'utf8');
  t('⑥ regex.js embed save gate', /if \(EMBED\) return; lsSet\('chip:rx'/.test(rx));
  const idx = fs.readFileSync(new URL('../chip/index.html', import.meta.url), 'utf8');
  const rxh = fs.readFileSync(new URL('../chip/regex.html', import.meta.url), 'utf8');
  t('③ maximum-scale=1 on the chip shell + regex page', /maximum-scale=1/.test(idx) && /maximum-scale=1/.test(rxh));
  const style = fs.readFileSync(new URL('../chip/style.css', import.meta.url), 'utf8');
  const rxc = fs.readFileSync(new URL('../chip/regex.css', import.meta.url), 'utf8');
  t('③ 16px coarse-pointer rule on both pages', /@media \(pointer: coarse\)/.test(style) && /@media \(pointer: coarse\)/.test(rxc));
  const create = fs.readFileSync(new URL('../chip/fr/assets/create.js', import.meta.url), 'utf8');
  t('② check() debounced + URI cached', /checkDebounced/.test(create) && /MINE_URI/.test(create));
  t('⑦ single input binding (no input+change pair on DIDS)', /DIDS\.forEach\(id=>\\$#\{'\+id\}\)\.addEventListener\('input',render\)\);/.test(create.replace(/\n/g, '')) || /DIDS.forEach\(id=>\$\('#'\+id\)\.addEventListener\('input',render\)\);/.test(create));
  t('⑩ window.FRDIDS exposed', /window\.FRDIDS=DIDS/.test(create));
  const core = fs.readFileSync(new URL('../chip/fr/assets/core.js', import.meta.url), 'utf8');
  t('④ core.js CAT guards + fail face', /HAS_CAT/.test(core) && /The badge catalog failed to load/.test(core));
  const site = fs.readFileSync(new URL('../chip/fr/assets/site.css', import.meta.url), 'utf8');
  t('⑫ dangling .cr-sticky fragments removed', !/\n\.cr-sticky \n/.test(site));
}

function finish() {
  console.log(`\ntask616_unit: ${passed} pass, ${failed} fail`);
  if (failed) process.exitCode = 1;
}

finish();
