// Task 315: inspect the dual (ENG+ARA) file — what do its primary (<b>) lines carry?
import { spawn } from 'node:child_process';
const PORT = 7343; const BASE = `http://127.0.0.1:${PORT}`; const ID = 'tt37287335';
const Q = 'sub_langs_primary=en&sub_langs_secondary=ar&sub_dual=on';
const fs = await import('node:fs');
const out = { steps: [] };
const note = (s) => { out.steps.push(String(s).slice(0, 600)); fs.writeFileSync('/tmp/task315_dual_inspect.json', JSON.stringify(out, null, 2)); };

const srv = spawn(process.execPath, ['src/index.js'], { env: { ...process.env, PORT: String(PORT), SELF_PING: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
const srvLog = [];
srv.stdout.on('data', (d) => srvLog.push(String(d)));
srv.stderr.on('data', (d) => srvLog.push(String(d)));
try {
  let up = false;
  for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) }); if (r.ok) { up = true; break; } } catch {} await new Promise((r) => setTimeout(r, 500)); }
  if (!up) throw new Error('no server');
  const sub = await (await fetch(`${BASE}/subtitles/movie/${ID}.json?${Q}`, { signal: AbortSignal.timeout(150000) })).json();
  const tracks = sub.subtitles || [];
  const dual = tracks.find((t) => /Dual \(ENG\+ARA\)/i.test(t.label || ''));
  note(`tracks ${tracks.length}, dual ${dual ? dual.label : 'MISSING'}`);
  if (dual) {
    const txt = await (await fetch(String(dual.url).replace(/^https:\/\/[^/]+/, BASE), { signal: AbortSignal.timeout(60000) })).text();
    fs.writeFileSync('/tmp/task315_dual.vtt', txt);
    // primary lines = the <b> lines (repo format: primary bold, secondary after ›)
    const lines = txt.split('\n').filter((l) => l.includes('<b>'));
    note(`total lines ${txt.split('\n').length}, <b> primary lines ${lines.length}`);
    const ar = (s) => (/[\u0600-\u06ff]/.test(s) ? 'AR' : /^[^a-z]*[A-Za-z]/.test(s) ? 'LAT' : '?');
    const primaryAr = lines.filter((l) => /[\u0600-\u06ff]/.test(l.replace(/<[^>]+>/g, ''))).length;
    const primaryLat = lines.filter((l) => /[A-Za-z]{3,}/.test(l.replace(/<[^>]+>/g, ''))).length;
    note(`<b> lines carrying Arabic: ${primaryAr}, carrying Latin: ${primaryLat}`);
    note(`first 6 <b> lines: ${JSON.stringify(lines.slice(0, 6))}`);
    note(`sample mid <b> lines: ${JSON.stringify(lines.slice(Math.floor(lines.length / 2), Math.floor(lines.length / 2) + 4))}`);
  }
  const lv = srvLog.join('').match(/lang-verify: [^\n"]+/);
  note(`engine log: ${lv ? lv[0] : '(none)'}`);
} catch (e) { note(`FATAL ${e.message}`); } finally { srv.kill('SIGTERM'); }
console.log('EXIT_OK');
