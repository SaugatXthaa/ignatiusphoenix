// Measure the moscow/silvia 2160p child: real content or decoy?
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const atl = require('/home/z/my-project/phoenix-analysis/src/nuvio/atlantic.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA, 'Origin': 'https://atlantic.bz', 'Referer': 'https://atlantic.bz/', 'Accept': '*/*', 'Accept-Language': 'en-US,en;q=0.9', 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'cross-site' };

async function get(url, timeoutMs = 9000, headers = H) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers, signal: ctl.signal, redirect: 'follow' });
    const data = await r.text();
    return { ok: r.ok, status: r.status, data, hdrs: r.headers };
  } catch (e) { return { ok: false, status: 0, data: '', err: String(e?.message || e) }; }
  finally { clearTimeout(t); }
}

async function splashProbe(childUrl) {
  // First-segment probe exactly like childIsSplash: Range 0-4095, magic + Content-Range total.
  const body = await get(childUrl, 9000);
  if (!body.ok) return `child fetch HTTP ${body.status} ${body.err || ''}`;
  if (!body.data.startsWith('#EXTM3U')) return `child not EXTM3U: ${body.data.slice(0, 60)}`;
  const lines = body.data.split('\n').map(l => l.trim());
  const segs = lines.filter(l => l && !l.startsWith('#'));
  const extinfos = lines.filter(l => l.startsWith('#EXTINF'));
  if (!segs.length) return 'child has NO segment lines (placeholder tree)';
  const dur = parseFloat((extinfos[0] || '').match(/EXTINF:([\d.]+)/)?.[1] || '0');
  const segUrl = new URL(segs[0], childUrl).toString();
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 9000);
  let kbps = null, magic = false, total = 0;
  try {
    const r = await fetch(segUrl, { headers: { ...H, Range: 'bytes=0-4095' }, signal: ctl.signal });
    const cr = r.headers?.get?.('content-range') || '';
    total = parseInt(/\/(\d+)\s*$/.exec(cr)?.[1] || '0', 10) || 0;
    const reader = r.body.getReader();
    const { value } = await reader.read();
    try { await reader.cancel(); } catch {}
    if (value?.length >= 188) magic = value[0] === 0x47 && value[188] === 0x47;
    if (!magic && value?.length >= 8) { const m4 = Buffer.from(value.subarray(4, 8)).toString('latin1'); magic = ['ftyp', 'styp', 'moov'].includes(m4); }
    if (total > 0 && dur > 0) kbps = (total * 8) / dur / 1000;
  } catch (e) { return `segment probe fail: ${String(e?.message || e)}`; }
  finally { clearTimeout(t); }
  return `segments=${segs.length} seg0dur=${dur}s total=${total}B magic=${magic} kbps=${kbps ? kbps.toFixed(0) : 'unknown'} ${magic && kbps !== null ? (kbps < 400 ? '→ SPLASH-CLASS' : '→ REAL CONTENT') : '(fail-open)'}`;
}

// moscow: resolve → decrypt → master → top child
const q = new URLSearchParams({ tmdbId: '1726', type: 'movie' });
const r = await get(`https://stream.hls.lol/moscow?${q}`);
if (!r.ok || r.data[0] !== '{') { console.log('moscow resolve HTTP', r.status); process.exit(0); }
const j = JSON.parse(r.data);
const raw = j?.sources?.Moscow?.url;
let mu; try { mu = atl.moscowPayloadDecrypt(raw); } catch (e) { console.log('decrypt fail', e.message); process.exit(0); }
mu = mu.replace('lookup.insidethisplaceiswarm.cc', 'route.transcode.cfd'); console.log('moscow master (healed):', mu.slice(0, 90));
const mm = await get(mu);
if (!mm.ok) { console.log('master HTTP', mm.status, mm.err || ''); process.exit(0); }
const m = atl.parseMaster(mm.data);
for (const v of m.variants.slice(0, 3)) console.log(`variant h=${v.h} bw=${v.bw} → ${v.uri.slice(0, 90)}`);
const top = m.variants[0];
if (top) {
  // Child URL may be bridge-shaped or direct; measure it.
  const childUrl = /^https?:\/\//.test(top.uri) ? top.uri : new URL(top.uri, mu).toString();
  console.log('2160p child:', childUrl.slice(0, 100));
  console.log('VERDICT:', await splashProbe(childUrl));
}
