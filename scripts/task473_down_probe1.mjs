// Task 473 round 1 — diagnose the 18 /status down sources through PRODUCTION
// /debug/source (the real chain, console capture included). One
// class-appropriate title per source this round; round 2 follows the leads.
import { writeFileSync, readFileSync } from 'node:fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';

const PROBES = [
  // [sourceId, titleQuery]
  ['cineby', 'tt1375666'],            // Inception movie
  ['videasy', 'tt1375666'],
  ['imdbplay', 'tt1375666'],
  ['desiflix', 'tt8178634'],          // RRR (regional Hindi/Telugu)
  ['persianstremio', 'tt1375666'],
  ['anichan', 'tmdb:127532:1:1'],     // Solo Leveling S1E1
  ['animotvslash', 'tmdb:127532:1:1'],
  ['bollyflix', 'tt8178634'],         // RRR
  ['rogmovies', 'tt1375666'],
  ['cinejoyaio', 'tt1375666'],
  ['vidy', 'tmdb:127532:1:1'],
  ['vidly', 'tmdb:127532:1:1'],
  ['animecube', 'tmdb:101172:1:1'],   // Swallowed Star S1E1 (donghua)
  ['animelover', 'tmdb:127532:1:1'],
  ['vegamovies2', 'tt8178634'],
  ['anisnatch', 'tmdb:127532:1:1'],
  ['kinoger', 'tt1375666'],           // German mainstream
  ['hdfilme', 'tt1375666'],
];

async function probeOne([src, id], waitMs = 4000) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 55000);
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?id=${encodeURIComponent(id)}&wait=${waitMs}`, { signal: ctrl.signal });
    const j = await r.json().catch(() => null);
    return { src, id, dt: Date.now() - t0, body: j };
  } catch (e) {
    return { src, id, dt: Date.now() - t0, err: String(e?.message || e) };
  } finally { clearTimeout(timer); }
}

async function main() {
  const out = [];
  const CONC = 6;
  for (let i = 0; i < PROBES.length; i += CONC) {
    const slice = PROBES.slice(i, i + CONC);
    const rs = await Promise.all(slice.map((p) => probeOne(p)));
    for (const r of rs) {
      const b = r.body;
      const n = Array.isArray(b?.results) ? b.results.length : null;
      const err = b?.timedOut ? 'TIMEDOUT' : (b?.error || r.err || null);
      console.log(`${r.src.padEnd(16)} ${r.id.padEnd(18)} ${String(r.dt).padStart(6)}ms cards=${n}${err ? ' ERR=' + String(err).slice(0, 100) : ''}`);
      // extract the most telling log lines
      const logs = Array.isArray(b?.logs) ? b.logs : [];
      const interesting = logs.filter((l) => {
        const s = String(l);
        return /error|fail|403|429|timeout|ECONN|ENOTFOUND|EAI_AGAIN|refused|reset|cert|DNS|blocked|Cloudflare|5xx|502|503|captcha|challenge/i.test(s);
      }).slice(0, 6);
      for (const l of interesting) console.log('     log>', String(l).slice(0, 160));
      out.push({ src: r.src, id: r.id, dt: r.dt, cards: n, err, logsTail: logs.slice(-8).map((l) => String(l).slice(0, 200)), interesting });
    }
  }
  writeFileSync('/tmp/task473_round1.json', JSON.stringify(out, null, 1));
  console.log('DONE rows=' + out.length);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
