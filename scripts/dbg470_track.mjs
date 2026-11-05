// Task 470 job-track diagnostic: spawn server WITH logs captured, mint multi,
// fetch both tracks once, wait, fetch again, dump the server log tr lines.
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, existsSync } from 'node:fs';

const ROOT = '/home/z/my-project/phoenix-analysis';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const OR_KEY = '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';
const BASE = 'http://127.0.0.1:7331';
const LOG = '/tmp/t470_server.log';
const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: '7331' }, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', (d) => appendFileSync(LOG, d));
server.stderr.on('data', (d) => appendFileSync(LOG, d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let up = false;
  for (let i = 0; i < 40 && !up; i++) { await sleep(500); try { up = (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok; } catch {} }
  if (!up) { console.log('SERVER FAILED'); process.exit(1); }

  const q = new URLSearchParams({ tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY, tr_target_langs: 'de', sub_langs_primary: 'en', sub_langs_secondary: 'de', tr_multi: 'on', tr_providers: 'openrouter', tr_openrouter_api_key: OR_KEY, tr_model_openrouter: 'nvidia/nemotron-3.5-lightning:free' });
  const r = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { headers: { 'x-forwarded-proto': 'http' }, signal: AbortSignal.timeout(120000) });
  const b = await r.json().catch(() => ({ subtitles: [] }));
  const makes = (b.subtitles || []).filter((t) => /^(Make|Learn) /.test(t.label || ''));
  console.log('makes:', makes.map((m) => m.label));
  const gemE = makes.find((m) => /Gemini/.test(m.label));
  const orE = makes.find((m) => /OpenRouter/.test(m.label));
  for (const [name, e] of [['openrouter', orE], ['gemini', gemE]]) {
    const rr = await fetch(e.url, { signal: AbortSignal.timeout(60000) }).catch((er) => ({ status: 0, err: String(er) }));
    const txt = rr.body ? await rr.text?.().catch?.(() => '') ?? String(rr.body || '') : (rr.text ? await rr.text() : String(rr.err || ''));
    console.log(`${name} fetch1: http=${rr.status} cues=${(String(txt).match(/-->/g) || []).length} head="${String(txt).slice(0, 100).replace(/\n/g, ' ')}"`);
  }
  await sleep(30000);
  for (const [name, e] of [['openrouter', orE], ['gemini', gemE]]) {
    const rr = await fetch(e.url, { signal: AbortSignal.timeout(60000) }).catch((er) => ({ status: 0, err: String(er) }));
    const txt = rr.text ? await rr.text() : String(rr.err || rr.body || '');
    console.log(`${name} fetch2(+30s): http=${rr.status} cues=${(String(txt).match(/-->/g) || []).length} head="${String(txt).slice(0, 100).replace(/\n/g, ' ')}"`);
  }
} finally {
  server.kill('SIGTERM');
  await sleep(400);
  server.kill('SIGKILL');
}
if (existsSync(LOG)) console.log('--- SERVER LOG (tr/subtitle lines) ---\n' + readFileSync(LOG, 'utf8').split('\n').filter((l) => /tr|subtitle|Make|xlat|429|error/i.test(l)).slice(-25).join('\n'));
