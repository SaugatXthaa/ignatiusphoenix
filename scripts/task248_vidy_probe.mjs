// Task 248 — vidy.st RE probe (evidence-gathering, NOT production code)
// Ported byte-for-byte from vidy.st bundle chunk 122 (module 1229).
// Flow: /seed?mediaId=  →  /<city>/sources?...&enc=2&seed=  →  b64url → keystream XOR → "mvm1" magic → JSON
import axios from 'axios';

const l = [1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580];
const MAGIC = [109,118,109,49]; // "mvm1"
const isEven = e => (e*(e+1)&1) === 0;   // I()
const isOdd  = e => (e*(e+1)&1) === 1;   // c()
function murmur(e){ e>>>=0; e^=e>>>16; e=Math.imul(e,2246822507)>>>0; e^=e>>>13; e=Math.imul(e,3266489909)>>>0; return (e^=e>>>16)>>>0; }
function rotl(e,t){ e>>>=0; if((t&=31)===0) return e>>>0; return (e<<t|e>>>32-t)>>>0; }

function keySchedule(seed, mediaId){
  if (isOdd(seed.length)) {
    // RC4 KSA + fnv-ish acc (seed only)
    const S = Array(256); for(let i=0;i<256;i++) S[i]=i;
    let a=0; for(let s=0;s<256;s++){ a=(a+S[s]+seed.charCodeAt(s%s.length))&255; const t=S[s]; S[s]=S[a]; S[a]=t; }
    let t=1732584193; for(let i=0;i<seed.length;i++) t=rotl((t^Math.imul(seed.charCodeAt(i), l[15&i]))>>>0, 5);
    return { S, acc: murmur(t) };
  }
  const S = Array(61);
  const fnv = s => { let t=2166136261; for(let i=0;i<s.length;i++) t=Math.imul(t^s.charCodeAt(i),16777619)>>>0; return murmur(t); };
  let s = murmur(fnv(seed) ^ murmur(mediaId>>>0 ^ 2654435769)) >>> 0;
  for(let e=0;e<8;e++){
    if (isEven(e)) { const slot=s%61; s=rotl(s+2654435769>>>0, 7+(7&e)); S[slot]=(s^murmur(s))>>>0; s=murmur(s+slot>>>0); }
    else S[e]=l[15&e];
  }
  return { S, acc: murmur(2779096485 ^ s) >>> 0 };
}

function keystream(sched, len){
  const out = new Uint8Array(len); let n = 0;
  const { S } = sched;
  while (n < len) {
    const d = sched.acc % 61;
    const r = 0 - Number(d in S);
    const i = S[d] >>> 0;
    const s2 = (i ^ Math.imul(2654435769, n + 1)) >>> 0;
    const a = sched.acc;
    let lv = ((a ^ s2) >>> 0 | (a & s2 & r) >>> 0) >>> 0;
    lv = (rotl(lv + a >>> 0, 31 & d) ^ rotl(a, 31 & Math.imul(d, 7))) >>> 0;
    const t = murmur(lv + 2654435769 >>> 0);
    S[d] = t >>> 0; sched.acc = t;
    const v = t >>> 0;
    out[n++] = 255 & v;
    if (n < len) out[n++] = v >>> 8 & 255;
    if (n < len) out[n++] = v >>> 16 & 255;
    if (n < len) out[n++] = v >>> 24 & 255;
  }
  return out;
}

function b64ToBytes(e){
  const t = e.replace(/-/g,'+').replace(/_/g,'/').padEnd(4*Math.ceil(e.length/4),'=');
  return new Uint8Array(Buffer.from(t,'base64'));
}

export function vidyDecrypt(payload, seed, mediaId){
  const ct = b64ToBytes(payload);
  const ks = keystream(keySchedule(seed, mediaId), ct.length);
  for (let i=0;i<ct.length;i++) ct[i] ^= ks[i];
  for (let i=0;i<MAGIC.length;i++) if (ct[i]!==MAGIC[i]) throw new Error('decrypt failed: bad seed or tampered payload');
  return Buffer.from(ct.subarray(MAGIC.length)).toString('utf8');
}

const API = 'https://api.wecollege.net';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const http = axios.create({ timeout: 22000, headers: { 'User-Agent': UA, Referer: 'https://vidy.st/' } });

const seed = await http.get(`${API}/seed`, { params: { mediaId: 27205 } }).then(r => r.data.seed);
console.log('SEED:', seed);

const params = { title: encodeURIComponent('Inception'), mediaType: 'movie', year: 2010, tmdbId: 27205, imdbId: 'tt1375666', enc: '2', seed };
for (const city of ['miami','boise','vegas']) {
  try {
    const body = await http.get(`${API}/${city}/sources`, { params }).then(r => r.data);
    const json = JSON.parse(vidyDecrypt(body, seed, 27205));
    console.log(`\n===== ${city} ===== sources=${json.sources?.length} subs=${json.subtitles?.length} thumb=${!!json.thumbnail}`);
    console.log('SOURCE[0]:', JSON.stringify(json.sources?.[0], null, 1)?.slice(0, 700));
    console.log('SUB[0]:', JSON.stringify(json.subtitles?.[0])?.slice(0, 300));
    const qs = {};
    (json.sources||[]).forEach(s => { qs[s.quality||'?'] = (qs[s.quality||'?']||0)+1; });
    console.log('qualities:', JSON.stringify(qs));
  } catch (e) {
    console.log(`${city} FAILED:`, e.message?.slice(0, 140));
  }
}
