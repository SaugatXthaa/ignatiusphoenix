// Task 468 local e2e (one-shot): start server :7331, verify
// ① openrouter catalog = text-only labeled rows (no ~aliases / video gen),
// ② subtitlecat keyless test verdict + real translation,
// ③ googletranslate regression,
// ④ Make entries mint with a subtitlecat-only config (no keys at all).
import { spawn } from 'node:child_process';

const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = 7331;
const BASE = `http://127.0.0.1:${PORT}`;
const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'ignore', 'pipe'] });
server.stderr.on('data', () => {});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OH = { 'content-type': 'application/json', origin: BASE };

async function waitUp(ms = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(2000) }); if (r.ok) return true; } catch {}
    await sleep(500);
  }
  return false;
}

try {
  if (!await waitUp()) { console.log('SERVER FAILED'); process.exit(1); }
  console.log('server up (Task 468 build)');

  // ① openrouter live catalog — text-only + labels (public endpoint, no key)
  const r1 = await fetch(`${BASE}/api/subtitles/tr-models`, { method: 'POST', headers: OH, body: JSON.stringify({ provider: 'openrouter' }), signal: AbortSignal.timeout(30000) });
  const j1 = await r1.json();
  const rows = j1.models || [];
  const bad = rows.filter((m) => String(m.id).startsWith('~') || /sora|image|video|tts|whisper|stable-diffusion|flux/i.test(String(m.id)));
  console.log(`① openrouter catalog: ${rows.length} rows, text-only violations=${bad.length}, sample=${rows.slice(0, 3).map((m) => `${m.id} → ${m.label}`).join(' | ')}`);
  console.log(`   defaultModel=${j1.defaultModel} curated-first=${rows[0]?.id === 'openai/gpt-6-luna'}`);

  // ② subtitlecat keyless verdict (REAL upstream through the free-GT walk)
  const r2 = await fetch(`${BASE}/api/subtitles/test-translation`, { method: 'POST', headers: OH, body: JSON.stringify({ provider: 'subtitlecat' }), signal: AbortSignal.timeout(40000) });
  const j2 = await r2.json();
  console.log(`② subtitlecat verdict: ${JSON.stringify(j2.result).slice(0, 220)}`);

  // ③ googletranslate regression
  const r3 = await fetch(`${BASE}/api/subtitles/test-translation`, { method: 'POST', headers: OH, body: JSON.stringify({ provider: 'googletranslate' }), signal: AbortSignal.timeout(40000) });
  const j3 = await r3.json();
  console.log(`③ googletranslate verdict: ${JSON.stringify(j3.result).slice(0, 220)}`);

  // ④ Make entries with subtitlecat-only query config (zero keys)
  const q = new URLSearchParams({ tr_enabled: 'on', tr_provider: 'subtitlecat', tr_target_langs: 'ne,fr', sub_langs_primary: 'en', sub_langs_secondary: 'ne,fr' });
  const r4 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
  const j4 = await r4.json();
  const makes = (j4.subtitles || []).filter((t) => /^(Make|Learn) /.test(t.label || ''));
  console.log(`④ subtitlecat-only Make mint: tracks=${(j4.subtitles || []).length} make=${makes.length} [${makes.map((m) => m.label).slice(0, 2).join(' | ')}] hdr=${(r4.headers.get('x-phoenix-subs-debug') || '').match(/make=\d+/)?.[0]}`);
} finally {
  server.kill('SIGTERM'); await sleep(800); try { server.kill('SIGKILL'); } catch {}
}
