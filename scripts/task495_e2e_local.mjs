// Task 495 local E2E — boots the addon on :7335, calls atlantic.getStreams
// directly (loopback caveat: the StreamResolver's public-host law would drop
// self-hosted cards locally — production hostUrl is public and satisfies it),
// then walks the FULL bridge chain: master → media → seg init/chunk/Range.
// Run: node scripts/task495_e2e_local.mjs
import { createRequire } from 'module';
import { spawn, execFileSync } from 'child_process';
const require = createRequire(import.meta.url);
const ROOT = new URL('..', import.meta.url).pathname;

const PORT = 7335;
// Public-looking hostname mapped to loopback for the chain walk: the wrapper's
// ship-boundary law (buildStreamResults → assertPublicProbeUrl) rightly drops
// PRIVATE-hosted card URLs — loopback /dashbridge cards can never cross it
// (Task 494's documented local caveat). A Host-header'd public name + curl
// --resolve gives the REAL full path (server resolve → card → master → media
// → seg) without touching any product code.
const FAKE_HOST = 'nimoy.127.0.0.1.nip.io'; // real DNS → loopback: liveness probes reach the local server
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name} ${extra}`); } };

console.log('booting addon on :' + PORT + ' …');
const srv = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', (d) => { const s = String(d); if (process.env.VERBOSE) process.stdout.write(s); });
srv.stderr.on('data', (d) => { const s = String(d); if (process.env.VERBOSE) process.stdout.write(s); });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function waitReady() {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/manifest.json`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return true;
    } catch { }
    await sleep(1000);
  }
  return false;
}

try {
  ok('server ready', await waitReady());

  // ① anilist gate endpoint answers honestly (sandbox egress: expect blocked)
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/debug/anilist-gate`, { signal: AbortSignal.timeout(20000) });
    const j = await r.json();
    ok('anilist-gate endpoint answers', r.status === 200 && typeof j.reachable === 'boolean', JSON.stringify(j).slice(0, 120));
    console.log(`    gate verdict: reachable=${j.reachable} status=${j.status ?? '-'} ms=${j.ms ?? '-'}`);
  } catch (e) { ok('anilist-gate endpoint answers', false, String(e)); }

  // ② scraper-direct rounds
  const atl = require('../src/nuvio/atlantic.cjs');
  const base = `http://127.0.0.1:${PORT}`;

  async function round(tag, id, type, season, episode, title, year) {
    const t0 = Date.now();
    const cards = await atl.getStreams(id, type, season, episode, { title, year, imdbId: '', hostUrl: base, fetcher: null, ctx: null });
    const chione = cards.filter(c => /Chione/.test(c.title));
    const lyra = cards.filter(c => /Lyra/.test(c.title));
    console.log(`  ${tag}: ${cards.length} cards total in ${Date.now() - t0}ms — chione ${chione.length}, lyra ${lyra.length}`);
    for (const c of [...chione, ...lyra]) console.log(`    · [${c.quality}] ${c.title}`);
    return { cards, chione, lyra };
  }

  const im = await round('Iron Man (movie)', 1726, 'movie', 0, 0, 'Iron Man', '2008');
  ok('Iron Man: dash lane cards present', im.chione.length + im.lyra.length > 0);

  const frieren = await round('Frieren S1E1 (anime)', 209867, 'tv', 1, 1, 'Frieren: Beyond Journey\'s End', '2023');
  const frierenDubs = [...frieren.chione, ...frieren.lyra].filter(c => /dub/.test(c.title));
  console.log(`    frieren dub faces: ${frierenDubs.map(c => c.title).join(' | ') || '(none this round)'}`);

  // ③ FULL BRIDGE CHAIN — through the SERVER's own resolve (/debug/source with
  // a public-looking Host so cards cross the ship boundary; curl --resolve
  // maps the name back to loopback for the fetches).
  function curlFetch(url, { range = '' } = {}) {
    const args = ['-s', '--max-time', '30', '--resolve', `${FAKE_HOST}:${PORT}:127.0.0.1`,
      '-H', 'X-Forwarded-Proto: http',
      '-D', '/tmp/t495_hdr', '-o', '/tmp/t495_body'];
    if (range) args.push('-H', `Range: ${range}`);
    args.push(url);
    execFileSync('curl', args, { stdio: 'pipe' });
    const fs = require('fs');
    const hdr = fs.readFileSync('/tmp/t495_hdr', 'utf8');
    const status = parseInt((/^HTTP\/[\d.]+ (\d+)/m.exec(hdr) || [])[1] || '0', 10);
    const headers = {};
    for (const m of hdr.matchAll(/^([\w-]+):\s*(.+)$/gm)) headers[m[1].toLowerCase()] = m[2].trim();
    const body = fs.readFileSync('/tmp/t495_body');
    return { status, headers, body };
  }
  async function serverCards(type, id, wait = 14000) {
    // curl, not fetch: undici pins Host to the URL's host and strips overrides,
    // so the server would see 127.0.0.1 and (rightly) refuse to ship cards.
    const args = ['-s', '--max-time', String(wait + 25), '-H', `Host: ${FAKE_HOST}:${PORT}`, '-H', 'X-Forwarded-Proto: http',
      '-D', '/tmp/t495_hdr', '-o', '/tmp/t495_body',
      `http://127.0.0.1:${PORT}/debug/source/atlantic?type=${type}&id=${encodeURIComponent(id)}&wait=${wait}&full=1`];
    execFileSync('curl', args, { stdio: 'pipe' });
    return JSON.parse(require('fs').readFileSync('/tmp/t495_body', 'utf8'));
  }
  let dbg = await serverCards('movie', 'tt0371746');
  let results = dbg.results || [];
  const bridgeLogs = (dbg.logs || []).filter(l => /bridged|getStreams done|provider returned/.test(l));
  console.log(`  server /debug/source atlantic Iron Man: count=${dbg.count} in ${dbg.durationMs}ms`);
  for (const l of bridgeLogs.slice(0, 4)) console.log(`    [srv] ${String(l).slice(0, 110)}`);
  ok('server-side atlantic resolve delivers cards', (dbg.count || 0) >= 5, `count=${dbg.count}`);
  // The real-user /stream path (no 3-card slice) — pick the dash card there.
  async function streamCards(idPath) {
    const args = ['-s', '--max-time', '45', '-H', `Host: ${FAKE_HOST}:${PORT}`, '-H', 'X-Forwarded-Proto: http',
      '-D', '/tmp/t495_hdr', '-o', '/tmp/t495_body',
      `http://127.0.0.1:${PORT}/stream/${idPath}.json`];
    execFileSync('curl', args, { stdio: 'pipe' });
    const j = JSON.parse(require('fs').readFileSync('/tmp/t495_body', 'utf8'));
    return (j.streams || []).map(s => ({ title: s.title || s.name || '', url: s.url || '', subs: s.behaviorHints?.proxyHeaders ? null : null }));
  }
  let dash = null;
  for (const idPath of ['movie/tt0371746', 'series/tt22248376:1:1']) {
    let all = [];
    try { all = await streamCards(idPath); } catch (e) { console.log(`  /stream ${idPath}: ${String(e).slice(0, 80)}`); continue; }
    const dashCards = all.filter(s => /dashbridge/.test(s.url));
    console.log(`  /stream ${idPath}: ${all.length} streams, ${dashCards.length} dash-bridge cards`);
    for (const c of dashCards.slice(0, 6)) console.log(`    · ${JSON.stringify(c.title).slice(0, 120)}`);
    if (dashCards.length) { dash = dashCards[0]; break; }
  }
  let card = dash;
  if (!card) {
    ok('dash card for chain walk', false, 'no chione/lyra card in the /stream path this round');
  } else {
    const m = curlFetch(card.url);
    const masterText = m.body.toString('utf8');
    ok('master 200 m3u8', m.status === 200 && masterText.startsWith('#EXTM3U'), `status=${m.status} body=${masterText.slice(0, 60)}`);
    if (!(m.status === 200 && masterText.startsWith('#EXTM3U'))) throw new Error('master walk failed — aborting chain');
    ok('master CT mpegurl', /mpegurl/i.test(m.headers['content-type'] || ''), m.headers['content-type']);
    ok('master has audio group', masterText.includes('#EXT-X-MEDIA:TYPE=AUDIO'));
    ok('master has variants + codecs', masterText.includes('#EXT-X-STREAM-INF') && masterText.includes('CODECS='));
    console.log(masterText.split('\n').slice(0, 8).map(l => '      ' + l).join('\n'));

    const variantUri = masterText.split('\n').filter(l => l && !l.startsWith('#')).pop();
    const mr = curlFetch(variantUri);
    const mediaText = mr.body.toString('utf8');
    const segCount = (mediaText.match(/#EXTINF/g) || []).length;
    ok('media 200 + MAP', mr.status === 200 && mediaText.includes('#EXT-X-MAP:URI='));
    ok('media VOD + ENDLIST + segs>100', mediaText.includes('#EXT-X-PLAYLIST-TYPE:VOD') && mediaText.includes('#EXT-X-ENDLIST') && segCount > 100, `segs=${segCount}`);
    console.log(`      media playlist: ${segCount} segments, ${(mediaText.length / 1024).toFixed(1)}KB`);

    const initUri = /#EXT-X-MAP:URI="([^"]+)"/.exec(mediaText)?.[1];
    const firstSeg = mediaText.split('\n').filter(l => l && !l.startsWith('#'))[0];
    const ir = curlFetch(initUri);
    ok('init 200/206 ftyp', (ir.status === 200 || ir.status === 206) && ir.body.length >= 8 && ir.body.subarray(4, 8).toString('latin1') === 'ftyp', `status=${ir.status} magic=${ir.body.subarray(4, 8).toString('latin1')}`);
    const sr = curlFetch(firstSeg);
    ok('chunk1 200/206 styp', (sr.status === 200 || sr.status === 206) && sr.body.subarray(4, 8).toString('latin1') === 'styp', `status=${sr.status} magic=${sr.body.subarray(4, 8).toString('latin1')} bytes=${sr.body.length}`);
    // Range seek law (client-side seek → 206 + Content-Range)
    const rr = curlFetch(firstSeg, { range: 'bytes=0-1023' });
    ok('seek Range 206', rr.status === 206 && (rr.headers['content-range'] || '').startsWith('bytes 0-1023/') && rr.body.length === 1024, `status=${rr.status} cr=${rr.headers['content-range']}`);

    // audio variant chain (dub tracks are audio-first for the user's ask)
    const audioUri = (/#EXT-X-MEDIA:.*URI="([^"]+)"/.exec(masterText) || [])[1];
    if (audioUri) {
      const ar = curlFetch(audioUri);
      const at = ar.body.toString('utf8');
      ok('audio media playlist 200', ar.status === 200 && at.includes('#EXTINF') && at.includes('#EXT-X-MAP'));
    }

    // forged token must 403
    const bad = curlFetch(`${base}/dashbridge/master/` + 'eyJyIjoibm9wZSJ9.AAAAAAAA');
    ok('forged token 403', bad.status === 403, `status=${bad.status}`);
  }

  // ④ non-atlantic lanes untouched sanity: existing card classes still ship
  const others = im.cards.filter(c => !/Chione|Lyra/.test(c.title));
  ok('existing lanes still shipping', others.length >= 2, `others=${others.length}`);
  console.log('    other lanes: ' + others.map(c => c.title).join(' | '));
} finally {
  srv.kill('SIGTERM');
  await sleep(500);
  try { srv.kill('SIGKILL'); } catch { }
}

console.log(`\ntask495_e2e_local: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
