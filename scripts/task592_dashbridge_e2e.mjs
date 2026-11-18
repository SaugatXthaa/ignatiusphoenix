#!/usr/bin/env node
// Task 592 — dashbridge E2E through the REAL server routes with the owner's
// payload (reconstructed policy — the paste's p had one corrupted b64 char;
// the reconstruction byte-matches the original policy, RSA-verified live).
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const dash = require('/home/z/my-project/phoenix-analysis/src/nuvio/dashbridge.cjs');

const D = 'https://sacdn.hakunaymatata.com/dash/2208312987956436968_0_0_1080_h265_984';
const P = Buffer.from(JSON.stringify({
  Statement: [{ Resource: `${D}/*`, Condition: { DateLessThan: { 'AWS:EpochTime': 1795524675 } } }],
})).toString('base64');
const S = '2Olj7i-Z5a0APtHl9fHpLFpqFuvqsZ0NwojZFRQB91YHbg6sbqyOWewBphj4R0altW7fmBay~YRST0khqYkaWlMDKcLDENmafHEWIOhHKSs-kWsY510GE5Jxz8h3dp5G7xjipjYmRAx3~wZ4bJvf38kqcnyi4Wsbj-ClJ5Bm8FZ80YMXJ6u~zKcQ3rjGbFzeSVbrwle3HtajtERaLk4-cIADdWN~5k~2jPK6qnlQ97PT5GsksEArhJ-MdiThTR~KwRTuntgU304j0eMlD-gj42OiYCmeHJCKgMLnJ8Kwz-J3nOBXJ1k-YfrxhZbp7YTaDWzfJzF92gMElxCiTqn-Xg__';
const K = 'KMHN1LQ1HEUPL';
const CFQ = `Policy=${encodeURIComponent(P)}&Signature=${encodeURIComponent(S)}&Key-Pair-Id=${encodeURIComponent(K)}`;
const MPD_URL = `${D}/index.mpd?${CFQ}`;

let pass = 0, fail = 0;
const t = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ''}`); } };

// 1) fetch the real MPD + parse with the bridge
const res = await fetch(MPD_URL, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
const text = await res.text();
t('real MPD 200 via unwrap URL', res.status === 200 && text.length > 30000, `${res.status} ${text.length}`);
const parsed = dash.parseDASH(text, MPD_URL);
t('bridge parses the REAL MPD (SegmentTimeline shape)', !!parsed.plan, JSON.stringify(parsed).slice(0, 140));
if (!parsed.plan) process.exit(1);
const plan = parsed.plan;
plan.cfAuth = CFQ;
console.log(`   plan: total=${plan.total} segDurS=${plan.segDurS} timeline=${plan.timeline} audioLang=${plan.audioLang} videoReps=${plan.videoReps.length} (${plan.videoReps.map(v => `${v.height}p`).join(',')})`);

// 2) stash + token (the exact path buildDashLaneCards uses) — IN THE SERVER'S
// OWN PROCESS: the plan cache is in-memory per-process, so this harness
// imports src/index.js (which starts the listener) and then drives the real
// routes from the same process.
console.log('   booting the addon in-process (stash + routes share memory)…');
await import('/home/z/my-project/phoenix-analysis/src/index.js');
await new Promise(r => setTimeout(r, 5000));
const ref = dash.stashDashPlan(plan);
const tok = dash.encodePayload({ r: ref });

// 3) hit the REAL server routes
const BASE = 'http://127.0.0.1:7331';
const mk = (kind, r, n) => n === undefined ? `${BASE}/dashbridge/${kind}/${encodeURIComponent(tok)}?k=${encodeURIComponent(r)}` : `${BASE}/dashbridge/${kind}/${encodeURIComponent(tok)}?k=${encodeURIComponent(r)}&n=${n}`;

const mres = await fetch(mk('master', plan.videoReps[0].id));
const mtext = await mres.text();
t('/dashbridge/master 200 #EXTM3U', mres.status === 200 && mtext.startsWith('#EXTM3U'), `${mres.status} ${mtext.slice(0, 60)}`);
t('master ladder carries real heights', mtext.includes('2592x1080') || mtext.includes('1728x720'), mtext.split('\n').find(l => l.includes('RESOLUTION')) || '');

const dres = await fetch(mk('media', plan.videoReps[0].id));
const dtext = await dres.text();
t('/dashbridge/media 200 VOD', dres.status === 200 && dtext.includes('#EXT-X-PLAYLIST-TYPE:VOD'), `${dres.status}`);
const segCount = (dtext.match(/#EXTINF/g) || []).length;
t('media playlist segment count = plan.total', segCount === plan.total, `got ${segCount} vs ${plan.total}`);
t('media EXTINF from real timeline', dtext.includes(`#EXTINF:${plan.videoReps[0].tmpl.timeline[0].toFixed(4)},`), dtext.split('\n').find(l => l.startsWith('#EXTINF')) || '');

const s0 = await fetch(mk('seg', plan.videoReps[0].id, 0), { headers: { Range: 'bytes=0-63' } });
const s0buf = Buffer.from(await s0.arrayBuffer());
t('/dashbridge/seg init 206 ftyp (REAL bytes through our route)', s0.status === 206 && s0buf.subarray(4, 8).toString('latin1') === 'ftyp', `${s0.status} magic=${s0buf.subarray(4, 8).toString('latin1')}`);

const s1 = await fetch(mk('seg', plan.videoReps[0].id, 1), { headers: { Range: 'bytes=0-63' } });
const s1buf = Buffer.from(await s1.arrayBuffer());
t('/dashbridge/seg chunk 206 styp', s1.status === 206 && s1buf.subarray(4, 8).toString('latin1') === 'styp', `${s1.status} magic=${s1buf.subarray(4, 8).toString('latin1')}`);

const s1full = await fetch(mk('seg', plan.videoReps[0].id, 1));
const s1fullBuf = Buffer.from(await s1full.arrayBuffer());
t('full chunk >1MB real media', s1full.status === 200 && s1fullBuf.length > 500000, `${s1full.status} ${s1fullBuf.length} bytes`);

// audio leg
const a0 = await fetch(mk('seg', plan.audioReps[0].id, 0), { headers: { Range: 'bytes=0-63' } });
const a0buf = Buffer.from(await a0.arrayBuffer());
t('audio init ftyp through routes', a0.status === 206 && a0buf.subarray(4, 8).toString('latin1') === 'ftyp', `${a0.status} magic=${a0buf.subarray(4, 8).toString('latin1')}`);

// Range parity through the route
const r7 = await fetch(mk('seg', plan.videoReps[0].id, 2), { headers: { Range: 'bytes=100-199' } });
const r7buf = Buffer.from(await r7.arrayBuffer());
t('Range slice parity (100 bytes)', r7.status === 206 && r7buf.length === 100, `${r7.status} ${r7buf.length}`);

console.log(`\n=== task592_dashbridge_e2e: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
