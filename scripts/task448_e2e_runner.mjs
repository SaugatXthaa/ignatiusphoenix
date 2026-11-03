// Task 448 E2E runner: boots the addon, verifies the full gotaku chain, exits.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:7331';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitHealth() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch { }
    await sleep(1000);
  }
  return false;
}
async function main() {
  const srv = spawn('node', ['src/index.js'], { cwd: '/home/z/my-project/phoenix-analysis', env: { ...process.env, PORT: '7331' }, stdio: ['ignore', 'ignore', 'ignore'], detached: false });
  try {
    if (!(await waitHealth())) { console.log('SERVER NEVER HEALTHY'); process.exit(1); }
    console.log('server healthy');

    // 1) raw rows
    const r1 = await (await fetch(`${BASE}/debug/source/gotaku?type=series&id=tmdb:1429:1:1`)).json();
    console.log('1) AoT S1E1 rows:', r1.count, '|', (r1.results || []).map((x) => x.meta?.title?.slice(0, 55)).join(' | '));

    // 2) extractor → card
    const gk = (await import('../phoenix-analysis/src/nuvio/gotaku.cjs')).default || (await import('../phoenix-analysis/src/nuvio/gotaku.cjs'));
    const { GotakuExtractor } = await import('/home/z/my-project/phoenix-analysis/src/extractor/GotakuExtractor.js');
    const ex = new GotakuExtractor(null, { info: () => { } });
    const embedUrl = new URL(r1.results[0].url);
    if (!ex.supports({}, embedUrl)) { console.log('extractor does NOT support embed url'); process.exit(1); }
    const cards = await ex.extractInternal({ hostUrl: new URL(BASE) }, embedUrl, {
      title: 'AoT S01E01', sourceId: 'gotaku', sourceLabel: 'Gotaku', _gotakuEpId: 'vt4s76', _gotakuType: 'hard_sub',
    });
    console.log('2) extractor cards:', cards.length, cards[0] ? cards[0].url.href.slice(0, 90) : '');
    if (!cards.length) process.exit(1);
    const cardUrl = cards[0].url.href;

    // 3) master route (x-forwarded-proto: http mirrors Render's https header
    // on the local http port — the route pins scheme from that header)
    const mres = await fetch(cardUrl, { headers: { 'x-forwarded-proto': 'http' } });
    const master = await mres.text();
    console.log('3) master route:', mres.status, '| variants:', (master.match(/gotaku\/hls\//g) || []).length, '| lines:', master.split('\n').length);

    // 4) variant route
    const vline = master.split('\n').map((l) => l.trim()).find((l) => l.startsWith('http') && l.includes('/gotaku/hls/'));
    const vres = await fetch(BASE + new URL(vline).pathname, { headers: { 'x-forwarded-proto': 'http' } });
    const variant = await vres.text();
    const segCount = (variant.match(/gotaku\/seg\//g) || []).length;
    console.log('4) variant route:', vres.status, '| segments rewritten:', segCount);
    if (!segCount) { console.log('NO SEGMENT REWRITES — dump:', variant.slice(0, 400)); process.exit(1); }

    // 5) segment route (Range)
    const sline = variant.split('\n').map((l) => l.trim()).find((l) => l.startsWith('http') && l.includes('/gotaku/seg/'));
    const sres = await fetch(BASE + new URL(sline).pathname, { headers: { Range: 'bytes=0-3999', 'x-forwarded-proto': 'http' } });
    const segBuf = Buffer.from(await sres.arrayBuffer());
    let hits = 0, n = 0;
    for (let i = 0; i + 188 <= segBuf.length; i += 188) { n++; if (segBuf[i] === 0x47) hits++; }
    console.log('5) segment route:', sres.status, '| content-range:', sres.headers.get('content-range'), '| bytes:', segBuf.length, '| TS sync:', `${hits}/${n}`, hits >= n - 1 ? '<<< CLEAN TS' : 'BROKEN');

    // 6) full segment
    const fres = await fetch(BASE + new URL(sline).pathname);
    const fullBuf = Buffer.from(await fres.arrayBuffer());
    let fh = 0, fn = 0;
    for (let i = 0; i + 188 <= Math.min(fullBuf.length, 40000); i += 188) { fn++; if (fullBuf[i] === 0x47) fh++; }
    console.log('6) full segment:', fres.status, '| bytes:', fullBuf.length, '| TS sync head:', `${fh}/${fn}`);

    // 7) unsigned payload rejected
    const bad = await fetch(`${BASE}/gotaku/hls/eyJhIjoxfQ.forged-sig`);
    console.log('7) forged payload:', bad.status, bad.status === 403 ? '<<< rejected' : 'NOT REJECTED!');

    // 8) OP absolute episode + honest-zero + Dub card (title sample)
    const r8 = await (await fetch(`${BASE}/debug/source/gotaku?type=series&id=tmdb:37854:21:1105`)).json();
    console.log('8) OP S21E1105 rows:', r8.count, (r8.results || []).map((x) => x.meta?.title?.slice(0, 60)).join(' | '));
    const r9 = await (await fetch(`${BASE}/debug/source/gotaku?type=series&id=tmdb:1429:2:1`)).json();
    console.log('9) AoT S2E1 rows:', r9.count, (r9.results || []).map((x) => x.meta?.title?.slice(0, 60)).join(' | '));
  } finally {
    try { srv.kill('SIGKILL'); } catch { }
    try { process.kill(-srv.pid, 'SIGKILL'); } catch { }
  }
  console.log('E2E COMPLETE');
  process.exit(0);
}
main().catch((e) => { console.error('E2E FAIL:', e); process.exit(1); });
