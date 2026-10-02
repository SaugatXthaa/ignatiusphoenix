// Task 155i — StellarRip bounded recovery watcher.
// Every ~10 min (4 cycles): full auth chain → if playback-init recovers
// (200 + PoW), run the FULL server sweep + playprobes. If ≥1 PLAYABLE hit,
// write VERDICT=DELIVERS so the re-add can proceed; otherwise records the
// outages for the final report.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRAPER = '/home/z/my-project/scripts/stellarrip_test/stellarrip.cjs';
const { getRequestToken, getStreamToken, probeMasterPlaylist, SERVERS, resolveSource } = await import(SCRAPER);

const STELLAR_RIP = 'https://stellar.rip';
const UA = 'Mozilla/5.0';
const OUT = path.join(__dirname, 'task155_watch.json');
const CYCLES = 4, GAP_MS = 10 * 60 * 1000;
const TITLES = [
  { label: 'Inception', mediaId: 27205, mediaType: 'movie', tvSlug: '' },
  { label: 'Dune2', mediaId: 693134, mediaType: 'movie', tvSlug: '' },
];

// curl-only transport (measured deterministic path: short UA passes CF; the
// got-scraping generated-UA set trips the site's strict origin validation)
function curlResp(url, { method = 'GET', headers = {}, body = null, timeout = 25000 } = {}) {
  const args = ['-sS', '--compressed', '-D', '-', '-o', '-', '-X', method,
    '--max-time', String(Math.ceil(timeout / 1000)), '-A', UA, url];
  for (const [k, v] of Object.entries(headers)) { if (k.toLowerCase() !== 'user-agent') args.push('-H', `${k}: ${v}`); }
  if (body) args.push('--data-binary', body);
  const out = execFileSync('curl', args, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: timeout + 5000 });
  const sep = out.indexOf('\r\n\r\n');
  const headText = out.subarray(0, sep < 0 ? 0 : sep).toString('utf8');
  const buf = out.subarray(sep < 0 ? 0 : sep + 4);
  const headLines = headText.split('\r\n');
  const status = parseInt(headLines[0]?.split(' ')[1], 10) || 0;
  const pairs = [];
  for (const line of headLines.slice(1)) {
    const i = line.indexOf(':');
    if (i > 0) pairs.push([line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim()]);
  }
  return new Response(buf, { status, headers: pairs });
}
global.fetch = (u, o = {}) => String(u).includes('stellar.rip') ? curlResp(u, o) : fetch(u, o);

function magicOf(buf) {
  if (buf.length < 16) return 'too-short';
  const h = buf.subarray(0, 4096);
  if (h.indexOf('#EXTM3U') === 0) return 'm3u8';
  if (h[0] === 0x47 && h[188] === 0x47) return 'mpegts';
  if (h.subarray(4, 8).toString('latin1') === 'ftyp') return 'fmp4';
  if (h.subarray(0, 4).toString('hex') === '1a45dfa3') return 'ebml';
  for (let i = 0; i < Math.min(1024, buf.length - 188); i++) if (buf[i] === 0x47 && buf[i + 188] === 0x47) return 'mpegts@' + i;
  return 'unknown';
}

async function playprobe(streamUrl, embedPath) {
  const headers = { 'User-Agent': UA, Referer: STELLAR_RIP + embedPath, Origin: STELLAR_RIP };
  try {
    const probe = await probeMasterPlaylist(streamUrl, embedPath);
    if (!probe) return { verdict: 'master-failed' };
    const mres = await curlResp(streamUrl, { headers });
    const lines = mres.text.split('\n');
    let best = null, bw = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
        const b = +(lines[i].match(/BANDWIDTH=(\d+)/)?.[1] || 0);
        const uri = lines[i + 1]?.trim();
        if (uri && !uri.startsWith('#') && b > bw) { bw = b; best = uri; }
      }
    }
    if (!best) return { verdict: 'no-variant', quality: probe.quality };
    const varUrl = best.startsWith('http') ? best : new URL(best, streamUrl).href;
    const vres = await curlResp(varUrl, { headers });
    if (!vres.text.startsWith('#EXTM3U')) return { verdict: 'variant-not-m3u8', quality: probe.quality };
    const seg = vres.text.split('\n').find(l => l.trim() && !l.startsWith('#'));
    if (!seg) return { verdict: 'no-segments', quality: probe.quality };
    const segUrl = seg.trim().startsWith('http') ? seg.trim() : new URL(seg.trim(), varUrl).href;
    const r = await fetch(segUrl, { headers: { ...headers, Range: 'bytes=0-131071' }, signal: AbortSignal.timeout(12000) });
    const buf = Buffer.from(await r.arrayBuffer());
    const magic = magicOf(buf);
    return { verdict: /^(mpegts|fmp4|ebml)/.test(magic) ? 'PLAYABLE' : 'magic-' + magic, quality: probe.quality, magic };
  } catch (e) { return { verdict: 'probe-error: ' + (e?.message || String(e)).slice(0, 80) }; }
}

async function attemptTitle(t) {
  const rec = { title: t.label, at: new Date().toISOString() };
  try {
    const auth = await getRequestToken(String(t.mediaId), t.mediaType, t.mediaType === 'tv' ? 1 : null, t.mediaType === 'tv' ? 1 : null);
    rec.requestToken = 'ok';
    const initT0 = Date.now();
    try {
      const token = await getStreamToken(t.mediaId, t.mediaType, t.tvSlug, auth.token, auth.cookieJar, auth.embedPath);
      rec.streamToken = 'ok @' + (Date.now() - initT0) + 'ms — VERIFICATION RECOVERED';
    } catch (e) {
      rec.streamToken = 'FAILED: ' + (e?.message || String(e));
      return rec;
    }
    // recovered → full sweep on this title
    rec.servers = {};
    rec.hits = 0; rec.playable = 0;
    const BATCH = 6, GAP = 3500;
    for (let i = 0; i < SERVERS.length; i += BATCH) {
      if (i > 0) await new Promise(r => setTimeout(r, GAP));
      const batch = SERVERS.slice(i, i + BATCH);
      const settled = await Promise.allSettled(batch.map(async srv => ({ srv, r: await resolveSource(t.mediaId, t.mediaType, t.tvSlug, auth.token, token, srv.id, auth.embedPath, auth.cookieJar) })));
      for (const s of settled) {
        if (s.status !== 'fulfilled' || !s.value?.r?.streamUrl) continue;
        const { srv, r } = s.value;
        rec.hits++;
        const pp = await playprobe(r.streamUrl, auth.embedPath);
        rec.servers[srv.name] = `${pp.verdict}${pp.quality ? ' q=' + pp.quality : ''}`;
        if (pp.verdict === 'PLAYABLE') rec.playable++;
        await new Promise(r2 => setTimeout(r2, 400));
      }
    }
    rec.verdict = rec.playable > 0 ? 'DELIVERS_PLAYABLE' : (rec.hits > 0 ? 'HITS_NOT_PLAYABLE' : 'TOKEN_OK_BUT_NO_STREAMS');
    return rec;
  } catch (e) {
    rec.error = (e?.message || String(e)).slice(0, 160);
    return rec;
  }
}

const history = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { startedAt: new Date().toISOString(), cycles: [], verdict: 'PENDING' };
for (let c = 1; c <= CYCLES; c++) {
  const cycle = { cycle: c, at: new Date().toISOString(), titles: [] };
  for (const t of TITLES) {
    const r = await attemptTitle(t);
    cycle.titles.push(r);
    console.log(`[155i] cycle ${c} ${t.label}: ${JSON.stringify(r).slice(0, 220)}`);
    if (r.verdict === 'DELIVERS_PLAYABLE') { history.verdict = 'RECOVERED_DELIVERS_PLAYABLE'; break; }
  }
  history.cycles.push(cycle);
  fs.writeFileSync(OUT, JSON.stringify(history, null, 2));
  if (history.verdict === 'RECOVERED_DELIVERS_PLAYABLE') break;
  if (c < CYCLES) await new Promise(r => setTimeout(r, GAP_MS));
}
if (history.verdict === 'PENDING') {
  const anyToken = history.cycles.some(cy => cy.titles.some(t => /RECOVERED/.test(t.streamToken || '')));
  history.verdict = anyToken ? 'TOKEN_RECOVERED_NO_PLAYABLE_STREAMS' : 'VERIFICATION_STILL_DOWN';
}
fs.writeFileSync(OUT, JSON.stringify(history, null, 2));
console.log('[155i] FINAL:', history.verdict);
