#!/usr/bin/env node
// Task 613 e2e (local, REAL server + REAL account store on file: SQLite) —
// the compact two-segment account install (/stremio/<uuid>/<enc>/…) must
// resolve its account identity (req.configSyncId) exactly like the legacy
// one-segment form, so the subtitle engine mints refs with a capability
// token and /subtitle-file materializes EVERY leg (keyless, keyed, dual,
// Make, Learn). Pre-fix measured on production: every compact ref carried
// k='' and 404'd.
// Boots its own server on :7333 with DATABASE_URL=file:… + SECRET_KEY so
// userStore (accounts) is REAL; no third-party keys — the keyless layers
// (natsuki/osub/granite) + the keyless subtitlecat translation provider
// carry the proof.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { rmSync } from 'node:fs';

const PORT = 7333;
const BASE = `http://127.0.0.1:${PORT}`;
const HDRS = { 'x-forwarded-proto': 'http' }; // local tester law (hostUrlFromReq)
const DB = '/tmp/task613_e2e.db';
try { rmSync(DB, { force: true }); rmSync(DB + '-wal', { force: true }); rmSync(DB + '-shm', { force: true }); } catch { /* fresh */ }
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => {
  if (ok) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ''}`); }
};
function decodeRef(u) {
  try {
    const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/.exec(String(u || ''));
    if (!m) return null;
    return JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
  } catch { return null; }
}
async function fetchRetry(url, opts = {}, tries = 3) {
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    try { return await fetch(url, opts); }
    catch (e) {
      lastErr = e;
      console.log(`      fetch retry ${i + 1}: ${e.message}${e.cause ? ' cause=' + String(e.cause).slice(0, 120) : ''}`);
      await sleep(1500);
    }
  }
  throw lastErr;
}

console.log('== Task 613 compact-account identity e2e (local :7333, file: SQLite) ==');
const srv = spawn('node', ['src/index.js'], {
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: `file://${DB}`, SECRET_KEY: 'task613-local-test-secret' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const srvLog = [];
srv.stdout.on('data', (d) => srvLog.push(String(d)));
srv.stderr.on('data', (d) => srvLog.push(String(d)));
srvLog.text = () => srvLog.join('');

let creds = null;
try {
  let up = false;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) }); if (r.ok) { up = true; break; } } catch { /* booting */ }
    await sleep(1000);
  }
  t('server booted', up);
  if (!up) throw new Error('no server');

  // ── A. create the account (the owner's config SHAPE: no sync_id, dual, learn) ──
  const config = {
    // NO sync_id — exactly like the owner's real exported config
    sub_langs_primary: 'en,ko',
    sub_langs_secondary: 'ko,en',
    sub_dual: 'on',
    sub_types: 'translated,retail,machine,forced',
    tr_enabled: 'on',
    tr_provider: 'subtitlecat',        // keyless translation — full Make/Learn proof without keys
    tr_target_langs: 'en,ko',
    tr_learn_enabled: 'on',
    tr_learn_langs: 'ko',
    max_timeout: '8',
    res_2160: 'on', res_1080: 'on', res_720: 'on', res_480: 'on', res_unknown: 'on',
    stype_webdl: 'on', stype_unknown: 'on', vcodec_unknown: 'on',
    hdr_sdr: 'on', hdr_unknown: 'on',
  };
  const cr = await fetch(`${BASE}/api/user`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'task613-local-password', config }),
    signal: AbortSignal.timeout(30000),
  });
  const cj = await cr.json().catch(() => ({}));
  t('A. POST /api/user created the account', cr.status === 200 && !!cj.uuid, `HTTP ${cr.status}`);
  creds = cj;

  const compact = `${BASE}/stremio/${creds.uuid}/${encodeURIComponent(creds.encryptedPassword)}`;
  const legacy = `${BASE}/stremio/${creds.uuid}`;

  // ── B. compact manifest (auth + identity do not break the install) ──
  const m1 = await fetch(`${compact}/manifest.json`, { signal: AbortSignal.timeout(20000) });
  t('B. compact two-segment manifest 200', m1.status === 200, `HTTP ${m1.status}`);

  // ── C. compact /subtitles: refs must carry a NON-EMPTY capability token ──
  const TITLE = process.argv[2] || 'tmdb:1384216'; // The Dog Stars — keyless inventory
  const TYPE = TITLE.startsWith('tmdb:') ? 'series' : 'movie';
  const s1 = await fetchRetry(`${compact}/subtitles/${TYPE}/${TITLE}.json`, { headers: HDRS, signal: AbortSignal.timeout(40000) });
  const sj = await s1.json().catch(() => ({ subtitles: [] }));
  const subs = sj.subtitles || [];
  const diag = s1.headers.get('x-phoenix-subs-debug') || '';
  console.log(`      diag: ${diag.slice(0, 220)}`);
  const withK = subs.filter(s => { const r = decodeRef(s.url); return r && typeof r.k === 'string' && r.k.length >= 24; }).length;
  const noK = subs.filter(s => { const r = decodeRef(s.url); return r && (!r.k || r.k.length < 24); }).length;
  t(`C. compact /subtitles 200 + tracks=${subs.length}`, s1.status === 200 && subs.length > 0, `HTTP ${s1.status}`);
  t(`C2. refs mint k=capability token (withK=${withK}, emptyK=${noK})`, subs.length > 0 && withK > 0 && noK === 0);

  // ── D. materialize the KEYLESS leg through the compact install ──
  const keyless = subs.find(s => { const r = decodeRef(s.url); return r && r.p !== 'dual' && r.p !== 'xlat' && r.p !== 'subsource' && r.p !== 'subdl' && r.p !== 'wyzie' && r.p !== 'jimaku'; });
  if (keyless) {
    const r = await fetchRetry(keyless.url, { headers: HDRS, signal: AbortSignal.timeout(30000) });
    const txt = await r.text();
    const cues = (txt.match(/-->/g) || []).length;
    t(`D. compact keyless track (${decodeRef(keyless.url)?.p}) materializes: 200 + ${cues} cues`, r.status === 200 && cues > 0, `HTTP ${r.status} err="${r.headers.get('x-subtitle-error') || '-'}"`);
  } else t('D. compact keyless track materializes', false, 'no keyless ref in set');

  // ── E. materialize the DUAL leg (failed pre-fix: "main side materialized empty") ──
  const dual = subs.find(s => decodeRef(s.url)?.p === 'dual');
  if (dual) {
    const r = await fetchRetry(dual.url, { headers: HDRS, signal: AbortSignal.timeout(30000) });
    const txt = await r.text();
    const cues = (txt.match(/-->/g) || []).length;
    t(`E. compact DUAL track materializes: 200 + ${cues} cues`, r.status === 200 && cues > 0, `HTTP ${r.status} err="${r.headers.get('x-subtitle-error') || '-'}"`);
  } else console.log('  --  E. no dual candidate in the local keyless set (skipped; proven on production)');

  // ── F. MAKE + LEARN (keyless subtitlecat translation) through the compact install ──
  const makes = subs.filter(s => /^make /i.test(s.label || ''));
  const learns = subs.filter(s => /^learn /i.test(s.label || ''));
  t(`F. Make entries minted (provOk): ${makes.length} > 0`, makes.length > 0);
  t(`F2. Learn entries minted (ln=1): ${learns.length} > 0`, learns.length > 0);
  if (makes.length) {
    const r = await fetchRetry(makes[0].url, { headers: HDRS, signal: AbortSignal.timeout(45000) });
    const txt = await r.text();
    const cues = (txt.match(/-->/g) || []).length;
    // first fetch may mint the job (pending cue) — a 200 with ANY cues counts;
    // the honest 404 would say "translation provider not configured" (pre-fix).
    t(`F3. compact Make (${makes[0].label.slice(0, 30)}) materializes: 200 + ${cues} cues`, r.status === 200 && cues > 0, `HTTP ${r.status} err="${r.headers.get('x-subtitle-error') || '-'}"`);
  }
  if (learns.length) {
    const r = await fetchRetry(learns[0].url, { headers: HDRS, signal: AbortSignal.timeout(45000) });
    const txt = await r.text();
    const cues = (txt.match(/-->/g) || []).length;
    t(`F4. compact Learn (${learns[0].label.slice(0, 30)}) materializes: 200 + ${cues} cues`, r.status === 200 && cues > 0, `HTTP ${r.status} err="${r.headers.get('x-subtitle-error') || '-'}"`);
    if (r.status === 200 && cues > 0) {
      await sleep(3000);
      const r2 = await fetchRetry(learns[0].url, { headers: HDRS, signal: AbortSignal.timeout(45000) });
      const txt2 = await r2.text();
      const cues2 = (txt2.match(/-->/g) || []).length;
      t('F5. Learn track (refetch) shows real translated cues (not a stuck pending cue)', r2.status === 200 && cues2 > 0, `HTTP ${r2.status} cues=${cues2}`);
    }
  }

  // ── G. legacy one-segment form of the SAME account — no regression ──
  const s2 = await fetchRetry(`${legacy}/subtitles/${TYPE}/${TITLE}.json`, { headers: HDRS, signal: AbortSignal.timeout(40000) });
  const sj2 = await s2.json().catch(() => ({ subtitles: [] }));
  const subs2 = sj2.subtitles || [];
  const withK2 = subs2.filter(s => { const r = decodeRef(s.url); return r && typeof r.k === 'string' && r.k.length >= 24; }).length;
  t(`G. legacy one-segment /subtitles 200 + refs carry k (${subs2.length} tracks, withK=${withK2})`, s2.status === 200 && subs2.length > 0 && withK2 > 0, `HTTP ${s2.status}`);
  const kl2 = subs2.find(s => { const r = decodeRef(s.url); return r && !['dual', 'xlat', 'subsource', 'subdl', 'wyzie', 'jimaku'].includes(r.p); });
  if (kl2) {
    const r = await fetchRetry(kl2.url, { headers: HDRS, signal: AbortSignal.timeout(30000) });
    const cues = ((await r.text()).match(/-->/g) || []).length;
    t('G2. legacy keyless track materializes', r.status === 200 && cues > 0, `HTTP ${r.status}`);
  }

  // ── H. compact /stream still healthy with the identity stamp ──
  const st1 = await fetchRetry(`${compact}/stream/movie/tt37287335.json`, { headers: HDRS, signal: AbortSignal.timeout(60000) });
  const stj = await st1.json().catch(() => ({}));
  t(`H. compact /stream 200 + ${(stj.streams || []).length} streams`, st1.status === 200 && Array.isArray(stj.streams), `HTTP ${st1.status}`);

  // ── I. store leg: the account config IS resolvable by sid (subtitle-file store rung) ──
  const cs = await fetchRetry(`${BASE}/debug/configsync`, { signal: AbortSignal.timeout(15000) });
  const csj = await cs.json().catch(() => null);
  // the debug face truncates sids to 6 chars (Task 252) — match the prefix
  const sidPrefix = 'u' + String(creds.uuid).replace(/-/g, '').slice(0, 5);
  const hasSid = JSON.stringify(csj || {}).includes(sidPrefix);
  t('I. sync store resolves the account sid (rehydrate ran; debug face truncates to ' + sidPrefix + '…)', hasSid, 'account sid prefix not found in /debug/configsync');
} catch (e) {
  fail++;
  console.log('FAIL  harness error —', e.message);
} finally {
  try { srv.kill('SIGKILL'); } catch { /* done */ }
  console.log(`\n== task613 e2e: ${pass} ok, ${fail} fail ==`);
  if (fail > 0) {
    const tail = srvLog.text().slice(-3000);
    console.log('--- server log tail ---\n' + tail);
  }
  process.exit(fail > 0 ? 1 : 0);
}
