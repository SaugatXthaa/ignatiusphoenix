// Task 318m — api.febbox.com app-class API discovery
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const CryptoJS = createRequire('/home/z/my-project/phoenix-analysis/package.json')('crypto-js');
const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDAxMjIsIm5iZiI6MTc5MjcwMDEyMiwiZXhwIjoxODIzODA0MTQyLCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.S-c_OPZ1ObH13BC_xpej1BiFCBspgu-sQWs5i4s4';
const out = { at: new Date().toISOString() };

const SS_IV = atob('d0VpcGhUbiE=');
const SS_KEY = atob('MTIzZDZjZWRmNjI2ZHk1NDIzM2FhMXc2');
const SS_APP_KEY = atob('bW92aWVib3g=');
function ssEncrypt(str) { return CryptoJS.TripleDES.encrypt(str, CryptoJS.enc.Utf8.parse(SS_KEY), { iv: CryptoJS.enc.Utf8.parse(SS_IV) }).toString(); }
const ssMd5 = (s) => CryptoJS.MD5(s).toString();
const ssRandomId = () => [...Array(32)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

async function ssSend(payload, host) {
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
    let j = null; try { j = JSON.parse(txt); } catch { return { status: res.status, parse: txt.slice(0, 60).replace(/\s+/g, ' ') }; }
    return { status: res.status, code: j.code, msg: String(j.msg || '').slice(0, 42), listLen: j.data?.list?.length, dataKeys: j.data ? Object.keys(j.data).slice(0, 8) : undefined };
  } catch (e) { return { error: e.message }; }
}

const dl = { module: 'Movie_downloadurl_v3', mid: 4059, oss: '1', group: '' };
const payload = { childmode: '0', app_version: '11.5', appid: 'com.tdo.showbox', lang: 'en', expired_date: `${Math.floor(Date.now() / 1e3 + 3600 * 12)}`, platform: 'android', channel: 'Website', uid: JWT, ...dl };

for (const host of ['https://api.febbox.com/api/api_client/index/', 'https://api.febbox.com/api_client/index/', 'https://api.febbox.com/index.php/api/api_client/index/']) {
  const r = await ssSend(payload, host);
  out[host] = r;
  console.log(host, '→', JSON.stringify(r));
}
// also detail module (liveness) on api.febbox.com
out.detail = await ssSend({ module: 'Movie_detail', mid: 4059 }, 'https://api.febbox.com/api/api_client/index/');
console.log('detail:', JSON.stringify(out.detail));
writeFileSync('/tmp/task318m_apifb.json', JSON.stringify(out, null, 2));
