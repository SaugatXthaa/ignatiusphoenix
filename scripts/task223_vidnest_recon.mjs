// Task 223 A1 — vidnest edge recon from sandbox egress.
// Goal: map the full vidnest host surface (API hosts, edge hosts, CDN hosts)
// so we can find a prod-IP-reachable path for the direct-HLS leg.
import { gotScraping } from 'got-scraping';
import dns from 'node:dns/promises';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const AL = 21, EP = 1; // One Piece S1E1
const VIDNEST_ALPHABET = 'RB0fpH8ZEyVLkv7c2i6MAJ5u3IKFDxlS1NTsnGaqmXYdUrtzjwObCgQP94hoeW+/=';

function decodeVidnestPayload(str) {
  try {
    const table = new Uint8Array(256);
    for (let i = 0; i < VIDNEST_ALPHABET.length; i++) table[VIDNEST_ALPHABET.charCodeAt(i)] = i;
    const bytes = new Uint8Array(str.length);
    let n = 0;
    for (let a = 0; a < str.length; a += 4) {
      const l = table[str.charCodeAt(a)] ?? 64, u = table[str.charCodeAt(a + 1)] ?? 64;
      const d = table[str.charCodeAt(a + 2)] ?? 64, h = table[str.charCodeAt(a + 3)] ?? 64;
      bytes[n++] = l << 2 | u >> 4;
      if (d !== 64) bytes[n++] = (u & 15) << 4 | d >> 2;
      if (h !== 64) bytes[n++] = (d & 3) << 6 | h;
    }
    return JSON.parse(Buffer.from(bytes.subarray(0, n)).toString('utf-8'));
  } catch { return null; }
}

async function g(url, opts = {}) {
  try {
    return await gotScraping({
      url,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA, ...(opts.referer ? { Referer: opts.referer } : {}), ...(opts.origin ? { Origin: opts.origin } : {}) },
      throwHttpErrors: false,
      timeout: { request: opts.timeout || 15000 },
      ...(opts.method ? { method: opts.method } : {}),
    });
  } catch (e) { return { error: e.code || e.message, statusCode: 0 }; }
}

// ── 1. DNS sweep of candidate hosts ─────────────────────────────────────────
const candidates = [
  'vidnest.fun', 'www.vidnest.fun', 'new.vidnest.fun', 'old.vidnest.fun',
  'api.vidnest.fun', 'v2.vidnest.fun', 'edge.vidnest.fun', 'cdn.vidnest.fun',
  'hianime.vidnest.fun', 'player.vidnest.fun', 'stream.vidnest.fun',
];
console.log('=== DNS sweep ===');
for (const h of candidates) {
  try {
    const a = await dns.resolve4(h);
    console.log(`${h.padEnd(24)} A ${a.join(',')}`);
  } catch (e) { console.log(`${h.padEnd(24)} DNS ${e.code}`); }
}

// ── 2. Homepage + bundle recon: discover real API hosts / edge terms ────────
console.log('\n=== vidnest.fun homepage recon ===');
const home = await g('https://vidnest.fun/', { timeout: 15000 });
const homeBody = String(home.body || '');
console.log(`vidnest.fun → ${home.statusCode} len=${homeBody.length}`);
const hostRefs = [...new Set((homeBody.match(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/gi) || [])
  .map((u) => new URL(u).hostname)
  .filter((h) => /vidnest|megap|shiora|brot|edges/i.test(h)))];
console.log('host refs in homepage html:', hostRefs.join(', ') || '(none)');
const scripts = [...homeBody.matchAll(/src="([^"]+\.js[^"]*)"/g)].map((m) => m[1]);
console.log('scripts:', scripts.slice(0, 6).join(' | ') || '(none)');

for (const s of scripts.slice(0, 4)) {
  const u = s.startsWith('http') ? s : `https://vidnest.fun${s.startsWith('/') ? '' : '/'}${s}`;
  const b = await g(u, { referer: 'https://vidnest.fun/', timeout: 20000 });
  const body = String(b.body || '');
  if (b.statusCode !== 200 || body.length < 500) { console.log(`  ${u} → ${b.statusCode} len=${body.length}`); continue; }
  const apiHosts = [...new Set((body.match(/https?:\/\/[a-zA-Z0-9.-]+\/[a-zA-Z0-9/_.-]*/g) || [])
    .map((m) => m.split('/').slice(0, 3).join('/'))
    .filter((h) => /vidnest|edge|api/i.test(h)))];
  const edgeMentions = [...new Set((body.match(/["'`](\w*edge\w*)["'`]/gi) || []).map((m) => m.replace(/["'`]/g, '')))];
  console.log(`  ${u} → ${b.statusCode} len=${body.length}`);
  if (apiHosts.length) console.log(`    api-ish hosts: ${apiHosts.slice(0, 20).join(', ')}`);
  if (edgeMentions.length) console.log(`    edge tokens: ${edgeMentions.slice(0, 15).join(', ')}`);
  const hiani = body.match(/["'`](\/hianime[^"'`]{0,80})["'`]/g);
  if (hiani) console.log(`    hianime paths: ${[...new Set(hiani)].slice(0, 10).join(' ')}`);
}

// ── 3. Current-path live check (One Piece ep1 sub) ──────────────────────────
console.log('\n=== current path live check ===');
const api = `https://new.vidnest.fun/hianime/anime/${AL}/${EP}/sub`;
const r1 = await g(api, { referer: 'https://vidnest.fun/' });
console.log(`API ${api} → ${r1.statusCode} len=${String(r1.body || '').length}`);
if (r1.statusCode === 200) {
  const j = JSON.parse(String(r1.body));
  const decoded = j.encrypted ? decodeVidnestPayload(j.data || '') : j.data;
  const master = decoded?.sources?.[0]?.file || decoded?.sources?.[0]?.url;
  console.log(`decoded: sources=${decoded?.sources?.length} tracks=${decoded?.tracks?.length} master=${master}`);
  const r2 = await g(master, { referer: 'https://megaplay.buzz/' });
  console.log(`master ${master} → ${r2.statusCode} ${String(r2.body || '').slice(0, 60).replace(/\n/g, ' ')}`);
  // segment/edge hosts inside the master
  const inMaster = [...new Set((String(r2.body || '').match(/https?:\/\/[a-zA-Z0-9.-]+/g) || []).map((u) => u.replace('https://', '')))];
  console.log(`hosts inside master: ${inMaster.join(', ')}`);
} else {
  console.log('body head:', String(r1.body || '').slice(0, 200));
}

// ── 4. Headers A/B on the API (what gates it?) ──────────────────────────────
console.log('\n=== API header A/B ===');
for (const [label, opts] of [
  ['no-referer', {}],
  ['referer-self', { referer: 'https://vidnest.fun/' }],
  ['referer-new', { referer: 'https://new.vidnest.fun/' }],
  ['origin+referer', { referer: 'https://vidnest.fun/', origin: 'https://vidnest.fun' }],
]) {
  const r = await g(api, opts);
  const ok = r.statusCode === 200 && String(r.body || '').includes('"data"');
  console.log(`${label.padEnd(16)} → ${r.statusCode} data=${ok} len=${String(r.body || '').length}`);
}
