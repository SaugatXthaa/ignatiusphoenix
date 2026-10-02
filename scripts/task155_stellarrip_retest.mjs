// Task 155 — StellarRip (stellar.rip) full re-test before a re-add decision.
// User: "Also try for stellarrip with all streams servers properly if works
// then only add."
//
// v2: sandbox node-fetch is CF-challenged (TLS fingerprint class, Task 38
// precedent) while curl passes — all stellar.rip traffic now goes through a
// got-scraping-primary + curl-fallback fetch shim; the recovered provider
// module runs UNMODIFIED on top of the shim (task84_stellar_relay_e2e.mjs
// pattern, minus the relay — Task 84 proved the PoW session is IP-bound).

import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRAPER = '/home/z/my-project/scripts/stellarrip_test/stellarrip.cjs';
const { getRequestToken, getStreamToken, probeMasterPlaylist, SERVERS, resolveSource } =
  await import(SCRAPER);

const STELLAR_RIP = 'https://stellar.rip';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const RESULTS_PATH = path.join(__dirname, 'task155_retest_results.json');

const TITLES = [
  { label: 'Inception', mediaId: 27205, mediaType: 'movie', tvSlug: '' },
  { label: 'Dune Part Two', mediaId: 693134, mediaType: 'movie', tvSlug: '' },
  { label: 'Breaking Bad S1E1', mediaId: 1396, mediaType: 'tv', tvSlug: '1-1' },
];

const results = { startedAt: new Date().toISOString(), egress: null, liveness: {}, catalog: {}, titles: {}, verdict: null };

// --------------------------------------------------------------------------
// Transport: got-scraping primary, curl fallback (both pass CF where undici
// is challenged). Returns a real Response so the provider's fetch-shaped code
// (r.ok / r.status / r.headers.getSetCookie() / r.text() / r.body.cancel())
// behaves identically.
// --------------------------------------------------------------------------
const { gotScraping } = await import('got-scraping');
const REAL_FETCH = global.fetch; // captured BEFORE the override (no recursion)

function curlFetch(url, { method = 'GET', headers = {}, body = null, timeout = 25000 } = {}) {
  // measured: curl + full Chrome UA = CF 403 (fingerprint mismatch); short UA = 200
  const args = ['-sS', '--compressed', '-D', '-', '-o', '-', '-X', method,
    '--max-time', String(Math.ceil(timeout / 1000)), '-A', 'Mozilla/5.0', url];
  for (const [k, v] of Object.entries(headers)) { if (!['user-agent'].includes(k.toLowerCase())) args.push('-H', `${k}: ${v}`); }
  if (body) args.push('--data-binary', body);
  const out = execFileSync('curl', args, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: timeout + 5000 });
  const sep = out.indexOf('\r\n\r\n');
  const headText = out.subarray(0, sep < 0 ? 0 : sep).toString('utf8');
  const buf = out.subarray(sep < 0 ? 0 : sep + 4);
  const headLines = headText.split('\r\n');
  const status = parseInt(headLines[0]?.split(' ')[1], 10) || 0;
  const pairs = [];
  for (const line of headLines.slice(1)) {
    const idx = line.indexOf(':');
    if (idx > 0) pairs.push([line.slice(0, idx).trim().toLowerCase(), line.slice(idx + 1).trim()]);
  }
  return { status, pairs, buf };
}

async function shimFetch(url, opts = {}) {
  const u = String(url);
  const method = (opts.method || 'GET').toUpperCase();
  const hdrs = { ...(opts.headers || {}) };
  const body = opts.body != null ? String(opts.body) : null;
  const isStellar = u.includes('stellar.rip');
  if (!isStellar) return REAL_FETCH(u, opts); // CDN hosts keep the plain path

  // got-scraping primary — measured: its GENERATED header set passes CF; the
  // hardcoded Chrome-131 UA string does not (fingerprint mismatch 403).
  try {
    const gsHeaders = { ...hdrs };
    delete gsHeaders['User-Agent']; delete gsHeaders['user-agent'];
    const r = await gotScraping({
      url: u, method, headers: gsHeaders, body: body || undefined,
      headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: [{ name: 'desktop' }] },
      http2: method === 'GET', throwHttpErrors: false, timeout: { request: 25000 },
      responseType: 'text',
    });
    const pairs = [];
    for (const [k, v] of Object.entries(r.headers)) {
      if (Array.isArray(v)) v.forEach(x => pairs.push([k.toLowerCase(), String(x)]));
      else pairs.push([k.toLowerCase(), String(v)]);
    }
    const looksChallenged = r.statusCode === 403 && /just a moment|challenge/i.test(String(r.body).slice(0, 600));
    if (!looksChallenged) {
      const resp = new Response(r.body, { status: r.statusCode, headers: pairs });
      return resp;
    }
    console.log('[shim] got-scraping CF-challenged → curl fallback for', u.slice(0, 80));
  } catch (e) {
    console.log('[shim] got-scraping error → curl fallback:', (e?.message || String(e)).slice(0, 120));
  }
  // curl fallback
  const c = curlFetch(u, { method, headers: hdrs, body, timeout: 25000 });
  return new Response(c.buf, { status: c.status, headers: c.pairs });
}
global.fetch = shimFetch;

// plain-text fetch helper for non-stellar hosts (CDN probes)
async function jf(url, opts = {}) {
  const r = await REAL_FETCH(url, { ...opts, signal: AbortSignal.timeout(opts.timeout || 12000) });
  const text = await r.text();
  return { status: r.status, text, headers: r.headers };
}
// stellar-host fetch helper (through the shim, no signal duplication)
async function jfGS(url, opts = {}) {
  const r = await shimFetch(url, opts);
  const text = await r.text();
  return { status: r.status, text, headers: r.headers };
}

// --------------------------------------------------------------------------
try {
  const r = await jf('https://api.ipify.org?format=json', { timeout: 8000 });
  results.egress = JSON.parse(r.text).ip;
} catch { results.egress = 'unknown'; }
console.log(`[155] sandbox egress IP: ${results.egress}`);

// --------------------------------------------------------------------------
// Phase 1: liveness (through the shim)
// --------------------------------------------------------------------------
async function liveness() {
  const out = {};
  try {
    const r = await jfGS(STELLAR_RIP + '/en/watch/embed/movie/27205', { headers: { 'User-Agent': UA }, timeout: 15000 });
    out.embed = { status: r.status, bytes: r.text.length, isChallenge: /just a moment/i.test(r.text.slice(0, 600)) };
    const chunks = [...new Set([...r.text.matchAll(/\/_next\/static\/[^"']+\.js/g)].map(m => m[0]))];
    out.chunks = chunks.length;
    out._chunks = chunks;
  } catch (e) { out.embed = { error: e?.message || String(e) }; out._chunks = []; }
  console.log('[155] embed:', JSON.stringify({ ...out.embed, _chunks: undefined }));
  try {
    const t0 = Date.now();
    const r = await jfGS(`${STELLAR_RIP}/api/request-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Origin': STELLAR_RIP, 'Referer': STELLAR_RIP + '/en/watch/embed/movie/27205', 'User-Agent': UA },
      body: JSON.stringify({ path: '/watch/embed/movie/27205', embedPlayback: true }),
      timeout: 15000,
    });
    let tok;
    try { tok = JSON.parse(r.text)?.token ? 'TOKEN_PRESENT' : 'NO_TOKEN: ' + r.text.slice(0, 120); }
    catch { tok = 'NON_JSON: ' + r.text.slice(0, 120); }
    out.requestToken = { status: r.status, ms: Date.now() - t0, tok };
  } catch (e) { out.requestToken = { error: e?.message || String(e) }; }
  console.log('[155] request-token:', JSON.stringify(out.requestToken));
  return out;
}

// --------------------------------------------------------------------------
// Phase 2: catalog re-RE from current bundles
// --------------------------------------------------------------------------
async function catalogRE(chunks) {
  const found = new Map();
  let scanned = 0;
  for (const c of chunks.slice(0, 40)) {
    let body;
    try {
      const r = await jfGS(STELLAR_RIP + c, { headers: { 'User-Agent': UA }, timeout: 12000 });
      if (r.status !== 200) continue;
      body = r.text; scanned++;
    } catch { continue; }
    if (!/Spica|Sirius|encrypt|playback/i.test(body)) continue;
    for (const m of body.matchAll(/"(s\d{1,2})"[^{}]{0,400}?"name"\s*:\s*"([A-Za-z]+)"/g)) {
      if (!found.has(m[1])) found.set(m[1], { name: m[2] });
    }
    for (const m of body.matchAll(/id['"]?\s*:\s*['"](s\d{1,2})['"][^{}]{0,300}?name['"]?\s*:\s*['"]([A-Za-z]+)['"]/g)) {
      if (!found.has(m[1])) found.set(m[1], { name: m[2] });
    }
    for (const m of body.matchAll(/name['"]?\s*:\s*['"]([A-Za-z]+)['"][^{}]{0,120}?['"](s\d{1,2})['"]/g)) {
      if (!found.has(m[2])) found.set(m[2], { name: m[1] });
    }
    if (found.size >= 18) break;
  }
  const bundled = new Set(SERVERS.map(s => s.id));
  const foundIds = new Set([...found.keys()]);
  const catalog = {
    chunksScanned: scanned,
    serversFound: [...found.entries()].map(([id, v]) => ({ id, ...v })),
    matchesBundled18: bundled.size === foundIds.size && [...bundled].every(id => foundIds.has(id)),
    missingFromSite: [...bundled].filter(id => !foundIds.has(id)),
    extraOnSite: [...foundIds].filter(id => !bundled.has(id)),
  };
  console.log('[155] catalog:', JSON.stringify({ ...catalog, serversFound: catalog.serversFound.length }, null, 2));
  return catalog;
}

// --------------------------------------------------------------------------
// Phase 3: dead-sources (inline — not exported by the recovered module)
// --------------------------------------------------------------------------
async function fetchDeadSources(mediaId, mediaType, tvSlug, cookieJar, embedPath) {
  try {
    const q = `mediaId=${encodeURIComponent(mediaId)}&mediaType=${encodeURIComponent(mediaType)}&tv_slug=${encodeURIComponent(tvSlug || '')}`;
    const r = await jfGS(`${STELLAR_RIP}/api/dead-sources?${q}`, {
      headers: { 'User-Agent': UA, Referer: STELLAR_RIP + embedPath, ...(cookieJar && { Cookie: cookieJar }) }, timeout: 10000,
    });
    if (r.status !== 200) return new Set();
    const j = JSON.parse(r.text);
    return new Set(Array.isArray(j.deadSources) ? j.deadSources : []);
  } catch { return new Set(); }
}

// --------------------------------------------------------------------------
// Phase 4: deep playability — master → variant → segment magic bytes
// --------------------------------------------------------------------------
function magicOf(buf) {
  if (buf.length < 16) return 'too-short';
  const head = buf.subarray(0, 4096);
  if (head.indexOf('#EXTM3U') === 0) return 'm3u8';
  if (head.indexOf('#EXTM3U') > 0 && head.indexOf('#EXTINF') > 0) return 'm3u8-media';
  if (head[0] === 0x47 && head[188] === 0x47) return 'mpegts';
  if (head.subarray(4, 8).toString('latin1') === 'ftyp') return 'fmp4';
  if (head.subarray(0, 4).toString('hex') === '1a45dfa3') return 'ebml';
  for (let i = 0; i < Math.min(1024, buf.length - 188); i++) {
    if (buf[i] === 0x47 && buf[i + 188] === 0x47) return `mpegts@${i}`;
  }
  return 'unknown:' + head.subarray(0, 16).toString('hex');
}

async function playprobe(streamUrl, embedPath) {
  const out = { master: null, variant: null, segment: null, verdict: 'unknown' };
  const headers = { 'User-Agent': UA, Referer: STELLAR_RIP + embedPath, Origin: STELLAR_RIP };
  try {
    const m = await probeMasterPlaylist(streamUrl, embedPath);
    out.master = m ? { quality: m.quality, variants: m.variants } : 'unreachable-or-not-m3u8';
    if (!m) { out.verdict = 'master-failed'; return out; }

    const mres = await jf(streamUrl, { headers, timeout: 10000 });
    const lines = mres.text.split('\n');
    let best = null, bestBw = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
        const bw = +(lines[i].match(/BANDWIDTH=(\d+)/)?.[1] || 0);
        const uri = lines[i + 1]?.trim();
        if (uri && !uri.startsWith('#') && bw > bestBw) { bestBw = bw; best = uri; }
      }
    }
    if (!best) { out.verdict = 'no-variant-uri'; return out; }
    const varUrl = best.startsWith('http') ? best : new URL(best, streamUrl).href;
    const vres = await jf(varUrl, { headers, timeout: 10000 });
    out.variant = { status: vres.status, extm3u: vres.text.startsWith('#EXTM3U'), segs: (vres.text.match(/^#EXTINF/gm) || []).length };
    if (!vres.text.startsWith('#EXTM3U')) { out.verdict = 'variant-not-m3u8'; return out; }

    const segLine = vres.text.split('\n').find(l => l.trim() && !l.startsWith('#'));
    if (!segLine) { out.verdict = 'no-segments'; return out; }
    const segUrl = segLine.trim().startsWith('http') ? segLine.trim() : new URL(segLine.trim(), varUrl).href;
    const r = await fetch(segUrl, { headers: { ...headers, Range: 'bytes=0-131071' }, signal: AbortSignal.timeout(12000) });
    const buf = Buffer.from(await r.arrayBuffer());
    out.segment = { status: r.status, bytes: buf.length, ct: r.headers.get('content-type') || undefined, magic: magicOf(buf) };
    out.verdict = ['mpegts', 'fmp4', 'ebml', 'm3u8-media'].some(k => out.segment.magic.startsWith(k)) ? 'PLAYABLE' : 'segment-magic-unknown';
    return out;
  } catch (e) {
    out.verdict = 'probe-error: ' + (e?.message || String(e));
    return out;
  }
}

// --------------------------------------------------------------------------
// Phase 5: full 18-server sweep for one title
// --------------------------------------------------------------------------
async function sweepTitle(t) {
  const rec = { auth: {}, servers: {}, hits: 0, playable: 0, notes: [] };
  let streamToken;
  let auth;
  try {
    const t0 = Date.now();
    auth = await getRequestToken(String(t.mediaId), t.mediaType, t.mediaType === 'tv' ? 1 : null, t.mediaType === 'tv' ? 1 : null);
    rec.auth.requestToken = `ok @${Date.now() - t0}ms`;
  } catch (e) { rec.auth.requestToken = 'FAILED: ' + (e?.message || String(e)); rec.notes.push('auth failed — aborting title'); return rec; }
  try {
    const t0 = Date.now();
    streamToken = await getStreamToken(t.mediaId, t.mediaType, t.tvSlug, auth.token, auth.cookieJar, auth.embedPath);
    rec.auth.streamToken = `ok @${Date.now() - t0}ms (PoW solved)`;
  } catch (e) { rec.auth.streamToken = 'FAILED: ' + (e?.message || String(e)); rec.notes.push('PoW chain failed — aborting title'); return rec; }

  const dead = await fetchDeadSources(t.mediaId, t.mediaType, t.tvSlug, auth.cookieJar, auth.embedPath);
  rec.auth.deadSources = [...dead];
  console.log(`[155] ${t.label}: auth ok, dead=[${[...dead].join(',') || 'none'}]`);

  const servers = SERVERS.filter(s => !dead.has(s.id));
  const BATCH = 6, GAP_MS = 3500;
  for (let i = 0; i < servers.length; i += BATCH) {
    if (i > 0) await new Promise(r => setTimeout(r, GAP_MS));
    const batch = servers.slice(i, i + BATCH);
    console.log(`[155] ${t.label}: encrypt batch ${i / BATCH + 1} [${batch.map(s => s.name).join(', ')}]`);
    const settled = await Promise.allSettled(batch.map(async srv => {
      const r = await resolveSource(t.mediaId, t.mediaType, t.tvSlug, auth.token, streamToken, srv.id, auth.embedPath, auth.cookieJar);
      return { srv, r };
    }));
    const hits = [];
    for (const s of settled) {
      if (s.status !== 'fulfilled') { continue; }
      const { srv, r } = s.value;
      rec.servers[srv.id] = r?.streamUrl ? 'hit' : (r?.retryAfter ? `429(ra=${r.retryAfter})` : 'empty');
      if (r?.streamUrl) hits.push({ srv, streamUrl: r.streamUrl });
    }
    for (const h of hits) {
      rec.hits++;
      const probe = await probeMasterPlaylist(h.streamUrl, auth.embedPath);
      const deep = await playprobe(h.streamUrl, auth.embedPath);
      rec.servers[h.srv.id] = `hit q=${probe ? probe.quality : '?'} verdict=${deep.verdict}`;
      if (deep.verdict === 'PLAYABLE') rec.playable++;
      console.log(`[155]   ${t.label} ${h.srv.name}: q=${probe ? probe.quality : '?'} deep=${deep.verdict}`);
      await new Promise(r => setTimeout(r, 400));
    }
  }
  return rec;
}

// --------------------------------------------------------------------------
// Main
// --------------------------------------------------------------------------
results.liveness = await liveness();
results.catalog = await catalogRE(results.liveness._chunks || []);

for (const t of TITLES) {
  console.log(`\n===== TITLE: ${t.label} =====`);
  results.titles[t.label] = await sweepTitle(t);
  console.log(`[155] ${t.label} summary: hits=${results.titles[t.label].hits} playable=${results.titles[t.label].playable}`);
}

const totalHits = Object.values(results.titles).reduce((a, r) => a + r.hits, 0);
const totalPlayable = Object.values(results.titles).reduce((a, r) => a + r.playable, 0);
results.verdict = totalPlayable > 0
  ? `DELIVERS: ${totalHits} hits / ${totalPlayable} playable across ${TITLES.length} titles`
  : (totalHits > 0 ? `HITS_BUT_NOT_PLAYABLE: ${totalHits} hits, 0 playable` : 'DARK: zero hits across all titles');

if (totalPlayable === 0) {
  console.log('\n[155] Round 1 fully dark — waiting 150s for a flap window, then one more pass on Inception…');
  await new Promise(r => setTimeout(r, 150000));
  results.round2 = { label: 'Inception (retry)', ...(await sweepTitle(TITLES[0])) };
  if (results.round2.playable > 0) results.verdict = `DELIVERS-IN-ROUND2: ${results.round2.hits} hits / ${results.round2.playable} playable`;
  else if (results.round2.hits > 0) results.verdict = `HITS_BUT_NOT_PLAYABLE(round2): ${results.round2.hits} hits, 0 playable`;
}

results.finishedAt = new Date().toISOString();
fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));
console.log(`\n[155] VERDICT: ${results.verdict}`);
console.log(`[155] evidence → ${RESULTS_PATH}`);
