#!/usr/bin/env node
// Task 333 — run-8 security-audit fix battery (local, loopback-only).
// Covers the eight fixes shipped with the run-8 commit:
//   F1 uploads-seeder-durable-budget-bypass   — seeder consults the global day budget
//   F2 frame-allowlist-segment-configure-…   — frame headers on all dashboard spellings
//   F3 proxy-html-ct-relay-exits-…           — neutralizer at both missed exits
//   F4 library-put-durable-row-cap-missing   — 64KB 413 + setConfig honor
//   F5 storage-maint-no-global-tier-…        — SUPERSEDED by Task 351: the
//      /api/storage/maintenance lever was REMOVED with the Account tab's
//      Server-storage card (the user ordered the option gone completely);
//      the battery now pins the removal itself (endpoint absent, tier gone).
//      Storage upkeep stays internal (boot + 30-min sweeps).
//   F6 lastvacuumnote-unredacted-two-sinks   — scrubInfraText at the capture sites
//   F7 proxy-config-body-read-no-deadline    — body-phase deadline (reader-loop check present)
//   F8 subtitlecat-crawl-unpinned-hrefs      — href host pins (source-level unit check)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const PORT = 7133;
const BASE = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? '  — ' + detail : ''}`); }
};

const j = async (p, opts = {}) => {
  const r = await fetch(BASE + p, { redirect: 'manual', ...opts });
  let b = null; try { b = await r.json(); } catch {}
  return { status: r.status, body: b, headers: r.headers };
};

// ---- static source checks (F7 reader deadline, F8 href pins, F6 scrub) ----
const idx = fs.readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
const store = fs.readFileSync(path.join(ROOT, 'src/utils/userStore.cjs'), 'utf8');
const subs = fs.readFileSync(path.join(ROOT, 'src/utils/subtitleProviders.js'), 'utf8');
ok('F7 static: reader-loop deadline check present', idx.includes("Date.now() - routeStart > BODY_DEADLINE_MS"));
ok('F7 static: 504 timer armed for the body phase', idx.includes('bodyDeadline = setTimeout'));
ok('F8 static: subtitlecat search-stage host pin', subs.includes("new URL(href).hostname.replace(/^www\\./, '') !== 'subtitlecat.com'") && (subs.split("hostname.replace(/^www\\./, '') !== 'subtitlecat.com'").length - 1) >= 2);
ok('F6 static: scrubInfraText defined + applied at all 4 capture sites', (store.match(/lastVacuumNote = scrubInfraText/g) || []).length === 4);
ok('F5 static (Task 351 supersession): maintenance endpoint + tier removed', !idx.includes("mkTier(STORAGE_MAINT_LIMIT_GLOBAL") && !idx.includes("'/api/storage/maintenance'") && !idx.includes('/api/storage/maintenance\''));
ok('F5 static (Task 351): internal boot/sweep maintenance passes retained', idx.includes("userStore.storageMaintenance({ full: true })") && idx.includes("userStore.storageMaintenance({ full: false })"));
ok('F2 static: allowlist covers segment configure + public html', idx.includes("/\\/configure\\/?$/.test(p)") && idx.includes("p.endsWith('.html')"));
ok('F3 static: neutralizer at raw passthrough + plain-fetch pipe', (idx.match(/neutralizeHtmlRelay\(rawCt\)|neutralizeHtmlRelay\(alt\.headers\.get\(h\)\)/g) || []).length === 2);
ok('F4 static (Task 383 revision): library compressed durable gate + setConfig honor', idx.includes('durableConfigTooLarge(patched)') && idx.includes('durableConfigTooLargeMsg()') && (idx.match(/setOut\.ok === false/g) || []).length >= 2);
ok('F1 static: seeder budget consult wired', idx.includes('seedCap') && idx.includes('uploadsDayBytes'));
ok('F6 unit: scrubInfraText scrubs URLs/hosts/emails, keeps plain verdicts', (() => {
  const m = store.match(/function scrubInfraText\(msg\) \{[\s\S]*?\n\}/);
  if (!m) return false;
  const fn = new Function(`return (${m[0].replace('function scrubInfraText(msg) {', 'function(msg) {')})`)();
  const a = fn('connect ECONNREFUSED libsql://host-xyz.turso.io/db');
  const b = fn('SQL_PARSE_ERROR: SQL not allowed statement');
  return !/turso\.io/.test(a) && /SQL_PARSE_ERROR/.test(b);
})());

// ---- live loopback server checks ----
let child = null;
const up = async () => {
  try { const r = await fetch(`${BASE}/manifest.json`); if (r.ok) return; } catch {}
  const log = fs.createWriteStream(path.join(ROOT, 'scripts', 'task333_server.log'));
  child = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:' + path.join(ROOT, '.tmp', 'task333.db') }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log); child.stderr.pipe(log);
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    try { const r = await fetch(`${BASE}/manifest.json`); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('addon did not come up (see scripts/task333_server.log)');
};

try {
  await up();
  ok('boot', true, `pid=${child.pid}`);

  // F2 live: frame headers on every dashboard spelling
  for (const p of ['/', '/configure', '/configure/', '/upload/', '/hABCD1234/configure', '/public/configure.html', '/public/upload.html']) {
    const r = await fetch(BASE + p);
    ok(`F2 live: frame headers on ${p}`, r.headers.get('x-frame-options') === 'SAMEORIGIN' && (r.headers.get('content-security-policy') || '').includes("frame-ancestors 'self'"));
  }
  // F2 control: non-HTML surfaces must NOT carry the dashboard CSP
  const mj = await j('/manifest.json');
  ok('F2 control: manifest carries no dashboard CSP', !(mj.headers.get('content-security-policy') || '').includes('frame-ancestors'));

  // F5 live (Task 351 supersession): the maintenance route is GONE — the
  // POST must 404 (route removed), never run the store lever on demand.
  const mResp = await j('/api/storage/maintenance', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE },
    body: JSON.stringify({}),
  });
  ok('F5 live: maintenance endpoint removed (404)', mResp.status === 404, `status=${mResp.status}`);

  // F1 live: seeder with global budget — write a small file into the disk dir and GET it;
  // with an empty budget the seed must proceed (legit flow preserved).
  try {
    const name = 'task333-seed-ok.png';
    const dir = path.join(ROOT, 'public', 'uploads');
    fs.mkdirSync(dir, { recursive: true });
    const png = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001080600000' + '0'.repeat(16) + '1f15c4890000000a49444154789c6300010000050001' + '0d0a2db4', 'hex');
    fs.writeFileSync(path.join(dir, name), png);
    await fetch(`${BASE}/public/uploads/${name}`);
    await new Promise(r => setTimeout(r, 400));
    const dup = await fetch(`${BASE}/public/uploads/${name}`); // second GET = memo path
    ok('F1 live: seeder serves + legit small upload still seeds', dup.status === 200 || dup.status === 304, `status=${dup.status}`);
    try { fs.unlinkSync(path.join(dir, name)); } catch {}
  } catch (e) { ok('F1 live: seeder serve check', false, String(e).slice(0, 80)); }

  // F3 live: the subtitle raw passthrough rung neutralizes html — a local
  // loopback origin is "public-shaped enough" only via the egress guard's
  // rules; loopback hosts are BLOCKED by design, so this path is exercised
  // by the static checks above + the sibling e2e fixtures. Assert instead
  // that the egress guard still refuses loopback proxies (no regression).
  const loop = await j('/proxy?url=' + encodeURIComponent('http://127.0.0.1:1/x.srt'));
  ok('F3 control: loopback still refused by the egress guard', loop.status === 400 || loop.status === 502, `status=${loop.status}`);

  console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
} finally {
  if (child) try { child.kill('SIGKILL'); } catch {}
}
process.exit(fail ? 1 : 0);
