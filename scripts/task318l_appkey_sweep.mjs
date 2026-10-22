// Task 318l — SS_APP_KEY sweep (the verify-signature app class)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const CryptoJS = createRequire('/home/z/my-project/phoenix-analysis/package.json')('crypto-js');
const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDAxMjIsIm5iZiI6MTc5MjcwMDEyMiwiZXhwIjoxODIzODA0MTQyLCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.S-c_OPZ1ObH13BC_xpej1BiFCBspgu-sQWs5i4s4';
const NUMUID = '1710330', HEXTOK = '9cdf1811eec4bde5d0b3b86b43150c6d';
const out = { at: new Date().toISOString(), hits: [] };

const SS_IV = atob('d0VpcGhUbiE=');
const SS_KEY = atob('MTIzZDZjZWRmNjI2ZHk1NDIzM2FhMXc2');
function ssEncrypt(str) { return CryptoJS.TripleDES.encrypt(str, CryptoJS.enc.Utf8.parse(SS_KEY), { iv: CryptoJS.enc.Utf8.parse(SS_IV) }).toString(); }
const ssMd5 = (s) => CryptoJS.MD5(s).toString();
const ssRandomId = () => [...Array(32)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

async function ssSend(payload, appKey) {
  const encryptedData = ssEncrypt(JSON.stringify(payload));
  const verify = ssMd5(ssMd5(appKey) + SS_KEY + encryptedData);
  const body = JSON.stringify({ app_key: ssMd5(appKey), verify, encrypt_data: encryptedData });
  const form = new URLSearchParams();
  form.append('data', Buffer.from(body).toString('base64'));
  form.append('appid', '27'); form.append('platform', 'android'); form.append('version', '129');
  form.append('medium', 'Website'); form.append('token', ssRandomId());
  try {
    const res = await fetch('https://mbpapi.shegu.net/api/api_client/index/', { method: 'POST', headers: { Platform: 'android', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0' }, body: form.toString(), signal: AbortSignal.timeout(12000) });
    const txt = await res.text();
    let j = null; try { j = JSON.parse(txt); } catch { return { parse: txt.slice(0, 40) }; }
    return { code: j.code, msg: String(j.msg || '').slice(0, 42), listLen: j.data?.list?.length };
  } catch (e) { return { error: e.message }; }
}

const dl = { module: 'Movie_downloadurl_v3', mid: 4059, oss: '1', group: '' };
const APP_KEYS = ['moviebox', 'showbox', 'febbox', 'feb', 'febboxapp', 'com.febbox.app', 'com.tdo.showbox', 'com.tdo.moviebox', 'movieboxpro', 'mbp', 'superstream', 'pstream'];
for (const ak of APP_KEYS) {
  for (const [tag, uidExtra] of [['jwt-uid', { uid: JWT }], ['numuid+token', { uid: NUMUID, token: HEXTOK }]]) {
    const payload = { childmode: '0', app_version: '11.5', appid: 'com.tdo.showbox', lang: 'en', expired_date: `${Math.floor(Date.now() / 1e3 + 3600 * 12)}`, platform: 'android', channel: 'Website', ...uidExtra, ...dl };
    const r = await ssSend(payload, ak);
    const line = `app_key=${ak.padEnd(16)} ${tag.padEnd(12)}`;
    console.log(line, JSON.stringify(r));
    if (r.code === 1) out.hits.push({ ak, tag, ...r });
    if (r.code === 1) break;
  }
}
writeFileSync('/tmp/task318l_appkey_sweep.json', JSON.stringify(out, null, 2));
console.log('HITS:', JSON.stringify(out.hits));
