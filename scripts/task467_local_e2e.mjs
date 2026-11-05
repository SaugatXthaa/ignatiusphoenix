// Task 467 local e2e (one-shot, single call): start server on :7331 with the
// Task 467 uncommitted fix, verify config-sourced keys are now visible to the
// picker gate (Make entries mint), then stop.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = 7331;
const BASE = `http://127.0.0.1:${PORT}`;
const OR_KEY = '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';

const server = spawn('node', ['src/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logTail = '';
server.stdout.on('data', (d) => { logTail += d.toString(); });
server.stderr.on('data', (d) => { logTail += d.toString(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUp(ms = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const r = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch {}
    await sleep(500);
  }
  return false;
}

function analyze(name, body) {
  let subs = [];
  try { subs = (JSON.parse(body).subtitles || []); } catch { return `${name}: NON-JSON (${String(body).slice(0, 120)})`; }
  // Make entries carry LABEL ("Make German (AI) — from English"), not title.
  const makes = subs.filter((t) => /^(Make|Learn) /.test(t.label || t.title || ''));
  const langs = [...new Set(makes.map((t) => t.lang))];
  const nonMake = subs.length - makes.length;
  return `${name}: tracks=${subs.length} makeEntries=${makes.length} makeLangs=[${langs.join(',')}] nonMake=${nonMake} sample=[${(makes[0]?.label || '').slice(0, 60)}]`;
}

try {
  const up = await waitUp();
  if (!up) { console.log('SERVER FAILED TO START'); console.log(logTail.slice(-800)); process.exit(1); }
  console.log('server up (1.9.258 + Task 467 fix)');

  // A) Picker gate: OpenRouter key via QUERY config (the exact S2 repro —
  // config-sourced key was keyed by full name, invisible to effectiveProvider).
  const q = new URLSearchParams({
    tr_enabled: 'on', tr_provider: 'openrouter',
    tr_openrouter_api_key: OR_KEY,
    tr_target_langs: 'de,fr',
    sub_langs_primary: 'en', sub_langs_secondary: 'de,fr',
    tr_model_openrouter: 'openrouter/auto',
  });
  const r1 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
  const b1 = await r1.text();
  console.log('debug hdr:', JSON.stringify(r1.headers.get('x-phoenix-subs-debug')));
  console.log(analyze('A openrouter-query  tt0111161', b1));
  try {
    const tracks = JSON.parse(b1).subtitles || [];
    tracks.slice(0, 6).forEach((t) => console.log('  url:', String(t.url).slice(0, 110), '| lang', t.lang, '| dual', !!t.dual));
  } catch {}

  // B) Control: same request WITHOUT any key — must NOT mint Make entries.
  const q2 = new URLSearchParams({ sub_langs_primary: 'en' });
  const r2 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q2}`, { signal: AbortSignal.timeout(120000) });
  const b2 = await r2.text();
  console.log(analyze('B no-key control    tt0111161', b2));

  // C) Real-time key verdict endpoints (S4): sub lanes + AI translation lane.
  // Both require same-origin (Origin === Host) or the operator token.
  const OH = { 'content-type': 'application/json', origin: BASE };
  const rk = await fetch(`${BASE}/api/subtitles/test-keys`, {
    method: 'POST', headers: OH,
    body: JSON.stringify({ wyzie: 'wyzie-tp27lyf2kbnr2u16bpyl1pmpdo3zf4jf' }), signal: AbortSignal.timeout(90000),
  }).catch(() => null);
  if (rk) { const j = await rk.json().catch(() => ({})); console.log(`C test-keys wyzie: ${JSON.stringify(j.results?.wyzie || j).slice(0, 260)}`); }
  else console.log('C test-keys: FETCH FAIL');
  const rt = await fetch(`${BASE}/api/subtitles/test-translation`, {
    method: 'POST', headers: OH,
    body: JSON.stringify({ provider: 'openrouter', key: OR_KEY, model: 'nvidia/nemotron-3.5-lightning:free' }), signal: AbortSignal.timeout(60000),
  }).catch(() => null);
  if (rt) { const j = await rt.json().catch(() => ({})); console.log(`C test-translation openrouter: ${JSON.stringify(j.result || j).slice(0, 260)}`); }
  else console.log('C test-translation: FETCH FAIL');
} finally {
  server.kill('SIGTERM');
  await sleep(800);
  try { server.kill('SIGKILL'); } catch {}
}
