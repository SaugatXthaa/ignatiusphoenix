// t316 — diagnose fem module API non-JSON response
import CryptoJS from 'crypto-js';
const SS_IV = atob('d0VpcGhUbiE=');
const SS_KEY = atob('MTIzZDZjZWRmNjI2ZHk1NDIzM2FhMXc2');
const SS_APP_KEY = atob('bW92aWVib3g=');
const SS_APP_ID = atob('Y29tLnRkby5zaG93Ym94');
const ssEncrypt = (s) => CryptoJS.TripleDES.encrypt(s, CryptoJS.enc.Utf8.parse(SS_KEY), { iv: CryptoJS.enc.Utf8.parse(SS_IV) }).toString();
const ssMd5 = (s) => CryptoJS.MD5(s).toString();
const ssRandomId = () => [...Array(32)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
const AV = process.env.AV || '11.5'; const VER = process.env.VER || '129';
const payload = { childmode: '0', app_version: AV, appid: SS_APP_ID, lang: 'en', expired_date: `${Math.floor(Date.now() / 1e3 + 43200)}`, platform: 'android', channel: 'Website', uid: '', module: 'Movie_downloadurl_v3', mid: '1573', oss: '1', group: '' };
const encryptedData = ssEncrypt(JSON.stringify(payload));
const verify = ssMd5(ssMd5(SS_APP_KEY) + SS_KEY + encryptedData);
const body = JSON.stringify({ app_key: ssMd5(SS_APP_KEY), verify, encrypt_data: encryptedData });
const form = new URLSearchParams();
form.append('data', Buffer.from(body).toString('base64'));
form.append('appid', '27');
form.append('platform', 'android');
form.append('version', VER);
form.append('medium', 'Website');
form.append('token', ssRandomId());
const url = 'https://mbpapi.shegu.net/api/api_client/index/'; {
  try {
    const r = await fetch(url, { method: 'POST', headers: { Platform: 'android', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0' }, body: form.toString(), signal: AbortSignal.timeout(10000) });
    const t = await r.text();
    console.log(`${url} → ${r.status} ct=${r.headers.get('content-type')} head=${t.slice(0, 160).replace(/\n/g, ' ')}`);
  } catch (e) { console.log(`${url} → FAIL ${e.message}`); }
}
