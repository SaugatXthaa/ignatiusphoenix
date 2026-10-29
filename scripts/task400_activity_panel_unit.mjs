#!/usr/bin/env node
// Task 400 — INSTALL-URL ACTIVITY PANEL suite.
// (user: "build a UI panel showing install-URL activity (who hit your addon, when)")
//
// §1  static server pins   — VERSION 1.9.195, /subtitles joins the request
//                            trace (manifest/stream were traced, subtitles was
//                            not), install-hints serves the FULL 12-event ring.
// §2  static UI pins       — the Account tab's Install activity section: trace
//                            field survives into state, main+version rows,
//                            honest empty state, no-IP footnote, Task-388
//                            order intact (panel ABOVE Security Email, Security
//                            Email above Danger Zone), Refresh wired.
// §3  real-server E2E      — boots :7200 on a throwaway DB, creates an
//                            account, hits manifest (browser UA) + subtitles
//                            (Nuvio UA) + stream (Stremio UA) through the
//                            ACCOUNT install URL, then reads /api/install-hints
//                            and verifies the trace rows: kinds present,
//                            app-vs-dashboard classification correct, served
//                            counts finite, event shape, ring bound.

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
const htmlSrc = fs.readFileSync(path.join(ROOT, 'public/configure.html'), 'utf8');

// ── §1: static server pins ─────────────────────────────────────────────────
console.log('§1 static server pins');
t('VERSION is 1.9.195', srvSrc.includes("const VERSION = '1.9.195';"));
t('subtitles route traces the served track count', srvSrc.includes("noteVersionTrace(traceKeyFor(req), 'subtitles', req, out.length);"));
t('subtitles ghost + error paths trace served 0', (srvSrc.match(/noteVersionTrace\(traceKeyFor\(req\), 'subtitles', req, 0\);/g) || []).length === 2);
t('install-hints serves the FULL 12-event ring (Task 400)', srvSrc.includes('trace[shortKey] = events.slice(-VERSION_TRACE_MAX);') && !srvSrc.includes('events.slice(-8);'));
t('js buster bumped to v276', htmlSrc.includes('/public/configure.js?v=276'));

// ── §2: static UI pins ─────────────────────────────────────────────────────
console.log('§2 static UI pins');
t('install-hints state carries the trace field (was fetched then dropped)', jsSrc.includes('trace: j.trace && typeof j.trace === "object" ? j.trace : {}'));
t('Install activity section title ships', jsSrc.includes('"Install activity"'));
t('panel icon reuses ActivityPulse (no duplicate icon)', /section-title"\s*\},\s*h\(ActivityPulse, \{ size: 14 \}\), "Install activity"/.test(jsSrc.replace(/\n/g, ' ')) || (jsSrc.includes('h(ActivityPulse, { size: 14 }), "Install activity"')));
t('Refresh button wired to refreshInstallHints', jsSrc.includes('onClick: refreshInstallHints, title: "Re-read the request trace from the server"'));
t('main + version rows render', jsSrc.includes('"Main install URL"') && jsSrc.includes('"Config versions"'));
t('honest empty state (never a fake zero)', jsSrc.includes('No requests to your main install URL since the last server restart'));
t('no-IP footnote (privacy doctrine stays honest)', jsSrc.includes('no IP addresses are kept'));
t('kind labels cover every traced face', ['manifest: "Manifest"', 'stream: "Streams"', 'subtitles: "Subtitles"', 'debug: "Diagnose"'].every((s) => jsSrc.includes(s)));
t('served wording: cards for streams, tracks for subtitles', jsSrc.includes('served ${e.served} card') && jsSrc.includes('served ${e.served} track'));
t('newest-first row order', jsSrc.includes('...mainEvents.slice().reverse().map(row)'));
{
  const idxPanel = jsSrc.indexOf('"Install activity"');
  const idxSec = jsSrc.indexOf('"Security Email"');
  const idxDz = jsSrc.indexOf('"Danger Zone"');
  t('panel sits ABOVE Security Email, Task-388 order intact (Security Email above Danger Zone)', idxPanel > 0 && idxPanel < idxSec && idxSec < idxDz, { idxPanel, idxSec, idxDz });
}
t('panel is signed-in-gated (accountRef.current?.uuid ?)', /accountRef\.current\?\.uuid \? h\("div", \{ className: "overview-grid", style: \{ marginTop: "16px" \} \},\s*\n\s*h\("section", \{ className: "section" \},\s*\n\s*h\("div", \{ className: "section-header" \},\s*\n\s*h\("h3", \{ className: "section-title" \}, h\(ActivityPulse/.test(jsSrc.replace(/\n/g, '\n')) || jsSrc.includes('accountRef.current?.uuid ? h("div", { className: "overview-grid"') || (jsSrc.split('accountRef.current?.uuid ? h("div", { className: "overview-grid", style: { marginTop: "16px" } }').length >= 2));

// ── §3: real-server E2E ────────────────────────────────────────────────────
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
  env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE, DATABASE_URL: DB_URL, SECRET_KEY: 'task400-local-e2e' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

try {
  t('server boots', await waitUp(), bootLog.slice(-300));
  const PW = 'Task400!live';
  const cr = await jfetch(`${BASE}/api/user`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PW, config: { max_timeout: 20 } }),
  }, 60000);
  const uuid = cr.body?.uuid;
  t('probe account created', Boolean(uuid), cr.status);
  if (uuid) {
    // ① manifest via the ACCOUNT install URL, BROWSER user-agent.
    const man = await fetch(`${BASE}/stremio/${uuid}/manifest.json`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' } });
    t('manifest serves 200 through the account URL', man.status === 200, man.status);
    // ② subtitles via the account URL, Nuvio user-agent (keyless layers answer).
    const subs = await jfetch(`${BASE}/stremio/${uuid}/subtitles/movie/tt1375666.json`, { headers: { 'User-Agent': 'Nuvio/1.2 (Android)' } }, 120000);
    t('subtitles route answers (200 JSON)', subs.status === 200 && Array.isArray(subs.body?.subtitles), subs.status);
    // ③ stream via the account URL, Stremio user-agent (real resolver round).
    const stream = await jfetch(`${BASE}/stremio/${uuid}/stream/movie/tt1375666.json`, { headers: { 'User-Agent': 'Stremio/5.0 (desktop)' } }, 120000);
    t('stream route answers (200, streams array)', stream.status === 200 && Array.isArray(stream.body?.streams), stream.status);
    // ④ the activity payload.
    const hints = await jfetch(`${BASE}/api/install-hints/${uuid}`, { headers: { 'User-Agent': 'Mozilla/5.0 (dashboard)' } }, 30000);
    const trace = hints.body?.trace;
    t('install-hints carries the trace object', hints.status === 200 && trace && typeof trace === 'object', hints.status);
    const main = Array.isArray(trace?.main) ? trace.main : [];
    t('main install URL traced (≥3 rows)', main.length >= 3, main.length);
    const kinds = new Set(main.map((e) => e.kind));
    t('all three faces traced (manifest + stream + subtitles)', kinds.has('manifest') && kinds.has('stream') && kinds.has('subtitles'), [...kinds]);
    const byKind = Object.fromEntries(main.map((e) => [e.kind, e]));
    t('browser manifest hit classified app=false', byKind.manifest && byKind.manifest.app === false, byKind.manifest);
    t('Stremio stream hit classified app=true', byKind.stream && byKind.stream.app === true, byKind.stream);
    t('Nuvio subtitles hit classified app=true', byKind.subtitles && byKind.subtitles.app === true, byKind.subtitles);
    t('served counts finite (stream cards + subtitle tracks)', Number.isFinite(byKind.stream?.served) && Number.isFinite(byKind.subtitles?.served), { stream: byKind.stream?.served, subs: byKind.subtitles?.served });
    t('event shape: ts/kind/app/ua present, ua ≤ 80 chars', main.every((e) => Number.isFinite(e.ts) && typeof e.kind === 'string' && typeof e.app === 'boolean' && typeof e.ua === 'string' && e.ua.length <= 80), main[0]);
    t('ring bound respected (≤12 rows)', main.length <= 12, main.length);
    t('no IP address field ever enters the trace payload', main.every((e) => !('ip' in e) && !('addr' in e) && !('x-forwarded-for' in e)));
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
