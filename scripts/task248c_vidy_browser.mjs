// Task 248c — capture the REAL vidy.st network flow in Chromium, then
// decrypt the captured miami/sources payload with the ported cipher.
import { chromium } from 'playwright';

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
function decrypt(payload, seed, mediaId){
  const ct = new Uint8Array(Buffer.from(payload.replace(/-/g,'+').replace(/_/g,'/').padEnd(4*Math.ceil(payload.length/4),'='), 'base64'));
  const ks = keystream(keySchedule(seed, mediaId), ct.length);
  for (let i=0;i<ct.length;i++) ct[i]^=ks[i];
  const magic = [...ct.slice(0,4)].map(b=>String.fromCharCode(b)).join('');
  return { magic, json: magic === 'mvm1' ? JSON.parse(Buffer.from(ct.subarray(4)).toString('utf8')) : null };
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const captured = [];
page.on('request', req => {
  const u = req.url();
  if (/wecollege\.net|vidy\.st\/(seed|.*sources)|anikoto/.test(u)) {
    captured.push({ url: u, headers: req.headers() });
  }
});
page.on('response', async res => {
  const u = res.url();
  if (/wecollege\.net/.test(u)) {
    try { const text = await res.text(); captured.push({ url: u, body: text.slice(0, 100000) }); }
    catch (e) { captured.push({ url: u, bodyErr: String(e).slice(0, 100) }); }
  }
});
await page.goto('https://vidy.st/movie/27205', { waitUntil: 'networkidle', timeout: 60000 }).catch(e => console.log('goto:', e.message));
await page.waitForTimeout(9000);
await browser.close();

const seedReq = captured.find(c => c.url.includes('/seed'));
const srcReq = captured.find(c => c.url.includes('/sources'));
const srcRes = [...captured].reverse().find(c => c.body && c.url.includes('/sources'));
console.log('SEED REQ:', seedReq?.url);
console.log('SOURCES REQ:', srcReq?.url);
console.log('captured entries:', captured.length);
if (srcRes) {
  const u = new URL(srcReq ? srcReq.url : srcRes.url);
  const seed = u.searchParams.get('seed');
  const tmdb = u.searchParams.get('tmdbId');
  console.log('seed param:', seed, 'tmdbId param:', tmdb);
  const { magic, json } = decrypt(srcRes.body, seed, Number(tmdb));
  console.log('MAGIC:', magic);
  if (json) {
    console.log('sources:', json.sources?.length, 'subtitles:', json.subtitles?.length);
    console.log('SOURCE[0]:', JSON.stringify(json.sources?.[0])?.slice(0, 500));
    console.log('SOURCE[1]:', JSON.stringify(json.sources?.[1])?.slice(0, 500));
  }
}
