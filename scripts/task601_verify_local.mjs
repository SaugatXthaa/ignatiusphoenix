// Task 601 — local verification: chip content-derived busters + banner removal +
// the boot-eyes hold + the Make/Learn target-fair minting (owner's exact config shape).
// Fake keys ride env (never echoed); the minting path needs keys present, not valid.
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = 7362;
const BASE = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
};
const sha12 = (p) => createHash('sha1').update(readFileSync(join(ROOT, p))).digest('hex').slice(0, 12);

// ── boot the real server ──
console.log('booting server on', PORT);
process.env.PORT = String(PORT);
process.env.SUBSOURCE_API_KEY = 'task601-fake-subsource-key';
process.env.SUBDL_API_KEY = 'task601-fake-subdl-key';
process.env.WYZIE_API_KEY = 'task601-fake-wyzie-key';
process.env.JIMAKU_API_KEY = 'task601-fake-jimaku-key';
process.env.TR_GEMINI_API_KEY = 'task601-fake-gemini-key';
process.env.TR_OPENROUTER_API_KEY = 'task601-fake-openrouter-key';
process.env.TR_PROVIDER = 'gemini';
process.env.TR_MULTI = 'on';
process.env.TR_PROVIDERS = 'openrouter,subtitlecat';
process.env.TR_TARGET_LANGS = 'en,ne,zh,ko-kr,ja,new';
process.env.TR_LEARN_ENABLED = 'on';
process.env.TR_LEARN_LANGS = 'ko,ne,new';
const { spawn } = await import('child_process');
const srv = spawn('node', ['src/index.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
const bootLog = [];
srv.stdout.on('data', (d) => bootLog.push(String(d)));
srv.stderr.on('data', (d) => bootLog.push(String(d)));
let up = false;
for (let i = 0; i < 45; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  try {
    const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
    if (r.ok) { up = true; console.log(`server up after ${i + 1}s`); break; }
  } catch { /* still booting */ }
}
if (!up) {
  console.log('BOOT FAILED — log tail:');
  console.log(bootLog.join('').slice(-3000));
  srv.kill('SIGKILL');
  process.exit(1);
}

try {
  // ── 1. chip entry documents: content-derived busters ──
  console.log('── 1. chip entry documents ──');
  const chipHtml = await (await fetch(`${BASE}/chip/?v=550`)).text();
  for (const a of ['embed-bridge.js', 'style.css', 'catalog.js', 'app.js']) {
    const expect = sha12(join('chip', a));
    const has = chipHtml.includes(`${a}?v=${expect}`);
    ok(`chip / rewrites ${a}?v= to byte-hash`, has, `expect ${expect}`);
  }
  ok('chip / no stale v=55 catalog literal', !chipHtml.includes('catalog.js?v=55'));
  const regexHtml = await (await fetch(`${BASE}/chip/regex.html?v=550`)).text();
  for (const a of ['embed-bridge.js', 'style.css', 'formatter.css', 'regex.css', 'regex.js']) {
    const expect = sha12(join('chip', a));
    ok(`chip regex.html rewrites ${a}?v= to byte-hash`, regexHtml.includes(`${a}?v=${expect}`), `expect ${expect}`);
  }
  // document cache law: revalidation-only
  const chipHead = await fetch(`${BASE}/chip/`);
  ok('chip / document rides max-age=0', (chipHead.headers.get('cache-control') || '').includes('max-age=0'), chipHead.headers.get('cache-control') || '');
  // inline blocks byte-identical (CSP hash safety)
  const fileHtml = readFileSync(join(ROOT, 'chip/index.html'), 'utf8');
  const inlineOf = (s) => (s.match(/<script>[\s\S]*?<\/script>/g) || []).join('|');
  ok('chip / inline blocks byte-untouched', inlineOf(fileHtml) === inlineOf(chipHtml.replace(/(embed-bridge|style|catalog|app)\.js\?v=[0-9a-f]*/g, '$1.js?v=X')));

  // ── 2. banner removal ──
  console.log('── 2. banner removal ──');
  const appJs = await (await fetch(`${BASE}/chip/app.js`)).text();
  ok('chip app.js mismatch-banner check removed', !appJs.includes('mismatched files from an update'));
  ok('chip app.js still boots (CATALOG consumed)', appJs.includes('window.CATALOG'));
  // the genuine crash banner stays
  ok('chip index.html crash banner stays', chipHtml.includes('Something went wrong'));

  // ── 3. configure page serves with the hold wired ──
  console.log('── 3. configure page ──');
  const cfgHtml = await (await fetch(`${BASE}/configure`)).text();
  ok('configure serves', cfgHtml.includes('boot-splash') || cfgHtml.includes('configure.js'));
  const cfgJs = await (await fetch(`${BASE}/public/configure.js`)).text();
  ok('configure.js carries the hold-until arm', cfgJs.includes('holdUntil(startRegistryFetchTick0'));
  ok('configure.js carries the tick-0 prefetch', cfgJs.includes('function startRegistryFetchTick0'));
  const eyesJs = await (await fetch(`${BASE}/public/boot-eyes.js`)).text();
  ok('boot-eyes.js carries holdUntil + holdGate', eyesJs.includes('holdUntil') && eyesJs.includes('holdGate'));

  // ── 4. Make/Learn target-fair minting (owner's exact language shape) ──
  console.log('── 4. Make/Learn minting (owner shape) ──');
  const q = new URLSearchParams({
    sub_langs_primary: 'en,ne,ko,zh,ja',
    sub_langs_secondary: 'ne,en,ko,zh,ja',
    sub_dual: 'on',
    tr_enabled: 'on',
    tr_provider: 'gemini',
    tr_multi: 'on',
    tr_providers: 'openrouter,subtitlecat',
    tr_target_langs: 'en,ne,zh,ko-kr,ja,new',
    tr_learn_enabled: 'on',
    tr_learn_langs: 'ko,ne,new',
  });
  const t0 = Date.now();
  const subs = await (await fetch(`${BASE}/subtitles/movie/tmdb:969681.json?${q}`)).json();
  const tracks = subs.subtitles || [];
  const makes = tracks.filter((t) => /^phoenix-make-\d+$/.test(t.id || ''));
  const byTarget = {};
  for (const m of makes) byTarget[m.lang] = (byTarget[m.lang] || 0) + 1;
  console.log('  face tracks:', tracks.length, '| make entries:', makes.length, '| mint ms:', Date.now() - t0);
  console.log('  per target:', JSON.stringify(byTarget));
  for (const t of ['en', 'ne', 'zh', 'ko-kr', 'ja', 'new', 'ko']) {
    ok(`target ${t} minted ≥1 entry`, (byTarget[t] || 0) >= 1, `${byTarget[t] || 0}`);
  }
  ok('cap still 36', makes.length <= 36, String(makes.length));
  const learns = makes.filter((m) => /^Learn /.test(m.label || ''));
  ok('learn entries minted (ln path)', learns.length >= 1, `${learns.length} learn entries`);
  ok('learn labels name the language', makes.every((m) => /^(Make|Learn) /.test(m.label || '')));
  // sample one xlat ref decodes with pr + ln
  const learnRef = makes.find((m) => /^Learn /.test(m.label || ''));
  if (learnRef) {
    const tok = /\/subtitle-file\/([A-Za-z0-9_-]+)/.exec(learnRef.url)[1];
    const ref = JSON.parse(Buffer.from(tok.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    ok('learn ref carries ln=1 + pr', ref.ln === 1 && typeof ref.pr === 'string' && ref.pr.length > 0, `pr=${ref.pr} to=${ref.to}`);
  }

  // ── 5. sanity: bare stream still returns cards (sources untouched) ──
  console.log('── 5. stream sanity ──');
  const st = await (await fetch(`${BASE}/stream/movie/tmdb:969681.json?max_timeout=8`, { signal: AbortSignal.timeout(30000) })).json();
  ok('bare stream returns cards', (st.streams || []).length > 0, `${(st.streams || []).length} cards`);
} finally {
  srv.kill('SIGKILL');
}
console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
