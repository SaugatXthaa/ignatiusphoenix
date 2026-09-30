#!/usr/bin/env node
// Task 148 — merge sandbox liveness (task148_liveness_results.json) with the
// fresh prod delivery sweep (task143_audit_results.json) + isolated re-probe
// evidence into the final per-source verdict matrix.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const live = JSON.parse(fs.readFileSync(path.join(__dirname, 'task148_liveness_results.json'), 'utf8'));
const del = JSON.parse(fs.readFileSync(path.join(__dirname, 'task143_audit_results.json'), 'utf8'));

// delivery per source from the prod sweep
const deliv = new Map();
for (const r of del.all) {
  if (!deliv.has(r.source)) deliv.set(r.source, []);
  deliv.get(r.source).push(`${r.tag}:${r.count}`);
}

// isolated re-probe + log-capture evidence (this session, after the sweep)
const RECHECK = {
  anisnatch:      { verdict: 'ALIVE',          note: 'isolated re-probe: 16 cards (sweep zero = contention)' },
  persianstremio: { verdict: 'DEGRADED',       note: 'movie 21 cards OK; series via persianstremio.vercel.app → HTTP 503' },
  framextv:       { verdict: 'ALIVE_SLOW',     note: 'delivered 1 card @20.9s on re-probe; api.framextv.tech 200' },
  acermovies:     { verdict: 'RATE_LIMITED',   note: 'upstream 429 + 10min cooldown (relay also 429); site 200; self-heals' },
  nxsha:          { verdict: 'RATE_LIMITED',   note: 'mirror 429 on /api/servers+subtitles, 15min cooldown; site 200; self-heals' },
  cineby:         { verdict: 'UPSTREAM_DOWN',  note: 'api.speedracelight.com 502 (shared edge); Task 73 honest-zero; self-heals' },
  videasy:        { verdict: 'UPSTREAM_DOWN',  note: 'api.speedracelight.com 502; self-heals' },
  videasyto:      { verdict: 'UPSTREAM_DOWN',  note: 'api.speedracelight.com 502; self-heals' },
  zxcstream:      { verdict: 'UPSTREAM_ROTATED', note: 'token POST 404 zxcprime.xyz / 302 zxcstream.xyz — 9th route rotation; needs fresh RE' },
  raflix:         { verdict: 'DEAD',           note: 'raflixx.vercel.app HTTP 402 — Vercel DEPLOYMENT_DISABLED' },
  animezey:       { verdict: 'DEAD',           note: 'animezey.com ENOTFOUND + worker ENOTFOUND + upstream crypto break (Task 62); permanent 429-class cooldown' },
  vidking:        { verdict: 'DEAD',           note: 'www.vidking.net DNS A-records EMPTY globally (check-host 8+ nodes); ships dead embed cards (1+1); 0 leak into final rounds' },
  movielinkbd:    { verdict: 'UPSTREAM_BROKEN', note: 'mirror family: .pw 200 but search 503; .one CF-403; rotating-subdomain class' },
  verhdlink:      { verdict: 'DEGRADED',       note: 'verhdlink.cam flapping (got 200@19.5s / curl 000); dead-domain cooldown active' },
};

const rows = [];
for (const r of live.results) {
  const d = deliv.get(r.id) || [];
  const rc = RECHECK[r.id];
  let verdict = r.verdict;
  let note = rc ? rc.note : '';
  if (rc) verdict = rc.verdict;
  // mirror-ladder rescues (wrapper baseUrl dead, provider hosts alive — probed)
  if (r.id === 'uhdmovies') { verdict = 'ALIVE_VIA_MIRRORS'; note = 'uhdmovies.co dead; provider mirrors uhdmovies.my/.autos+driveseed.org 200; delivers 4 movie cards'; }
  if (r.id === 'hindmoviez') { verdict = 'ALIVE_VIA_MIRRORS'; note = 'hindmoviez.ink ENOTFOUND; provider hshare.lol/mvlink.blog 200; delivers 4 movie cards'; }
  if (r.id === 'playimdb') { verdict = 'ALIVE_VIA_MIRRORS'; note = 'playimdb.com dead; API nextgencloudfabric.com+streamdata.vaplayer.ru 200; delivers 3+3'; }
  if (r.id === 'castle') { verdict = 'UP_API'; note = 'api.hlowb.com root 404 = API host alive; delivers 3+1'; }
  const delivering = d.some(x => !x.endsWith(':0'));
  rows.push({ id: r.id, liveness: r.verdict, delivery: d.join(' '), delivering, verdict, note });
}

const DEAD = rows.filter(r => r.verdict === 'DEAD');
const classes = {};
for (const r of rows) { (classes[r.verdict] ||= []).push(r.id); }

console.log('== TASK 148 FINAL VERDICT MATRIX ==\n');
for (const [k, ids] of Object.entries(classes).sort((a, b) => b[1].length - a[1].length)) {
  console.log(`${k} (${ids.length}): ${ids.join(', ')}`);
}
console.log(`\nDEAD LIST (${DEAD.length}):`);
for (const r of DEAD) console.log(`  ✗ ${r.id.padEnd(13)} ${r.note}`);

fs.writeFileSync(path.join(__dirname, 'task148_final_matrix.json'), JSON.stringify({
  at: new Date().toISOString(), rows,
  summary: Object.fromEntries(Object.entries(classes).map(([k, v]) => [k, v.length])),
}, null, 1));
console.log('\n→ scripts/task148_final_matrix.json');
