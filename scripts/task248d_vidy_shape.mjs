// Task 248d — full response-shape dump across cities (movie + TV), with the
// EXACT browser param contract (episodeId/seasonId always present, default 1).
import axios from 'axios';

const l = [1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580];
function murmur(e){ e>>>=0; e^=e>>>16; e=Math.imul(e,2246822507)>>>0; e^=e>>>13; e=Math.imul(e,3266489909)>>>0; return (e^=e>>>16)>>>0; }
function rotl(e,t){ e>>>=0; if((t&=31)===0) return e>>>0; return (e<<t|e>>>32-t)>>>0; }
function keySchedule(seed, mediaId){
  const S = Array(61);
  const fnv = s => { let t=2166136261; for(let i=0;i<s.length;i++) t=Math.imul(t^s.charCodeAt(i),16777619)>>>0; return murmur(t); };
  let s = murmur(fnv(seed) ^ murmur(mediaId>>>0 ^ 2654435769)) >>> 0;
  for(let e=0;e<8;e++){
    const slot=s%61; s=rotl(s+2654435769>>>0, 7+(7&e)); S[slot]=(s^murmur(s))>>>0; s=murmur(s+slot>>>0);
  }
  return { S, acc: murmur(2779096485 ^ s) >>> 0 };
}
function keystream(sched, len){
  const out = new Uint8Array(len); let e = 0, grp = 0;
  const { S } = sched;
  while (e < len) {
    const d = sched.acc % 61;
    const r = 0 - Number(d in S);
    const i = S[d] >>> 0;
    const s2 = (i ^ Math.imul(2654435769, grp + 1)) >>> 0;
    const a = sched.acc;
    let lv = ((a ^ s2) >>> 0 | (a & s2 & r) >>> 0) >>> 0;
    lv = (rotl(lv + a >>> 0, 31 & d) ^ rotl(a, 31 & Math.imul(d, 7))) >>> 0;
    const t = murmur(lv + 2654435769 >>> 0);
    S[d] = t >>> 0; sched.acc = t;
    const v = t >>> 0;
    out[e++] = 255 & v;
    if (e < len) out[e++] = v >>> 8 & 255;
    if (e < len) out[e++] = v >>> 16 & 255;
    if (e < len) out[e++] = v >>> 24 & 255;
    grp++;
  }
  return out;
}
export function vidyDecrypt(payload, seed, mediaId){
  const ct = new Uint8Array(Buffer.from(payload.replace(/-/g,'+').replace(/_/g,'/').padEnd(4*Math.ceil(payload.length/4),'='), 'base64'));
  const ks = keystream(keySchedule(seed, mediaId), ct.length);
  for (let i=0;i<ct.length;i++) ct[i]^=ks[i];
  for (let i=0;i<4;i++) if (ct[i] !== [109,118,109,49][i]) throw new Error('bad magic ' + [...ct.slice(0,4)].join(','));
  return JSON.parse(Buffer.from(ct.subarray(4)).toString('utf8'));
}

const API = 'https://api.wecollege.net';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const http = axios.create({ timeout: 25000, headers: { 'User-Agent': UA, Referer: 'https://vidy.st/' } });
const getSeed = async mediaId => http.get(`${API}/seed`, { params: { mediaId } }).then(r => r.data.seed);

async function cityProbe(city, params, mediaId, opts = {}) {
  try {
    const seed = await getSeed(mediaId);
    const p = { ...params, enc: '2', seed };
    if (opts.altTitle) p.altTitle = opts.altTitle;
    if (opts.language) p.language = opts.language;
    const body = await http.get(`${API}/${city}/sources`, { params: p }).then(r => r.data);
    const json = vidyDecrypt(body, seed, mediaId);
    const qs = {};
    (json.sources||[]).forEach(s => { qs[s.quality||'?'] = (qs[s.quality||'?']||0)+1; });
    console.log(`[${city}] sources=${json.sources?.length} subs=${json.subtitles?.length} qualities=${JSON.stringify(qs)}`);
    const seen = new Set();
    for (const s of (json.sources||[])) {
      const host = (()=>{ try { return new URL(s.url).host } catch { return '??' } })();
      if (seen.has(host + s.quality)) continue;
      seen.add(host + s.quality);
      console.log(`   ${s.quality} ${host} ${s.url.slice(0, 130)}`);
    }
    for (const s of (json.subtitles||[]).slice(0, 3)) console.log(`   SUB ${JSON.stringify(s).slice(0, 220)}`);
    return json;
  } catch (e) {
    console.log(`[${city}] FAILED: ${String(e.message||e).slice(0, 120)}`);
  }
}

// ── MOVIE: Inception (27205) ──
console.log('================ MOVIE: Inception ================');
const base = { title: 'Inception', mediaType: 'movie', year: 2010, episodeId: 1, seasonId: 1, tmdbId: 27205, imdbId: 'tt1375666' };
for (const c of ['miami','boise','vegas','reno','oakland','seattle','phoenix','atlanta','portland','austin','dallas','tampa','orlando']) {
  await cityProbe(c, base, 27205);
}
await cityProbe('munich', base, 27205, { language: 'german' });
await cityProbe('berlin', base, 27205, { altTitle: encodeURIComponent('Inception') });
await cityProbe('paris', base, 27205);
await cityProbe('delhi', base, 27205);
await cityProbe('cancun', base, 27205);
await cityProbe('madrid', base, 27205, { altTitle: encodeURIComponent('Origen') });

// ── TV: Breaking Bad S1E1 (tmdb 1396, imdb tt0903747) ──
console.log('================ TV: Breaking Bad S1E1 ================');
const tv = { title: 'Breaking Bad', mediaType: 'tv', year: 2008, totalSeasons: 5, episodeId: 1, seasonId: 1, tmdbId: 1396, imdbId: 'tt0903747' };
for (const c of ['miami','boise','vegas','austin']) await cityProbe(c, tv, 1396);
