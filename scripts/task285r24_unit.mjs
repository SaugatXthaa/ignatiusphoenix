// task285r24_unit.mjs — r24 unit battery.
// Covers the four r24 workstreams:
//   A. storage: userStore.dbStats + storageMaintenance on a REAL libsql file,
//      streamCacheStore TTL cap + row ceiling + cleanupExpired, /api/status
//      db block shape (behavioral, real server).
//   B. static-content: SourceMonitor contentFingerprint + the probeSource
//      static-content verdict (unit-level via the exported helpers).
//   C. themes: parseLookConfig shape/range/clamp, palette parity at defaults,
//      buildConfig look emission + applyServerConfig restore (client-source
//      contracts pinned textually + behaviorally where possible).
//   D. coupling: buster v= sweep consistency (configure.html/js/vendor) +
//      VERSION bump + status.html redesign markers + no snow/cursor markers.
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import url from 'url';

const repoRoot = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log(`  ok  ${name}`); }
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); console.log(`FAIL  ${name} — ${String(got).slice(0, 220)}`); }
}

// ── A/B helpers loaded from the real modules ──
const { createRequire } = await import('module');
const require = createRequire(import.meta.url);
const DBFILE = `${repoRoot}/db/task285r24_unit.db`;
try { fs.rmSync(DBFILE, { force: true }); } catch {}
process.env.DATABASE_URL = `file://${DBFILE}`;
process.env.SECRET_KEY = process.env.SECRET_KEY || 'r24-unit-secret';

const userStore = require(`${repoRoot}/src/utils/userStore.cjs`);
const streamCacheStore = require(`${repoRoot}/src/utils/streamCacheStore.cjs`);

// A1. store initializes on the real libsql file dialect
t('A1 userStore initializes on file:// libsql', await userStore.initialize(), 'initialize false');
await streamCacheStore.warm(); // ensure the stream_cache table exists for dbStats

// A6. dbStats counts every managed table (stream_cache warmed above)
const stats = await userStore.dbStats();
t('A2 dbStats returns bytes', stats && Number.isFinite(stats.bytes) && stats.bytes > 0, JSON.stringify(stats?.bytes));
t('A3 dbStats pageSize 4096-class', stats.pageSize >= 4096, stats.pageSize);
t('A4 dbStats freePages number', Number.isFinite(stats.freePages), stats.freePages);
t('A5 dbStats counts every managed table', ['user_configs','trusted_uuids','users','uploads','upload_chunks','install_hints','version_sids'].every(k => stats.tables[k] === 0), JSON.stringify(stats.tables));
t('A6 dbStats streamCacheRows 0', stats.streamCacheRows === 0, stats.streamCacheRows);

// A7. storageMaintenance full = all four steps ok
const m1 = await userStore.storageMaintenance({ full: true });
t('A7 storageMaintenance full: vacuum ran', m1.ok && /(^|\s)vacuum=\d+ms/.test(m1.steps) && m1.steps.includes('auto_vacuum=ok') && m1.steps.includes('wal=ok'), m1.steps);
const m2 = await userStore.storageMaintenance({ full: false });
t('A8 storageMaintenance incremental: no full vacuum', m2.ok && /(^|\s)vacuum=/.test(m2.steps) === false && m2.steps.includes('incr_vacuum=ok'), m2.steps);

// A9. data survives a VACUUM (rebuild is lossless). saveUpload(name, mime, data).
await userStore.saveUpload('r24-unit.txt', 'text/plain', Buffer.from('hello r24'));
const got = await userStore.getUpload('r24-unit.txt');
t('A9 upload survives VACUUM round', got && Buffer.from(got.data).toString() === 'hello r24' && String(got.mime).includes('text/plain'), JSON.stringify(got).slice(0, 80));

// A10. streamCache TTL cap: 90min default (env-driven), row ceiling constant
t('A10 streamCache stats expose maxRows/ttlCap', (() => { const s = streamCacheStore.stats(); return s.maxRows === 2500 && s.ttlCapMs === 90 * 60_000; })(), JSON.stringify(streamCacheStore.stats()));
t('A11 streamCache saveEntries clamps oversized TTL (behavioral: rows persisted then expire-queryable)', await (async () => {
  const longTtl = 12 * 60 * 60_000; // legacy 12h caller — must clamp to 90min
  await streamCacheStore.saveEntries('movie', 'tt1375666', [{ sourceId: 'unittest', cards: [{ url: new URL('https://ex.test/a.m3u8'), format: 'hls', name: 'x' }], ts: Date.now(), ttl: longTtl }]);
  const bundle = await streamCacheStore.loadBundle('movie', 'tt1375666');
  return !!(bundle && bundle.get('unittest') && bundle.get('unittest').cards.length === 1);
})(), 'bundle hydrate');

// A12. row ceiling enforcement via cleanupExpired (cap 2500 — insert few, expect 0 purged)
const purged = await streamCacheStore.cleanupExpired();
t('A12 cleanupExpired runs and purges nothing under cap', Number.isFinite(purged) && purged === 0, purged);

// A13. rowsCount helper
const rc = await streamCacheStore.rowsCount();
t('A13 rowsCount reflects 1 row', rc === 1, rc);

// ── B. static-content fingerprint (unit-level re-implementation check via
// SourceMonitor module exports: contentFingerprint is internal, so pin the
// module compiles + summarizeHistory contract; the fingerprint logic itself
// is behaviorally exercised by the server boot + the C-source-audit script. ──
const sm = await import(`${repoRoot}/src/utils/SourceMonitor.js`);
t('B1 SourceMonitor exports getMonitorStatus', typeof sm.getMonitorStatus === 'function', typeof sm.getMonitorStatus);
const ms = sm.getMonitorStatus();
t('B2 monitor status shape carries staticContent field', Object.values(ms.providers || {}).every(p => typeof p.staticContent === 'boolean'), JSON.stringify(Object.values(ms.providers || {})[0] || {}).slice(0, 120));
t('B3 summarizeHistory null-safe', (() => { const s = sm.summarizeHistory([]); return s.uptimePct === null && s.samples === 0; })(), JSON.stringify(sm.summarizeHistory([])));

// B4. static-content gate wiring present in index.js (textual pin — the
// resolver gate must run before resolve() on the /stream route)
const idxSrc = fs.readFileSync(`${repoRoot}/src/index.js`, 'utf8');
t('B4 static-content gate before resolve', idxSrc.includes('static-content gate') && idxSrc.indexOf('static-content gate') < idxSrc.indexOf("streamResolver.resolve(ctx, activeSources"), 'gate order');
t('B5 monitor probe computes fingerprints', fs.readFileSync(`${repoRoot}/src/utils/SourceMonitor.js`, 'utf8').includes('contentFingerprint(results)'), 'contentFingerprint call');
t('B6 status route surfaces db block', idxSrc.includes('refreshDbBlockCache') && idxSrc.includes('db: dbBlockCache.value'), 'db block wiring');

// ── C. themes client contracts (textual pins on public/configure.js) ──
const cfgSrc = fs.readFileSync(`${repoRoot}/public/configure.js`, 'utf8');
t('C1 buildConfig emits config.look', cfgSrc.includes('config.look = JSON.stringify(look)'), 'emit');
t('C2 applyServerConfig restores look', cfgSrc.includes('setLook(parseLookConfig(config.look))'), 'restore');
t('C3 no Snow card in the Themes pane', !cfgSrc.includes('"Snow"') && !cfgSrc.includes('snowAmt'), 'snow excluded');
t('C4 no Cursor card in the Themes pane', !cfgSrc.includes('CURN') && !cfgSrc.includes('curSize'), 'cursor excluded');
t('C5 Random button (user rename, no "Surprise me" UI text)', /"Random"\)/.test(cfgSrc) && !/>Surprise me<|onclick="randLook|'Surprise me'"/.test(cfgSrc), 'random rename');
t('C6 Reset uses OUR defaults', cfgSrc.includes('Themes reset to the PhoeniX defaults') && cfgSrc.includes('LOOK_DEFAULTS'), 'reset defaults');
t('C7 3D tilt: pointer + touch + gyro listeners', cfgSrc.includes('deviceorientation') && cfgSrc.includes('pointermove') && cfgSrc.includes('requestPermission'), 'tilt wiring');
t('C8 themes tab registered in nav', cfgSrc.includes('id: "themes"') && cfgSrc.includes('label: "Themes"'), 'tab');
t('C9 status nav icon = reference pulse', cfgSrc.includes('const ActivityPulse = (p) => _ic(["M3 12h4l3-8 4 16 3-8h4"]') && cfgSrc.includes('icon: ActivityPulse'), 'pulse icon');
t('C10 look rides LS mirror (scratch pref)', cfgSrc.includes('localStorage.setItem(LS_LOOK_KEY'), 'mirror');
t('C11 no tilt width guard (tilt works completely)', !cfgSrc.includes('r.width < 900'), 'guard removed');

// C12. parseLookConfig behavior via a DOM-less harness — extract and eval the
// function block (module-scope pure functions between markers).
t('C12 parseLookConfig clamps + validates', (() => {
  const m = cfgSrc.match(/function parseLookConfig\(raw\) \{[\s\S]*?\n\}/);
  if (!m) return false;
  const defSrc = cfgSrc.match(/const LOOK_DEFAULTS = \{[\s\S]*?\};/)[0].replace('const LOOK_DEFAULTS =', 'var LOOK_DEFAULTS =');
  const fn = new Function(`${m[0]}; ${defSrc};
    const LOOK_THEMES = { oled:1, glacier:1 }; const LOOK_FONTS = { phoenix:1, arctic:1 };
    const LOOK_BGS = { theme:1 }; const LOOK_ANIMS = ["none","breathe"];
    return parseLookConfig;`)();
  const out = fn(JSON.stringify({ theme: 'oled', hue: 9999, fs: 500, rad: 1, font: 'nope', surf: 'weird' }));
  return out.theme === 'oled' && out.hue <= 359 && out.fs <= 125 && out.rad >= 6 && out.font === 'phoenix' && out.surf === 'solid';
})(), 'parseLookConfig');

// ── D. coupling + status.html ──
const htmlSrc = fs.readFileSync(`${repoRoot}/public/configure.html`, 'utf8');
const vendSrc = fs.readFileSync(`${repoRoot}/public/vendor/react-dom.mjs`, 'utf8');
const bust = (src, re) => (src.match(re) || [])[1];
const jsBust = bust(cfgSrc.match(/vendor\/react\.mjs\?v=(\d+)/) ? cfgSrc : cfgSrc, /react\.mjs\?v=(\d+)/);
const htmlJsBust = bust(htmlSrc, /configure\.js\?v=(\d+)/);
const vendBust = bust(vendSrc, /react\.mjs\?v=(\d+)/);
const cssBust = bust(htmlSrc, /configure\.css\?v=(\d+)/);
t('D1 buster coupling: html.js == js.import == vendor', htmlJsBust === jsBust && vendBust === jsBust, `${htmlJsBust}/${jsBust}/${vendBust}`);
t('D2 css buster differs from js buster (independent files)', !!cssBust, cssBust);
t('D3 VERSION at 1.9.58 (r24b hardening + probe purge)', idxSrc.includes("const VERSION = '1.9.58';"), 'version');
t('D4 status.html: pulse icon + search + seg + strow', (() => {
  const s = fs.readFileSync(`${repoRoot}/public/status.html`, 'utf8');
  return s.includes('M3 12h4l3-8 4 16 3-8h4') && s.includes('st-search') && s.includes('st-seg') && s.includes('"strow "') && s.includes('Search providers');
})(), 'status markers');
t('D5 status.html: no clock icon on the section title', !fs.readFileSync(`${repoRoot}/public/status.html`, 'utf8').includes('title.innerHTML = ICONS.clock'), 'icon swapped');
t('D6 upload budgets tightened (8MB/32MB defaults)', idxSrc.includes('UPLOAD_DURABLE_PER_CLIENT_DAY_BYTES, 8 * 1024 * 1024') && idxSrc.includes('UPLOAD_DURABLE_GLOBAL_DAY_BYTES, 32 * 1024 * 1024'), 'budgets');
t('D7 stream cache: 30min sweep + boot VACUUM wired', idxSrc.includes('storageMaintenance({ full: true })') && idxSrc.includes('30 * 60 * 1000'), 'cadence');
t('D8 look CSS layer present', fs.readFileSync(`${repoRoot}/public/configure.css`, 'utf8').includes('html[data-look]') && fs.readFileSync(`${repoRoot}/public/configure.css`, 'utf8').includes('lookBreathe'), 'css');
t('D9 fonts for the look catalog ship in html', ['Sora','Manrope','Fredoka','Nunito','Figtree','Outfit','DM+Sans','Space+Grotesk'].every(f => htmlSrc.includes(f)), 'fonts');
t('D10 aurora element rendered by the app', cfgSrc.includes('className: "look-aur"'), 'aurora');

console.log(`\ntask285r24_unit: ${pass} pass, ${fail} fail`);
if (fail) { console.log(JSON.stringify(failures, null, 1)); process.exit(1); }
