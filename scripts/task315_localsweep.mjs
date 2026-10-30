// Task 315: full local sweep — verify EVERY en track's content on a fresh boot,
// with the engine's probe outcomes correlated via /debug/subs + engine logs.
import { spawn } from 'node:child_process';
import fs from 'fs';
const PORT = 7351; const BASE = `http://127.0.0.1:${PORT}`; const ID = 'tt37287335';
const out = { steps: [], bad: [] };
const note = (s) => { out.steps.push(String(s).slice(0, 300)); fs.writeFileSync('/tmp/task315_localsweep.json', JSON.stringify(out, null, 2)); };
const detect = (text) => {
  const ar = String(text).match(/[\u0600-\u06ff\ufb50-\ufdff\ufe70-\ufeff]/g); if (ar && ar.length >= 12) return 'ar';
  const ko = String(text).match(/[\uac00-\ud7af]/g); if (ko && ko.length >= 12) return 'ko';
  const ja = String(text).match(/[\u3040-\u30ff]/g); if (ja && ja.length >= 12) return 'ja';
  const cyr = String(text).match(/[\u0400-\u04ff]/g); if (cyr && cyr.length >= 12) return 'cyrillic';
  const dev = String(text).match(/[\u0900-\u097f]/g); if (dev && dev.length >= 12) return 'devanagari';
  const lat = String(text).match(/[A-Za-z]/g); if (lat && lat.length >= 20) return 'latin';
  return null;
};
const srv = spawn(process.execPath, ['src/index.js'], { env: { ...process.env, PORT: String(PORT), SELF_PING: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
const srvLog = [];
srv.stdout.on('data', (d) => srvLog.push(String(d)));
srv.stderr.on('data', (d) => srvLog.push(String(d)));
try {
  let up = false;
  for (let i = 0; i < 90; i++) { try { const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) }); if (r.ok) { up = true; break; } } catch {} await new Promise((r) => setTimeout(r, 500)); }
  if (!up) throw new Error('no server');
  const t0 = Date.now();
  const s = await (await fetch(`${BASE}/subtitles/movie/${ID}.json?sub_langs_primary=en&sub_langs_secondary=ar&sub_dual=on`, { signal: AbortSignal.timeout(150000) })).json();
  const tracks = s.subtitles || [];
  note(`/subtitles: ${tracks.length} tracks in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const dist = tracks.reduce((a, t) => (a[t.lang] = (a[t.lang] || 0) + 1, a), {});
  note(`dist: ${JSON.stringify(dist)}`);
  const en = tracks.filter((t) => String(t.lang) === 'en');
  const CONC = 6; const queue = en.map((t) => ({ t })); let done = 0;
  const worker = async () => {
    while (queue.length) {
      const { t } = queue.shift();
      try {
        const r = await fetch(t.url, { signal: AbortSignal.timeout(30000) });
        const txt = await r.text();
        const script = detect(txt.slice(0, 16384)) || detect(txt.slice(Math.floor(txt.length * 0.3), Math.floor(txt.length * 0.3) + 16384));
        done++;
        if (done % 30 === 0) note(`sweep ${done}/${en.length}`);
        if (script && script !== 'latin') out.bad.push({ label: t.label, script, bytes: txt.length, url: String(t.url).slice(0, 90) });
      } catch (e) { out.bad.push({ label: t.label, err: String(e.message).slice(0, 40) }); }
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
  note(`FULL local sweep: ${en.length} en tracks, ${out.bad.length} bad → ${JSON.stringify(out.bad.slice(0, 10))}`);
  const lv = srvLog.join('').match(/lang-verify[^\n"]*/g);
  note(`engine verify logs: ${JSON.stringify(lv)}`);
} catch (e) { note(`FATAL ${e.message}`); } finally { srv.kill('SIGTERM'); }
console.log('EXIT_OK');
