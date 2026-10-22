// Task 312 — kyoto direct probes: does the AniList-keyed kyoto relay serve real
// streams to DC egress when called with correct params (bypassing tokyo discovery)?
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const KEY = 'db5c89533f6674f4b0bad17f5313ea41a9471227c70e6b77a01794dc08f3df75';
const OUT = '/tmp/task312_kyoto_probes.json';
const results = [];

async function probe(name, url, headers = {}) {
  const t0 = Date.now();
  const entry = { name, url, headers: Object.keys(headers) };
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json, */*', ...headers }, signal: AbortSignal.timeout(12000) });
    entry.status = r.status;
    entry.ms = Date.now() - t0;
    entry.ct = r.headers.get('content-type') || '';
    const t = await r.text();
    entry.body = t.length > 1500 ? t.slice(0, 1500) : t;
    // try to detect m3u8 immediately
    entry.isM3u8 = t.includes('#EXTM3U');
    try { entry.json = JSON.parse(t); } catch {}
  } catch (e) {
    entry.err = String(e?.message || e).slice(0, 100);
    entry.ms = Date.now() - t0;
  }
  results.push(entry);
  console.log(`${name}: ${entry.status || entry.err} (${entry.ms}ms)${entry.isM3u8 ? ' [M3U8!]' : ''}`);
  return entry;
}

// Frieren: Beyond Journey's End — AniList 154587, episode 1
const A = 154587, EP = 1;
const B = 'https://stream.hls.lol/kyoto';

await probe('kyoto anilist+ep', `${B}?anilistId=${A}&episode=${EP}`);
await probe('kyoto anilist+ep+key', `${B}?anilistId=${A}&episode=${EP}`, { 'x-tk-key': KEY });
await probe('kyoto anilist+ep+lang=sub', `${B}?anilistId=${A}&episode=${EP}&lang=sub`);
await probe('kyoto anilist+ep+lang=dub', `${B}?anilistId=${A}&episode=${EP}&lang=dub`);
await probe('kyoto anilist+ep+lang=hsub', `${B}?anilistId=${A}&episode=${EP}&lang=hsub`);
await probe('kyoto anilist+ep+type=tv', `${B}?anilistId=${A}&episode=${EP}&type=tv`);
await probe('kyoto anilist+ep+origin', `${B}?anilistId=${A}&episode=${EP}`, { Origin: 'https://beta.cinecat.eu', Referer: 'https://beta.cinecat.eu/' });
await probe('kyoto anilist+season?', `${B}?anilistId=${A}&season=1&episode=${EP}`);

// tokyo discovery gate-class probes: origin/referer variations (is 403 IP or header based?)
const T = 'https://stream.hls.lol/tokyo?tmdbId=209867&type=tv&seasonId=1&episodeId=1';
await probe('tokyo key+origin', T, { 'x-tk-key': KEY, Origin: 'https://beta.cinecat.eu', Referer: 'https://beta.cinecat.eu/' });
await probe('tokyo key only', T, { 'x-tk-key': KEY });
await probe('tokyo no key', T);

fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
console.log('saved', OUT);
