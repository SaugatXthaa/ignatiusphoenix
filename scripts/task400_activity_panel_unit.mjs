#!/usr/bin/env node
// Task 402 — INSTALL-ACTIVITY REMOVAL suite (amended task400_activity_panel_unit).
// (user: "Also remove this install activity completely from our files and codes"
//  + "tune the en-only jimaku behavior (its anime ladder currently answers 0
//     candidates without ja selected)")
//
// The Task-400 activity panel and its Task-244 data layer are GONE end to end.
// This suite pins the ABSENCE (same flip the task398 suite took when the
// rotate feature was removed) plus the surviving surfaces:
//
// §1  static server pins   — VERSION 1.9.199; zero trace machinery tokens in
//                            src/index.js; /api/install-hints answers
//                            versions+manifests only (no trace field).
// §2  static UI pins       — no "Install activity" section in configure.js; no
//                            trace field in the installHints state shape; the
//                            version-card connection line fell back to the
//                            Task-232 install-hint text; Diagnose pill intact;
//                            Task-388 order intact (Security Email above
//                            Danger Zone); Status tab keeps the pulse icon.
// §3  real-server E2E      — boots :7200 on a throwaway DB, creates an
//                            account, hits manifest + subtitles + stream
//                            through the ACCOUNT install URL, then reads
//                            /api/install-hints and verifies the payload
//                            carries NO trace data of any kind (who-hit-what
//                            is simply not recorded anymore).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = '/home/z/my-project/phoenix-analysis';
let pass = 0, fail = 0;
const t = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 200) : '')); }
};

const srvSrc = fs.readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
const jsSrc = fs.readFileSync(path.join(ROOT, 'public/configure.js'), 'utf8');

// ── §1: static server pins — the trace machinery is GONE ───────────────────
console.log('§1 static server pins (trace machinery absent)');
// Task 420 re-pin: literal '1.9.199' → semver shape (Task-417a SHAPE-pin law —
// literal VERSION pins go stale on every legitimate bump; the trace-machinery
// absence pins below are the real content of this section).
t('VERSION is a semver literal', /const VERSION = '1\.\d+\.\d+';/.test(srvSrc));
t('no noteVersionTrace code (doc comment may name history)', !srvSrc.includes('function noteVersionTrace') && !srvSrc.includes('noteVersionTrace('));
t('no versionTraceMem ring code', !srvSrc.includes('const versionTraceMem') && !srvSrc.includes('versionTraceMem.get'));
t('no traceKeyFor code', !srvSrc.includes('function traceKeyFor') && !srvSrc.includes('traceKeyFor('));
t('no getVersionTrace code', !srvSrc.includes('function getVersionTrace') && !srvSrc.includes('getVersionTrace('));
t('no uaIsApp code', !srvSrc.includes('function uaIsApp') && !srvSrc.includes('uaIsApp('));
t('no VERSION_TRACE_MAX code', !srvSrc.includes('const VERSION_TRACE_MAX') && !srvSrc.includes('VERSION_TRACE_MAX)'));
t('install-hints answers versions+manifests only (no trace field in the payload)', srvSrc.includes('res.json({ success: true, versions, manifests: userStore.getManifestHints(uuid) });'));
t('install-hints route keeps its Task-402 removal note', srvSrc.includes('Task 402: the Task-244 `trace` field is GONE'));

// ── §2: static UI pins — the panel is GONE, survivors intact ───────────────
console.log('§2 static UI pins (panel absent, survivors intact)');
t('no "Install activity" section title', !jsSrc.includes('Install activity'));
t('no installHints.trace read anywhere', !jsSrc.includes('installHints.trace') && !jsSrc.includes('installHints && installHints.trace'));
t('installHints state shape carries no trace field', jsSrc.includes('{ versions: j.versions, manifests: j.manifests && typeof j.manifests === "object" ? j.manifests : {} }'));
t('no trace-aware connection text ("App requested streams … served")', !jsSrc.includes('App requested streams'));
t('no "Only this dashboard used" trace text', !jsSrc.includes('Only this dashboard used'));
t('connection line keeps the Task-232 install-hint fallback', jsSrc.includes('App last connected') && jsSrc.includes('No connection from your app yet'));
t('Diagnose pill survives on version cards', jsSrc.includes('"Diagnose"'));
t('Refresh button (badge re-read) survives', jsSrc.includes('refreshInstallHints'));
t('Status tab keeps the pulse icon', jsSrc.includes('{ id: "status", label: "Status", icon: ActivityPulse, badge: null }'));
const idxSec = jsSrc.indexOf('"Security Email"');
const idxDz = jsSrc.indexOf('"Danger Zone"');
t('Task-388 order intact (Security Email above Danger Zone)', idxSec > 0 && idxSec < idxDz, { idxSec, idxDz });

// ── §3: real-server E2E — nothing records who hit the addon ────────────────
console.log('§3 real-server E2E (:7200, throwaway DB + account)');
const PORT = 7200;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_DIR = path.join(os.tmpdir(), `task400-db-${Date.now()}`);
fs.mkdirSync(DB_DIR, { recursive: true });
const SYNC_FILE = path.join(DB_DIR, 'sync.json');
const DB_URL = `file://${path.join(DB_DIR, 'main.db')}`;

async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch { }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
const jfetch = async (url, opts = {}, timeoutMs = 120000) => {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  } catch (e) { return { status: 0, body: {}, err: String(e?.message || e).slice(0, 80) }; }
  finally { clearTimeout(to); }
};

const server = spawn('node', ['src/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE, DATABASE_URL: DB_URL, SECRET_KEY: 'task402-local-e2e' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

try {
  t('server boots', await waitUp(), bootLog.slice(-300));
  const PW = 'Task402!live';
  const cr = await jfetch(`${BASE}/api/user`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PW, config: { max_timeout: 20 } }),
  }, 60000);
  const uuid = cr.body?.uuid;
  t('probe account created', Boolean(uuid), cr.status);
  if (uuid) {
    // Real traffic through the account install URL — exactly the requests the
    // old trace used to record. Afterwards the hints payload must prove NONE
    // of it was remembered.
    const man = await fetch(`${BASE}/stremio/${uuid}/manifest.json`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' } });
    t('manifest serves 200 through the account URL', man.status === 200, man.status);
    const subs = await jfetch(`${BASE}/stremio/${uuid}/subtitles/movie/tt1375666.json`, { headers: { 'User-Agent': 'Nuvio/1.2 (Android)' } }, 120000);
    t('subtitles route answers (200 JSON)', subs.status === 200 && Array.isArray(subs.body?.subtitles), subs.status);
    const stream = await jfetch(`${BASE}/stremio/${uuid}/stream/movie/tt1375666.json`, { headers: { 'User-Agent': 'Stremio/5.0 (desktop)' } }, 120000);
    t('stream route answers (200, streams array)', stream.status === 200 && Array.isArray(stream.body?.streams), stream.status);
    const hints = await jfetch(`${BASE}/api/install-hints/${uuid}`, { headers: { 'User-Agent': 'Mozilla/5.0 (dashboard)' } }, 30000);
    t('install-hints answers 200', hints.status === 200, hints.status);
    t('payload has versions + manifests (surviving faces)', hints.body?.versions && typeof hints.body.versions === 'object' && hints.body?.manifests && typeof hints.body.manifests === 'object', Object.keys(hints.body || {}));
    t('payload carries NO trace field (activity not recorded)', !('trace' in (hints.body || {})), Object.keys(hints.body || {}));
    t('version hint rows carry no event/trace-shaped values', Object.values(hints.body?.versions || {}).every((v) => typeof v === 'number'), hints.body?.versions);
    // cleanup
    const del = await jfetch(`${BASE}/api/config/delete-user/${uuid}`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: PW }),
    }, 60000);
    t('probe account deleted', del.status === 200 || del.body?.success === true, del.status);
  }
} finally {
  try { server.kill('SIGTERM'); } catch { }
  try { fs.rmSync(DB_DIR, { recursive: true, force: true }); } catch { }
}

console.log(`\ntask400_activity_panel_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
