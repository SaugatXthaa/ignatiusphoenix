// Task 416c — prod e2e verify on live 1.9.208:
// measures sizes+bitrates coverage on /stream (cold → warm accumulation),
// both channels (~Mbps bitrate, 💾 size), real vs est, plus the vidy egress note.
import { writeFileSync } from 'node:fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const H = { Origin: BASE, Referer: `${BASE}/status` };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function analyze(json, label) {
  const streams = json.streams || [];
  const n = streams.length;
  let withSize = 0, withBitrate = 0, both = 0, est = 0, realBytes = 0, hls = 0, neither = 0;
  const samples = [];
  for (const s of streams) {
    const text = `${s.title || ''} ${s.description || ''}`;
    const hasSize = /💾/.test(text) || /\d+(\.\d+)?\s*[GM]B/i.test(text);
    const hasBr = /Mbps/i.test(text) || /\d+\s*kbps/i.test(text);
    if (hasSize) withSize++;
    if (hasBr) withBitrate++;
    if (hasSize && hasBr) both++;
    if (hasSize && !hasBr && !/est\)/.test(text)) neither++; // size w/o bitrate and not est-marked
    if (/est\)/.test(text)) est++;
    if (/\d+(\.\d+)?\s*[GM]B(?!i)/i.test(text.replace(/~\s*/g, '')) && !/~\s*\d/.test(text.match(/💾[^·]*(?=[·]|$)/)?.[0] || '')) realBytes++;
    if (/HLS/i.test(text)) hls++;
    if ((hasSize || hasBr) && samples.length < 8) samples.push((s.description || s.title || '').replace(/\n/g, ' | ').slice(0, 110));
  }
  console.log(`\n=== ${label}: ${n} cards ===`);
  console.log(`size(💾/GB): ${withSize}  bitrate(Mbps): ${withBitrate}  BOTH: ${both}  est-marked: ${est}  HLS-labeled: ${hls}`);
  console.log(`coverage both/n: ${n ? (100 * both / n).toFixed(1) : 0}%`);
  for (const s of samples) console.log(`  · ${s}`);
  return { label, n, withSize, withBitrate, both, est, hls, samples };
}

const results = { when: new Date().toISOString(), base: BASE, checks: [] };

// 1. Movie: Inception tt1375666 — cold then warm (probes accumulate in bg)
let r = await fetch(`${BASE}/stream/movie/tt1375666.json`, { headers: H });
const cold = await r.json();
results.checks.push(analyze(cold, 'Inception COLD (1st open)'));
await sleep(25000); // let the bg size-seeker finish its probes
r = await fetch(`${BASE}/stream/movie/tt1375666.json`, { headers: H });
const warm = await r.json();
results.checks.push(analyze(warm, 'Inception WARM (2nd open, +25s)'));
results.inceptionAccumulation = {
  coldBoth: results.checks[0].both, warmBoth: results.checks[1].both,
  coldN: results.checks[0].n, warmN: results.checks[1].n,
};

// 2. Series: Squid Game S1E1 (episode-runtime branch)
r = await fetch(`${BASE}/stream/series/tmdb%3A93405%3A1%3A1.json`, { headers: H });
const sg = await r.json();
results.checks.push(analyze(sg, 'Squid Game S1E1 (episode runtime)'));

// 3. vidy egress note shape (honesty check — direct vs proxy wording)
r = await fetch(`${BASE}/api/status`, { headers: H });
const st = await r.json();
const P = Array.isArray(st.providers) ? st.providers : Object.values(st.providers);
const vidy = P.find(p => p.id === 'vidy');
const asiantv = P.find(p => p.id === 'asiantv');
const note = vidy?.statusNote || '';
results.vidy = {
  status: vidy?.status, noteHead: note.slice(0, 120),
  namesProxy: /proxy egress \(/.test(note), namesDirectNetwork: /refuses this server's network/.test(note),
  titlesTested: vidy?.titlesTested, titlesDelivered: vidy?.titlesDelivered,
};
results.asiantv = { status: asiantv?.status, streams: asiantv?.totalStreamsFound, tt: asiantv?.titlesTested, td: asiantv?.titlesDelivered };
console.log(`\n=== vidy row ===`);
console.log(JSON.stringify(results.vidy, null, 1));
console.log(`=== asiantv row ===`);
console.log(JSON.stringify(results.asiantv));

results.version = st.version;
results.sweepCount = st.sweepCount;
console.log(`\nprod version: ${st.version}  sweepCount: ${st.sweepCount}`);

writeFileSync('/tmp/task416c_prod_verify.json', JSON.stringify(results, null, 1));
console.log('\nsaved /tmp/task416c_prod_verify.json');
