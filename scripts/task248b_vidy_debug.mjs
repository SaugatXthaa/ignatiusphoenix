// Task 248b — cipher debug: compare keystream against live payload
import axios from 'axios';

const l = [1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580];
const isEven = e => (e*(e+1)&1) === 0;
const isOdd  = e => (e*(e+1)&1) === 1;
function murmur(e){ e>>>=0; e^=e>>>16; e=Math.imul(e,2246822507)>>>0; e^=e>>>13; e=Math.imul(e,3266489909)>>>0; return (e^=e>>>16)>>>0; }
function rotl(e,t){ e>>>=0; if((t&=31)===0) return e>>>0; return (e<<t|e>>>32-t)>>>0; }

function keySchedule(seed, mediaId){
  if (isOdd(seed.length)) {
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
  // ORIGINAL: output byte index e counts bytes; the step counter n counts
  // 4-byte GROUPS (n++ once per step, feeds imul(2654435769, t+1)).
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

const API = 'https://api.wecollege.net';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const http = axios.create({ timeout: 22000, headers: { 'User-Agent': UA } });

const seed = await http.get(`${API}/seed`, { params: { mediaId: 27205 } }).then(r => r.data.seed);
console.log('SEED:', JSON.stringify(seed), 'len', seed.length, 'odd?', isOdd(seed.length));

const params = { title: 'Inception', mediaType: 'movie', year: 2010, tmdbId: 27205, imdbId: 'tt1375666', enc: '2', seed };
const body = await http.get(`${API}/miami/sources`, { params }).then(r => r.data);
console.log('BODY first 60:', typeof body, JSON.stringify(String(body).slice(0, 60)));

const ct = new Uint8Array(Buffer.from(String(body).replace(/-/g,'+').replace(/_/g,'/').padEnd(4*Math.ceil(body.length/4),'='), 'base64'));
console.log('CT len:', ct.length, 'first8 hex:', [...ct.slice(0,8)].map(b=>b.toString(16).padStart(2,'0')).join(' '));

// try both branches + mediaId variants
const variants = [
  ['schedule(seed, 27205)', keySchedule(seed, 27205)],
  ['schedule(seed, "27205")', keySchedule(seed, '27205')],
  ['RC4-only', (()=>{ const S=Array(256); for(let i=0;i<256;i++)S[i]=i; let a=0; for(let s=0;s<256;s++){a=(a+S[s]+seed.charCodeAt(s%s.length))&255; const t=S[s]; S[s]=S[a]; S[a]=t;} let t=1732584193; for(let i=0;i<seed.length;i++) t=rotl((t^Math.imul(seed.charCodeAt(i), l[15&i]))>>>0,5); return {S, acc: murmur(t)}; })()],
];
for (const [name, sched] of variants) {
  const ks = keystream({...sched, acc: sched.acc, S: [...sched.S]}, ct.length);
  const out = new Uint8Array(ct.length);
  for (let i=0;i<ct.length;i++) out[i] = ct[i]^ks[i];
  const magic = [...out.slice(0,4)].map(b=>String.fromCharCode(b)).join('');
  console.log(`${name}: first16=${[...out.slice(0,16)].map(b=>b.toString(16).padStart(2,'0')).join(' ')} magic=${JSON.stringify(magic)}`);
}
