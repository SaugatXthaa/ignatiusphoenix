// Task 166: playability chain — replicate what a player does with the cards
// Dexter ships:
//   1. anime proxied master: GET our /proxy?url=<dexter master>&forceHls=1
//      → expect rewritten m3u8 (CORS headers, variants absolutized onto us)
//   2. follow one rewritten variant line back through /proxy → expect a
//      media playlist with segments (also absolutized)
//   3. movie direct 4K master (open CDN) → expect #EXTM3U, then Range on a
//      segment → 206 (native seek)
//   4. subtitle VTT through /proxy → expect WEBVTT body
// Server spawned in-process; killed at exit.
import { spawn } from 'node:child_process';

const PORT = 7166;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const server = spawn(process.execPath, ['src/index.js'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
server.stderr.on('data', d => { log += d; });
server.stdout.on('data', d => { log += d; });

const results = [];
const ok = (name, pass, detail) => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail || ''}`); };

async function waitBoot() {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`${BASE}/manifest.json`); if (r.ok) return; } catch {}
    await sleep(500);
  }
  throw new Error('boot timeout\n' + log.slice(-1500));
}

try {
  await waitBoot();

  // grab cards from the debug route (spaced + retried — dexter rate-limits bursts)
  async function grab(qs, need) {
    let best = null;
    for (let i = 0; i < 4; i++) {
      const j = await (await fetch(`${BASE}/debug/source/dexter?${qs}`)).json();
      if ((j.results || []).length) {
        if (!need || j.results.some(need)) return j;
        if (!best || j.results.length > best.results.length) best = j;
      }
      await sleep(8000);
    }
    return best || (await (await fetch(`${BASE}/debug/source/dexter?${qs}`)).json());
  }
  const anime = await grab('type=series&id=tt22248376:1:1');
  await sleep(8000);
  const movie = await grab('type=movie&id=tt1375666', s => s.meta?.height === 2160);
  const aCard = (anime.results || []).find(s => /DUB/i.test(s.meta?.title || '')) || (anime.results || [])[0];
  const mCard = (movie.results || []).find(s => s.meta?.height === 2160)
    || (movie.results || []).slice().sort((a, b) => (b.meta?.height || 0) - (a.meta?.height || 0))[0];
  ok('3-pre movie 4K tier present', Boolean(mCard) && mCard.meta?.height === 2160,
     `heights=${(movie.results || []).map(s => s.meta?.height).join(',')}`);

  // 1. anime master through our proxy
  if (aCard) {
    const proxyUrl = `${BASE}/proxy?url=${encodeURIComponent(aCard.url)}&forceHls=1`;
    const r = await fetch(proxyUrl);
    const body = await r.text();
    const acao = r.headers.get('access-control-allow-origin');
    const rewritten = (body.match(/https?:\/\/[^/\s]+\/proxy\?[^)\s]*/g) || []).length;
    const variants = (body.match(/#EXT-X-STREAM-INF/g) || []).length;
    ok('1 anime master via /proxy is m3u8', r.ok && body.includes('#EXTM3U'),
       `status=${r.status} len=${body.length} variants=${variants} rewrittenUrls=${rewritten} acao=${acao}`);
    ok('1a proxy response has CORS', Boolean(acao), `acao=${acao}`);

    // 2. follow one variant through the proxy
    const vLine = body.split('\n').find(l => l && !l.startsWith('#') && l.includes('/proxy?'));
    if (vLine) {
      const vr = await fetch(vLine.trim());
      const vBody = await vr.text();
      const segs = vBody.split('\n').filter(l => l && !l.startsWith('#')).length;
      ok('2 variant via proxy has media playlist + segments', vr.ok && vBody.includes('#EXTM3U') && segs > 0,
         `status=${vr.status} segs=${segs} first=${(vBody.split('\n').find(l => l && !l.startsWith('#')) || '').slice(0, 70)}`);
    } else {
      ok('2 variant line found (absolute /proxy)', false, 'no rewritten variant line in master');
    }
  } else ok('1 anime card present', false);

  // 3. movie 4K direct master + Range seek
  if (mCard) {
    const r = await fetch(mCard.url);
    const body = await r.text();
    const seg = (body.split('\n').find(l => l && !l.startsWith('#')) || '').trim();
    ok('3 movie 4K direct master is m3u8', r.ok && body.includes('#EXTM3U'),
       `status=${r.status} segs=${(body.split('\n').filter(l => l && !l.startsWith('#')).length)}`);
    if (seg) {
      const rr = await fetch(seg, { headers: { Range: 'bytes=0-65535' } });
      ok('3a movie 4K segment Range → 206', rr.status === 206,
         `status=${rr.status} len=${(await rr.arrayBuffer()).byteLength} cr=${rr.headers.get('content-range')}`);
    }
  } else ok('3 movie 4K card present', false);

  // 4. subtitle VTT through proxy (local hostUrl is https:// but the local
  // server is plain HTTP — prod Render terminates TLS; rewrite for the test)
  const anySub = (movie.results || []).flatMap(s => s.meta?.subtitles || [])[0];
  if (anySub) {
    const u = (anySub.url.startsWith('http') ? anySub.url : `${BASE}${anySub.url}`)
      .replace('https://127.0.0.1:7166', 'http://127.0.0.1:7166');
    const r = await fetch(u);
    const body = await r.text();
    ok('4 subtitle VTT via proxy is WEBVTT', r.ok && body.includes('WEBVTT'),
       `status=${r.status} len=${body.length} head=${body.slice(0, 40).replace(/\n/g, ' ')}`);
  } else ok('4 subtitle present', false);
} catch (e) {
  ok('HARNESS', false, e.message);
} finally {
  server.kill('SIGKILL');
  await sleep(300);
}
process.exit(results.includes(false) ? 1 : 0);
