// Task 318e — febbox auth shape hunt: header/query/web-domain variants
import { writeFileSync } from 'node:fs';
import { gotScraping } from 'got-scraping';
import { createRequire } from 'node:module';
const CryptoJS = createRequire('/home/z/my-project/phoenix-analysis/package.json')('crypto-js');

const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDAxMjIsIm5iZiI6MTc5MjcwMDEyMiwiZXhwIjoxODIzODA0MTQyLCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.S-c_OPZ1ObH13BC_xpej1BiFCBspgu-sQWs5i4s4';
const NUMUID = '1710330';
const HEXTOK = '9cdf1811eec4bde5d0b3b86b43150c6d';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const out = { at: new Date().toISOString() };

// A) video_quality_list auth variants (share_key present — real fid)
const FID = 2605016, SHARE = 'Bp1Hw1MK';
const variants = [
  ['cookie+query-token', { qs: `&token=${HEXTOK}`, headers: { Cookie: `ui=${JWT}` } }],
  ['cookie+query-jwt', { qs: `&token=${JWT}`, headers: { Cookie: `ui=${JWT}` } }],
  ['bearer', { qs: '', headers: { Authorization: `Bearer ${JWT}` } }],
  ['cookie-ui+token', { qs: '', headers: { Cookie: `ui=${JWT}; token=${HEXTOK}` } }],
  ['cookie-jwt+uid-q', { qs: `&uid=${NUMUID}`, headers: { Cookie: `ui=${JWT}` } }],
];
out.vqVariants = [];
for (const [name, v] of variants) {
  try {
    const r = await gotScraping.get(`https://www.febbox.com/console/video_quality_list?fid=${FID}&share_key=${SHARE}${v.qs}`, {
      headers: { 'User-Agent': UA, Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: `https://www.febbox.com/share/${SHARE}`, ...v.headers },
      timeout: { request: 15000 }, throwHttpErrors: false,
    });
    let j = null; try { j = JSON.parse(r.body); } catch {}
    out.vqVariants.push({ name, status: r.statusCode, code: j?.code, msg: String(j?.msg || '').slice(0, 40), login: j?.data?.login ?? j?.login, hasHtml: !!j?.html });
  } catch (e) { out.vqVariants.push({ name, error: e.message }); }
  console.log(out.vqVariants.at(-1));
}

// B) www.febbox.com module API (web-domain app class) with cookie
const SS_IV = atob('d0VpcGhUbiE=');
const SS_KEY = atob('MTIzZDZjZWRmNjI2ZHk1NDIzM2FhMXc2');
const SS_APP_KEY = atob('bW92aWVib3g=');
function ssEncrypt(str) { return CryptoJS.TripleDES.encrypt(str, CryptoJS.enc.Utf8.parse(SS_KEY), { iv: CryptoJS.enc.Utf8.parse(SS_IV) }).toString(); }
const ssMd5 = (s) => CryptoJS.MD5(s).toString();
const ssRandomId = () => [...Array(32)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
async function ssSend(payloadExtra, host, withCookie) {
  const payload = { childmode: '0', app_version: '11.5', appid: 'com.tdo.showbox', lang: 'en', expired_date: `${Math.floor(Date.now() / 1e3 + 3600 * 12)}`, platform: 'android', channel: 'Website', uid: JWT, ...payloadExtra };
  const encryptedData = ssEncrypt(JSON.stringify(payload));
  const verify = ssMd5(ssMd5(SS_APP_KEY) + SS_KEY + encryptedData);
  const body = JSON.stringify({ app_key: ssMd5(SS_APP_KEY), verify, encrypt_data: encryptedData });
  const form = new URLSearchParams();
  form.append('data', Buffer.from(body).toString('base64'));
  form.append('appid', '27'); form.append('platform', 'android'); form.append('version', '129');
  form.append('medium', 'Website'); form.append('token', ssRandomId());
  try {
    const res = await fetch(host, { method: 'POST', headers: { Platform: 'android', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0', ...(withCookie ? { Cookie: `ui=${JWT}` } : {}) }, body: form.toString(), signal: AbortSignal.timeout(15000) });
    const txt = await res.text();
    try { const j = JSON.parse(txt); return { status: res.status, code: j.code, msg: String(j.msg || '').slice(0, 40), listLen: j.data?.list?.length }; }
    catch { return { status: res.status, parseError: txt.slice(0, 60) }; }
  } catch (e) { return { error: e.message }; }
}
out.webModuleApi = await ssSend({ module: 'Movie_downloadurl_v3', mid: 4059, oss: '1', group: '' }, 'https://www.febbox.com/api/api_client/index/', true);
console.log('webModuleApi:', JSON.stringify(out.webModuleApi));

// C) mbpapi downloadurl with cookie header too
out.mbpWithCookie = await ssSend({ module: 'Movie_downloadurl_v3', mid: 4059, oss: '1', group: '' }, 'https://mbpapi.shegu.net/api/api_client/index/', true);
console.log('mbpWithCookie:', JSON.stringify(out.mbpWithCookie));

writeFileSync('/tmp/task318e_auth_hunt.json', JSON.stringify(out, null, 2));
console.log('DONE');
