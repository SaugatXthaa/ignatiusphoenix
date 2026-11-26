// Task 628 — local boot harness for the browser walk: starts the real server
// on a fixed port with fake env keys (never echoed) and waits for /health.
// The agent-browser walk (bash steps) drives the actual UI against this.
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = 7363;

process.env.PORT = String(PORT);
process.env.SUBSOURCE_API_KEY = 'task628-fake-key';
process.env.SUBDL_API_KEY = 'task628-fake-key';
process.env.WYZIE_API_KEY = 'task628-fake-key';
process.env.JIMAKU_API_KEY = 'task628-fake-key';
process.env.TR_GEMINI_API_KEY = 'task628-fake-key';
process.env.TR_OPENROUTER_API_KEY = 'task628-fake-key';

const { spawn } = await import('child_process');
const srv = spawn('node', ['src/index.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
const bootLog = [];
srv.stdout.on('data', (d) => bootLog.push(String(d)));
srv.stderr.on('data', (d) => bootLog.push(String(d)));
let up = false;
for (let i = 0; i < 45; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(2000) });
    if (r.ok) { up = true; console.log(`SERVER_UP port=${PORT} after ${i + 1}s`); break; }
  } catch { /* still booting */ }
}
if (!up) {
  console.log('BOOT FAILED — log tail:');
  console.log(bootLog.join('').slice(-3000));
  srv.kill('SIGKILL');
  process.exit(1);
}
console.log('READY');
