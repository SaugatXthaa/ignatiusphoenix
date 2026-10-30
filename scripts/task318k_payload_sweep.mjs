// Task 318k — payload-level sweep: appid × channel × platform (+ api.febbox.com discovery)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const CryptoJS = createRequire('/home/z/my-project/phoenix-analysis/package.json')('crypto-js');
const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDAxMjIsIm5iZiI6MTc5MjcwMDEyMiwiZXhwIjoxODIzODA0MTQyLCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.S-c_OPZ1ObH13BC_xpej1BiFCBspgu-sQWs5i4s4';
const NUMUID = '1710330', HEXTOK = '9cdf1811eec4bde5d0b3b86b43150c6d';
const out = { at: new Date().toISOString(), hits: [] };

const SS_IV = atob('d0VpcGhUbiE=');
const SS_KEY = atob('MTIzZDZjZWRmNjI2ZHk1NDIzM2FhMXc2');
const SS_APP_KEY = atob('bW92aWVib3g=');
function ssEncrypt(str) { return CryptoJS.TripleDES.encrypt(str, CryptoJS.enc.Utf8.parse(SS_KEY), { iv: CryptoJS.enc.Utf8.parse(SS_IV) }).toString(); }
const ssMd5 = (s) => CryptoJS.MD5(s).toString();
const ssRandomId = () => [...Array(32)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

async function ssSend(payload, host = 'https://mbpapi.shegu.net/api/api_client/index/') {
  const encryptedData = ssEncrypt(JSON.stringify(payload));
  const verify = ssMd5(ssMd5(SS_APP_KEY) + SS_KEY + encryptedData);
  const body = JSON.stringify({ app_key: ssMd5(SS_APP_KEY), verify, encrypt_data: encryptedData });
  const form = new URLSearchParams();
  form.append('data', Buffer.from(body).toString('base64'));
  form.append('appid', '27'); form.append('platform', 'android'); form.append('version', '129');
  form.append('medium', 'Website'); form.append('token', ssRandomId());
  try {
    const res = await fetch(host, { method: 'POST', headers: { Platform: 'android', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0' }, body: form.toString(), signal: AbortSignal.timeout(12000) });
    const txt = await res.text();
    let j = null; try { j = JSON.parse(txt); } catch { return { parse: txt.slice(0, 40) }; }
    return { code: j.code, msg: String(j.msg || '').slice(0, 42), listLen: j.data?.list?.length };
  } catch (e) { return { error: e.message }; }
}

const base = { childmode: '0', app_version: '11.5', appid: 'com.tdo.showbox', lang: 'en', expired_date: `${Math.floor(Date.now() / 1e3 + 3600 * 12)}`, platform: 'android', channel: 'Website', uid: JWT };
const dl = { module: 'Movie_downloadurl_v3', mid: 4059, oss: '1', group: '' };

const APPIDS = ['com.tdo.showbox', 'com.tdo.moviebox', 'com.febbox.app', 'com.febbox', 'com.tdo.febbox', 'com.febbox.play', 'com.showbox.app', 'com.tdo.box'];
for (const ap of APPIDS) {
  const r = await ssSend({ ...base, appid: ap, ...dl, uid: JWT });
  console.log(`appid=${ap.padEnd(20)}`, JSON.stringify(r));
  if (r.code === 1) out.hits.push({ ap });
}
const CHANNELS = ['Google_Play', 'local', 'app', 'android', 'official', ''];
for (const ch of CHANNELS) {
  const r = await ssSend({ ...base, channel: ch, ...dl });
  console.log(`channel=${JSON.stringify(ch).padEnd(14)}`, JSON.stringify(r));
  if (r.code === 1) out.hits.push({ ch });
}
const PLATFORMS = ['ios', 'pc', 'android_tv', 'tv'];
for (const pl of PLATFORMS) {
  const r = await ssSend({ ...base, platform: pl, ...dl });
  console.log(`platform=${pl.padEnd(12)}`, JSON.stringify(r));
  if (r.code === 1) out.hits.push({ pl });
}
// uid num + payload token hex with febbox appid
for (const ap of ['com.febbox.app', 'com.tdo.showbox']) {
  const r = await ssSend({ ...base, appid: ap, ...dl, uid: NUMUID, token: HEXTOK });
  console.log(`uid+token ap=${ap.padEnd(18)}`, JSON.stringify(r));
  if (r.code === 1) out.hits.push({ ap, uidNum: true });
}

// api.febbox.com discovery
for (const h of ['api.febbox.com', 'app.febbox.com', 'api.febbox.net']) {
  try {
    const r = await fetch(`https://${h}/`, { signal: AbortSignal.timeout(8000) });
    console.log(`${h}: ${r.status}`);
  } catch (e) { console.log(`${h}: ${e.cause?.code || e.message}`); }
}

writeFileSync('/tmp/task318k_payload_sweep.json', JSON.stringify(out, null, 2));
console.log('HITS:', JSON.stringify(out.hits));
