// Task 448q: FULL OFFLINE PIPELINE - gotaku.to API -> embed -> manifest -> m3u8 -> segment
import crypto from 'node:crypto';
import { inflateSync } from 'node:zlib';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
// static keys (measured, see worklog): api-seal for gotaku.to, embed IKM for gotakudl.top
const API_IKM = Buffer.from('8e02ce431d26fe6a2ec026618d44ee3554c88d8fda2b9901ef1568f21ecb42e8', 'hex');
const EMB_IKM = Buffer.from('458e5403c40a73332706df406193dd6b040a2ea97a6bb59b52b294a61006e6ef', 'hex');

const gcmDec = (key, iv, data) => {
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(data.subarray(data.length - 16));
  return Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
};
const hkdf = (ikm, salt, info, len = 32) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info), len));
const b64u = (b) => Buffer.from(b, 'base64url');

async function sealFetch(url) {
  const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' } });
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf[0] === 0x7b) return JSON.parse(buf.toString('utf8'));
  if (buf[0] === 0x78) return JSON.parse(inflateSync(buf).toString('utf8'));
  return JSON.parse(inflateSync(gcmDec(hkdf(API_IKM, Buffer.alloc(0), 'api-seal|v1'), buf.subarray(1, 13), buf.subarray(13))).toString('utf8'));
}

// Step 1: episode detail -> embed url
const ep = await sealFetch('https://gotaku.to/api/v1/episodes/vt4s76?k=9');
console.log('1) episode:', JSON.stringify(ep.data));
const emb = await sealFetch('https://gotaku.to/api/v1/episodes/vt4s76/embed?type=hard_sub&k=9');
const embedPageUrl = emb.data.url;
console.log('2) embed page:', embedPageUrl);

// Step 2: fetch embed page HTML -> manifest base + stamp
const hp = await fetch(embedPageUrl, { headers: { 'user-agent': UA } });
const html = await hp.text();
const mbase = html.match(/data-manifest-base="([^"]+)"/)?.[1];
const mstamp = html.match(/data-manifest-stamp="([^"]+)"/)?.[1];
console.log('3) manifestBase:', mbase, 'stamp:', mstamp);
if (!mbase || !mstamp) throw new Error('no manifest base/stamp in embed HTML (len ' + html.length + ')');
const embedId = mbase.match(/\/embed\/(\d+)\/manifest/)?.[1];

// Step 3: build request token: AES-GCM(EMB_IKM, iv=rand12, {nonce:b64url(rand16), stamp}) -> b64url(iv|ct|tag)
const nonce = crypto.randomBytes(16);
const iv = crypto.randomBytes(12);
const payload = JSON.stringify({ nonce: nonce.toString('base64url'), stamp: mstamp });
const c = crypto.createCipheriv('aes-256-gcm', EMB_IKM, iv);
const ct = Buffer.concat([c.update(Buffer.from(payload)), c.final(), c.getAuthTag()]);
const token = Buffer.concat([iv, ct]).toString('base64url');

// Step 4: fetch manifest blob -> HKDF(EMB_IKM, nonce, 'manifest-resp|v1') -> GCM -> inflate
const mr = await fetch(`${mbase}/${token}`, { headers: { 'user-agent': UA, accept: 'text/plain', referer: embedPageUrl + '?autoplay=true' } });
const mtext = (await mr.text()).trim();
const mblob = Buffer.from(mtext, 'base64url');
console.log('4) manifest blob:', mr.status, mblob.length, 'bytes');
const mkey = hkdf(EMB_IKM, nonce, 'manifest-resp|v1');
const mraw = gcmDec(mkey, mblob.subarray(0, 12), mblob.subarray(12));
const mpt = mraw[0] === 0x78 ? inflateSync(mraw) : mraw;
const cfg = JSON.parse(mpt.toString('utf8'));
console.log('5) CONFIG:', JSON.stringify(cfg, null, 1).slice(0, 900));

// Step 5: master m3u8 via pl|v1
const pk = hkdf(b64u(cfg.keySeed), Buffer.from(cfg.token), 'pl|v1');
async function blobToText(url) {
  const r = await fetch(url, { headers: { 'user-agent': UA, referer: 'https://gotakudl.top/' } });
  const blob = Buffer.from(await r.arrayBuffer());
  const raw = gcmDec(pk, blob.subarray(0, 12), blob.subarray(12));
  return (raw[0] === 0x78 ? inflateSync(raw) : raw).toString('utf8');
}
const master = await blobToText(cfg.source);
console.log('6) MASTER m3u8:\n' + master);

// Step 6: variant playlist (720p)
const v720 = master.match(/#EXT-X-STREAM-INF[^\n]*1920x1080[^\n]*\n([^\n]+)/)?.[1] ?? master.split('\n').filter(l => l.startsWith('http')).pop();
console.log('7) variant URL:', v720);
const media = await blobToText(v720);
const lines = media.split('\n');
console.log('8) MEDIA playlist lines:', lines.length, 'segments:', lines.filter(l => l.startsWith('http')).length);
console.log('   first 3:', lines.filter(l => l.startsWith('http')).slice(0, 3));
console.log('   last 3:', lines.slice(-4));

// Step 7: segment de-obfuscation test
const seg1 = lines.filter(l => l.startsWith('http'))[0];
const fname = seg1.split('/').pop().replace(/\.[a-z0-9]+$/i, '');
const ctrPrefix = b64u(fname);
console.log('9) segment:', seg1.slice(0, 80), 'fnameBytes:', ctrPrefix.toString('hex'), 'len', ctrPrefix.length);
const sr = await fetch(seg1, { headers: { 'user-agent': UA, referer: 'https://gotakudl.top/' } });
const segBuf = Buffer.from(await sr.arrayBuffer());
console.log('   segment size:', segBuf.length, 'first16:', segBuf.subarray(0, 16).toString('hex'));
// keystream: AES-CTR(key=keySeedBytes, counter=prefix+zeros) XOR first N bytes
const ksKey = b64u(cfg.keySeed);
for (const N of [188, 8192]) {
  const ctr = Buffer.concat([ctrPrefix, Buffer.alloc(16 - ctrPrefix.length)]);
  const d = crypto.createDecipheriv('aes-256-ctr', ksKey, ctr);
  d.setAutoPadding(false);
  const head = d.update(segBuf.subarray(0, N));
  const sync = [];
  for (let i = 0; i + 188 <= N; i += 188) if (head[i] === 0x47) sync.push(i);
  console.log(`   deobf first ${N}: sync0x47 hits at 188-boundaries:`, sync.length > 3 ? 'YES TS! ' + sync.slice(0, 6).join(',') : 'no (' + sync.length + ')', 'first bytes:', head.subarray(0, 8).toString('hex'));
}
