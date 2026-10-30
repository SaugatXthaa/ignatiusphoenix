// Task 285c — one-shot diagnostic: boots server, gates health, probes the
// series route with a full sourceId census. Self-contained (sandbox reaps
// daemons between calls — everything must happen in this single run).
import { spawn } from 'child_process';

const PORT = 7100;
const child = spawn('node', ['src/index.js'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const logLines = [];
child.stdout.on('data', (d) => logLines.push(d.toString()));
child.stderr.on('data', (d) => logLines.push(d.toString()));

async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

try {
  const up = await waitHealth();
  console.log(`[diag] boot ok=${up}`);
  if (!up) process.exit(1);

  // warm the resolution cache: first call fills per-source caches
  const hit = async (path) => {
    const r = await fetch(`http://127.0.0.1:${PORT}${path}`, { signal: AbortSignal.timeout(120000) });
    const j = await r.json().catch(() => ({}));
    return j.streams || [];
  };
  let s1 = await hit('/stream/series/tt0388629:1:1.json');
  const census = (streams) => {
    const c = {};
    for (const s of streams) {
      const id = s.meta?.sourceId || 'unknown';
      c[id] = (c[id] || 0) + 1;
    }
    return c;
  };
  console.log('[diag] series pass1:', JSON.stringify(census(s1)));
  s1 = await hit('/stream/series/tt0388629:1:1.json');
  console.log('[diag] series pass2:', JSON.stringify(census(s1)));
  const pm = s1.filter((s) => s._src === 'playimdb');
  if (pm.length) {
    console.log('[diag] playimdb card title:\n' + (pm[0].title || '').split('\n').map((l) => '   ' + l).join('\n'));
    console.log('[diag] playimdb meta keys:', Object.keys(pm[0].meta || {}).join(','));
    console.log('[diag] releaseGroup:', pm[0].meta?.releaseGroup, '| audioCodec:', pm[0].meta?.audioCodec, '| channels:', pm[0].meta?.audioChannels, '| platform:', pm[0].meta?.streamingPlatform);
    const subs = (pm[0].title || '').split('\n').find((l) => l.startsWith('Subs:'));
    console.log('[diag] subsLine:', subs || 'NONE');
  } else {
    const pl = logLines.join('').split('\n').filter((l) => /playimdb|PlayIMDb/i.test(l));
    console.log('[diag] playimdb=0; log lines:');
    pl.slice(-12).forEach((l) => console.log('   ', l.trim().slice(0, 160)));
  }

  let s2 = await hit('/stream/movie/tt1375666.json');
  console.log('[diag] movie pass1:', JSON.stringify(census(s2)));
  const rive = s2.filter((s) => s._src === 'rivestream');
  const kbps = rive.filter((s) => /Mbps/i.test(s.title || ''));
  console.log(`[diag] rivestream=${rive.length} kbps-cards=${kbps.length}`);
  if (kbps.length) console.log('[diag] kbps card:\n' + (kbps[0].title || '').split('\n').map((l) => '   ' + l).join('\n'));
} finally {
  child.kill('SIGKILL');
}
