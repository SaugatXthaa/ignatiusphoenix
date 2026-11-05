// One-shot: start the server fresh, run task451_verify_local against it, stop.
import { spawn } from 'node:child_process';
import { spawnSync } from 'node:child_process';

const ROOT = '/home/z/my-project/phoenix-analysis';
const server = spawn('node', ['src/index.js'], {
  cwd: ROOT, env: { ...process.env, PORT: '7331' }, stdio: ['ignore', 'ignore', 'ignore'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let up = false;
  for (let i = 0; i < 40 && !up; i++) {
    await sleep(500);
    try { const r = await fetch('http://127.0.0.1:7331/manifest.json', { signal: AbortSignal.timeout(1500) }); up = r.ok; } catch {}
  }
  if (!up) { console.log('SERVER FAILED'); process.exit(1); }
  const out = spawnSync('node', ['scripts/task451_verify_local.mjs'], { cwd: ROOT, encoding: 'utf8', timeout: 240000 });
  console.log(out.stdout.split('\n').filter(Boolean).slice(-4).join('\n'));
  if (out.stderr) console.log('STDERR:', out.stderr.slice(0, 300));
} finally {
  server.kill('SIGTERM'); await sleep(800); try { server.kill('SIGKILL'); } catch {}
}
