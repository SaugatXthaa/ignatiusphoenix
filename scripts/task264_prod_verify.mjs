// Task 264 — prod E2E verification of the 4-source removal @1.9.11.
import { writeFileSync } from 'fs';

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};
const j = async (p, t = 60000) => (await fetch(BASE + p, { signal: AbortSignal.timeout(t) })).json();
const code = async (p, t = 60000) => (await fetch(BASE + p, { signal: AbortSignal.timeout(t) })).status;

console.log('── 1. manifest + assets ──');
const man = await j('/manifest.json', 30000);
ok('manifest version 1.9.11', man.version === '1.9.11', man.version);
const html = await (await fetch(BASE + '/configure', { signal: AbortSignal.timeout(30000) })).text();
ok('configure page busters 162/197', html.includes('configure.css?v=162') && html.includes('configure.js?v=197'));

console.log('── 2. registry = 73, removed ids absent ──');
let srcs = await j('/sources.json', 30000);
if (!Array.isArray(srcs)) srcs = srcs.sources || [];
ok('sources.json count = 73', srcs.length === 73, String(srcs.length));
const gone = ['reanime', 'cinefreak', 'multishows', 'movielinkbd'].filter(id => srcs.some(s => s.id === id));
ok('removed ids absent from registry', gone.length === 0, gone.join(',') || 'none present');

console.log('── 3. removed debug routes 404 ──');
for (const id of ['reanime', 'cinefreak', 'multishows', 'movielinkbd']) {
  const c = await code(`/debug/source/${id}?type=movie&id=tt1375666`);
  ok(`/debug/source/${id} → 404`, c === 404, String(c));
}
const mlb = await code('/debug/mlbwatch');
ok('/debug/mlbwatch → 404 (solver watch retired)', mlb === 404, String(mlb));

console.log('── 4. delivery sanity on the 73-source roster ──');
const cw = await j('/debug/source/cinewave?type=movie&id=tt1375666');
ok('cinewave delivers (core sanity)', (cw.count || 0) >= 5, `count=${cw.count} @${cw.durationMs}ms`);
const mx = await j('/debug/source/movix?type=movie&id=tt1375666');
ok('movix delivers', (mx.count || 0) >= 1, `count=${mx.count}`);
const an = await j('/debug/source/anichan?type=series&id=tmdb:209867:1:1');
ok('anichan delivers (anime sanity, TMDB shape)', (an.count || 0) >= 3, `count=${an.count} @${an.durationMs}ms`);

console.log('── 5. full resolver round (proxy-chain untouched by removals) ──');
const rd = await j('/debug/stream?type=movie&id=tt1375666', 90000);
ok('full stream round returns cards', (rd.totalStreams || 0) > 10, `totalStreams=${rd.totalStreams} from ${rd.sourceCount} sources in ${rd.totalMs}ms`);

const summary = { ts: new Date().toISOString(), pass, fail, version: man.version, sources: srcs.length };
writeFileSync('/home/z/my-project/phoenix-analysis/task264_prod_verify_summary.json', JSON.stringify(summary, null, 2));
console.log(`\n═══ TASK264 PROD VERIFY: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail === 0 ? 0 : 1);
