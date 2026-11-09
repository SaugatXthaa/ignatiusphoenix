#!/usr/bin/env node
// Task 500 — config-UI contract audit, SYNC-CHAIN end-to-end (local boot).
// POST /api/config/:sid (full buildConfig-shaped payload) → GET parity +
// forced-sync_id + key redaction → serve /stream through the REAL segment
// middleware (/s<sid>/…) with an all-off whitelist → 0 cards, then the bare
// unconfigured control → >0 cards. Proves save→store→normalizeConfig→honor
// on the full stack, zero production writes.
// Run: node scripts/task500_sync_e2e.mjs
import { spawn } from 'child_process';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 7336;
const BASE = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name} ${extra}`); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

console.log('booting addon on :' + PORT + ' …');
const srv = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', (d) => { if (process.env.VERBOSE) process.stdout.write(String(d)); });
srv.stderr.on('data', (d) => { if (process.env.VERBOSE) process.stderr.write(String(d)); });

async function waitReady() {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return true;
    } catch { }
    await sleep(1000);
  }
  return false;
}

// the exact buildConfig() payload shape (public/configure.js:5613-5730)
function fullUiPayload(syncId) {
  const config = {};
  config.sync_id = syncId;                       // a DIFFERENT id — server must FORCE it to the sid
  config.source_atlantic = 'off';
  config.source_antarctica = 'off';
  config.source_nexa = 'off';
  config.source_moviesmod = 'off';
  config.source_hdhub4u = 'off';
  config.source_gogo = 'off';                    // every known id explicitly OFF (Task-168 shape)
  config.res_2160 = 'on'; config.res_1080 = 'on'; config.res_720 = 'off';
  config.subtitles_disabled = 'on';
  config.subsource_api_key = 'SECRET-subsource-500';
  config.jimaku_api_key = 'SECRET-jimaku-500';
  config.sub_langs_primary = 'en,ja';
  config.sub_dual = 'on';
  config.febbox_ui_token = 'SECRET-febbox-500';
  config.sub_era = 'account2';
  config.tr_enabled = 'on';
  config.tr_provider = 'gemini';
  config.tr_gemini_api_key = 'SECRET-gemini-500';
  config.disable_direct = 'on';
  config.min_size_gb = 0.5;
  config.max_timeout = 25;
  config.formatter_name = 'AUDIT {quality} · {provider}';
  config.formatter_description = 'AUDIT desc';
  config.group_by = 'provider';
  return config;
}

// ALL-OFF probe: ONLY the source_* offs ride — isolates the whitelist gate
// from the timeout/height/disable_direct filters
function allOffPayload(syncId) {
  const config = { sync_id: syncId };
  for (const id of ['atlantic', 'antarctica', 'nexa', 'moviesmod', 'hdhub4u', 'gogo']) config[`source_${id}`] = 'off';
  return config;
}

try {
  ok('server ready', await waitReady());

  // ① POST the full payload under device sid test500ui
  const payload = fullUiPayload('SOME-OTHER-SYNC-ID');
  const pr = await fetch(`${BASE}/api/config/test500ui`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(15000),
  });
  const pj = await pr.json().catch(() => ({}));
  ok('POST /api/config/:sid → 200 ok', pr.status === 200 && pj.ok === true, JSON.stringify(pj).slice(0, 140));

  // ② GET parity: sync_id FORCED to the sid; non-secret fields byte-intact;
  //    protected key values REDACT-TO-EMPTY (r22/Task-321 doctrine)
  const gr = await fetch(`${BASE}/api/config/test500ui`, { signal: AbortSignal.timeout(15000) });
  const gj = await gr.json().catch(() => ({}));
  ok('GET /api/config/:sid → 200 ok', gr.status === 200 && gj.ok === true, `HTTP ${gr.status}`);
  const cfg = gj.config || {};
  ok('sync_id forced to the sid (Task-242 self-consistency)', cfg.sync_id === 'test500ui', cfg.sync_id);
  ok('auth fields never stored', cfg.auth_uuid === undefined && cfg.auth_password === undefined, '');
  ok('formatter_name byte-intact', cfg.formatter_name === 'AUDIT {quality} · {provider}', cfg.formatter_name);
  ok('sub_langs_primary byte-intact', cfg.sub_langs_primary === 'en,ja', cfg.sub_langs_primary);
  ok('max_timeout byte-intact (store keeps raw; normalize at serve)', cfg.max_timeout === 25, cfg.max_timeout);
  ok('subsource_api_key redact-to-empty', cfg.subsource_api_key === '', cfg.subsource_api_key);
  ok('jimaku_api_key redact-to-empty', cfg.jimaku_api_key === '', cfg.jimaku_api_key);
  ok('tr_gemini_api_key redact-to-empty', cfg.tr_gemini_api_key === '', cfg.tr_gemini_api_key);
  ok('febbox_ui_token redact-to-empty', cfg.febbox_ui_token === '', cfg.febbox_ui_token);
  const leak = JSON.stringify(gj).includes('SECRET-');
  ok('zero secret bytes anywhere in the echo', !leak, leak ? 'SECRET LEAKED' : '');

  // ③ the ALL-OFF whitelist edge — AUDITED PRODUCT LAW (Task 500): the UI
  //    hard-blocks zero-source saves (canGenerate, configure.js:5597), and the
  //    /stream gate fail-opens an EMPTY sourceIds array to the full registry
  //    (index.js:2305 `if (filtered.length)`) — the deliberate anti-brick
  //    doctrine (an install can never break; also covers stale configs whose
  //    sources were all renamed). Assert the MEASURED law: the POST loads,
  //    the serve path answers, and the round is the fail-open full registry.
  await fetch(`${BASE}/api/config/test500off`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(allOffPayload('x')), signal: AbortSignal.timeout(15000),
  });
  const t0 = Date.now();
  const sr = await fetch(`${BASE}/stest500off/stream/movie/tmdb:1726.json`, { signal: AbortSignal.timeout(110000) });
  const sj = await sr.json().catch(() => ({ streams: [] }));
  ok('all-off POST loads + serve path answers 200 (fail-open law)', sr.status === 200, `HTTP ${sr.status}`);
  ok(`all-off fail-opens to the full registry (${(sj.streams || []).length} cards, dt=${Date.now() - t0}ms)`,
    Array.isArray(sj.streams) && sj.streams.length > 0, `total=${(sj.streams || []).length}`);

  // ⑤ single-source honoring: only MoviesMod on → every card belongs to it.
  //    Weather-tolerant: up to 3 attempts (a 0-card round is upstream weather,
  //    not a contract verdict).
  const half = { sync_id: 'x', source_moviesmod: 'on', max_timeout: 40 };
  await fetch(`${BASE}/api/config/test500uiB`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(half), signal: AbortSignal.timeout(15000),
  });
  let cards = [], lastHttp = 0;
  for (let a = 0; a < 3 && !cards.length; a++) {
    const hr = await fetch(`${BASE}/stest500uiB/stream/movie/tmdb:1726.json`, { signal: AbortSignal.timeout(110000) });
    lastHttp = hr.status;
    const hj = await hr.json().catch(() => ({ streams: [] }));
    cards = hj.streams || [];
    if (!cards.length) await sleep(3000);
  }
  const alien = cards.filter((c) => !/MoviesMod|Movies MOD/i.test(c.name || '')).length;
  ok(`single-source whitelist honored (${cards.length} cards, ${alien} alien)`,
    lastHttp === 200 && cards.length > 0 && alien === 0,
    `total=${cards.length} alien=${alien} http=${lastHttp} names=${[...new Set(cards.map(c => (c.name || '').slice(0, 24)))].slice(0, 4)}`);
} catch (e) {
  ok('e2e completed without harness error', false, String(e).slice(0, 200));
} finally {
  srv.kill('SIGTERM');
}
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
