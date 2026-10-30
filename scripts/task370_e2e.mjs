// Task 370 E2E — the full server path:
//   1. POST /api/formatter-normalize with an owner-style pair → the server-side
//      crossAddonTemplate maps the server family to {stream.indexer}.
//   2. GET /stream on a real source → every card's behaviorHints.indexer
//      carries the derived server identity (the wire stamp AIOStreams reads).
//   3. the exported pair + the wire stamps TOGETHER prove the loop:
//      template mapping ⊕ wire data = the server visible in AIOStreams.

import { spawn } from 'child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 7163;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; console.log(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`); }
};

const server = spawn('node', ['src/index.js'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

try {
  // wait for the HTTP listener
  let up = false;
  for (let i = 0; i < 90 && !up; i++) {
    await sleep(500);
    try { const r = await fetch(`${BASE}/health`); if (r.ok) up = true; } catch { /* booting */ }
  }
  ok('server booted', up, bootLog.slice(-400));

  // 1. normalize endpoint with the owner's real shape
  const OWNER_PAIR = {
    name: '{stream.resolution::=2160p["🔥 4K UHD"||""]}{stream.resolution::exists[""||"Unknown"]}',
    description: [
      '{stream.type::=debrid["⚡ Cloud"||""]}',
      '🛰️ Source {stream.source}',
      '{stream.server::exists["💾 Server: {stream.server}"||""]}',
      '{?🌐 {stream.site}?}',
    ].join('\n'),
  };
  const norm = await fetch(`${BASE}/api/formatter-normalize`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(OWNER_PAIR),
  });
  const normBody = await norm.json();
  ok('normalize 200', norm.ok && normBody.ok === true, JSON.stringify(normBody).slice(0, 300));
  ok('normalize maps server → {stream.indexer}',
    normBody.description?.includes('{stream.indexer::exists["💾 Server: {stream.indexer}"||""]}'),
    JSON.stringify(normBody.description));
  ok('normalize maps source → {addon.name}', normBody.description?.includes('{addon.name}'), JSON.stringify(normBody.description));
  ok('normalize keeps {stream.site} (reference field passthrough)',
    normBody.description?.includes('{?🌐 {stream.site}?}'), JSON.stringify(normBody.description));
  ok('normalize name passthrough', normBody.name === OWNER_PAIR.name, JSON.stringify(normBody.name));

  // 2. live /stream round — the wire stamp
  const streamRes = await fetch(`${BASE}/stream/movie/tt0111161.json`);
  const streamBody = await streamRes.json();
  const cards = Array.isArray(streamBody?.streams) ? streamBody.streams : [];
  ok('stream round returns cards', cards.length > 0, `count=${cards.length}`);
  const stamped = cards.filter((c) => typeof c?.behaviorHints?.indexer === 'string' && c.behaviorHints.indexer.trim());
  ok('wire stamp: cards carry behaviorHints.indexer', stamped.length > 0, `${stamped.length}/${cards.length}`);
  // the stamped values are server identities, not junk
  const JUNK = /^(hls|dash|direct|download|stream(ing)?|video|play|watch|file|link|server|main|default|auto|best|original|mp4|mkv|webm|m3u8|multi|dual|sub(s)?|dub(s)?|unknown|null|undefined|n\/a)$/i;
  const junkStamped = stamped.filter((c) => JUNK.test(c.behaviorHints.indexer) || /^https?:\/\//i.test(c.behaviorHints.indexer));
  ok('stamped indexer values are server identities (no junk/URLs)', junkStamped.length === 0,
    JSON.stringify(junkStamped.slice(0, 3).map((c) => c.behaviorHints.indexer)));
  console.log('STAMP SAMPLE:', JSON.stringify(stamped.slice(0, 8).map((c) => ({ src: c._src, indexer: c.behaviorHints.indexer }))));

  // 3. closure: every exported template token is reference-registry (spot)
  ok('exported description has no PhoeniX-exclusive tokens left',
    !/\{stream\.(server|source|subsource|serverName|fullTitle|releaseName|sizeReadable|bitrateMbps|resolutionLabel)\}|\{meta\.|\{source\./i.test(normBody.description || ''),
    JSON.stringify(normBody.description));
} finally {
  server.kill('SIGTERM');
  await sleep(300);
  server.kill('SIGKILL');
}

console.log(`\n=== Task 370 E2E: ${pass} passed, ${fail} failed ===`);
process.exit(fail === 0 ? 0 : 1);
