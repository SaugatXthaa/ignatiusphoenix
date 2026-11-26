// Atlantic upstream quality-roster probe (sandbox egress).
// Measures which lanes offer which heights (4K hunt) for a few titles.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const atl = require('/home/z/my-project/phoenix-analysis/src/nuvio/atlantic.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = {
  'User-Agent': UA,
  'Origin': 'https://atlantic.bz',
  'Referer': 'https://atlantic.bz/',
  'Accept': '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'cross-site',
};

const TITLES = [
  { name: 'IronMan', type: 'movie', tmdb: 1726 },
  { name: 'Dune2', type: 'movie', tmdb: 693134 },
  { name: 'Frieren', type: 'tv', tmdb: 209867, s: 1, e: 1 },
];

async function get(url, timeoutMs = 9000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: H, signal: ctl.signal, redirect: 'follow' });
    const data = await r.text();
    return { ok: r.ok, status: r.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: '', err: String(e?.message || e) };
  } finally { clearTimeout(t); }
}

function roster(label, masterUrl, body) {
  const m = atl.parseMaster(body);
  const hs = m.variants.map(v => v.h).filter(Boolean);
  const top = [...new Set(hs)].sort((a, b) => b - a).slice(0, 6);
  console.log(`${label}: master ${masterUrl.slice(0, 60)}… heights=[${top.join(',')}] audio=${m.audioTracks?.length || 0}`);
}

async function probeTheia(t) {
  const q = new URLSearchParams({ type: t.type, tmdbId: String(t.tmdb), provider: 'light' });
  if (t.type === 'tv') { q.set('season', String(t.s || 1)); q.set('episode', String(t.e || 1)); }
  const r = await get(`https://lightspeed.hls.lol/v1/source?${q}`);
  if (!r.ok) { console.log(`theia ${t.name}: HTTP ${r.status} ${r.err || r.data.slice(0, 80)}`); return; }
  let j; try { j = JSON.parse(r.data); } catch { console.log(`theia ${t.name}: non-JSON`); return; }
  const pl = j.playlist || j.url || (typeof j === 'object' && Object.values(j).find(v => typeof v === 'string' && /m3u8/.test(v)));
  if (!pl) { console.log(`theia ${t.name}: no playlist key. keys=${Object.keys(j).join(',')} resp=${r.data.slice(0, 120)}`); return; }
  const m = await get(pl);
  if (!m.ok) { console.log(`theia ${t.name}: master HTTP ${m.status}`); return; }
  roster(`theia ${t.name}`, pl, m.data);
}

async function probeMoscow(t) {
  const q = new URLSearchParams({ tmdbId: String(t.tmdb), type: t.type });
  if (t.type === 'tv') { q.set('seasonId', String(t.s || 1)); q.set('episodeId', String(t.e || 1)); }
  const r = await get(`https://stream.hls.lol/moscow?${q}`);
  if (!r.ok || r.data[0] !== '{') { console.log(`moscow ${t.name}: HTTP ${r.status} ${r.err || r.data.slice(0, 60)}`); return; }
  let j; try { j = JSON.parse(r.data); } catch { return; }
  const raw = j?.sources?.Moscow?.url;
  if (!raw) { console.log(`moscow ${t.name}: no Moscow source. keys=${Object.keys(j.sources || {})}`); return; }
  let u; try { u = atl.moscowPayloadDecrypt(raw); } catch (e) { console.log(`moscow ${t.name}: decrypt fail ${e.message}`); return; }
  const m = await get(u);
  if (!m.ok) { console.log(`moscow ${t.name}: master HTTP ${m.status}`); return; }
  roster(`moscow ${t.name}`, u, m.data);
}

async function probeSilvia(t) {
  const q = new URLSearchParams({ tmdbId: String(t.tmdb), type: t.type });
  if (t.type === 'tv') { q.set('seasonId', String(t.s || 1)); q.set('episodeId', String(t.e || 1)); }
  const r = await get(`https://it.hls.lol/resolve?${q}`);
  if (!r.ok || r.data[0] !== '{') { console.log(`silvia ${t.name}: HTTP ${r.status} ${r.err || r.data.slice(0, 60)}`); return; }
  let j; try { j = JSON.parse(r.data); } catch { return; }
  const u = j?.sources?.Vixsrc?.url;
  if (!u) { console.log(`silvia ${t.name}: no Vixsrc. keys=${Object.keys(j.sources || {})}`); return; }
  const m = await get(u);
  if (!m.ok) { console.log(`silvia ${t.name}: master HTTP ${m.status}`); return; }
  roster(`silvia ${t.name}`, u, m.data);
}

for (const t of TITLES) {
  console.log(`=== ${t.name} (${t.type} tmdb:${t.tmdb}) ===`);
  await Promise.all([probeTheia(t), probeMoscow(t), probeSilvia(t)]);
}
console.log('done');
