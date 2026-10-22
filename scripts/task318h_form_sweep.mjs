// Task 318h — 2D sweep: FORM version × FORM appid × app_version for downloadurl_v3
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const CryptoJS = createRequire('/home/z/my-project/phoenix-analysis/package.json')('crypto-js');
const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDAxMjIsIm5iZiI6MTc5MjcwMDEyMiwiZXhwIjoxODIzODA0MTQyLCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.S-c_OPZ1ObH13BC_xpej1BiFCBspgu-sQWs5i4s4';
const out = { at: new Date().toISOString(), hits: [], tries: 0 };

const SS_IV = atob('d0VpcGhUbiE=');
const SS_KEY = atob('MTIzZDZjZWRmNjI2ZHk1NDIzM2FhMXc2');
const SS_APP_KEY = atob('bW92aWVib3g=');
function ssEncrypt(str) { return CryptoJS.TripleDES.encrypt(str, CryptoJS.enc.Utf8.parse(SS_KEY), { iv: CryptoJS.enc.Utf8.parse(SS_IV) }).toString(); }
const ssMd5 = (s) => CryptoJS.MD5(s).toString();
const ssRandomId = () => [...Array(32)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

async function ssSend(payloadExtra, formOverride = {}) {
  const payload = { childmode: '0', app_version: '11.5', appid: 'com.tdo.showbox', lang: 'en', expired_date: `${Math.floor(Date.now() / 1e3 + 3600 * 12)}`, platform: 'android', channel: 'Website', uid: JWT, ...payloadExtra };
  const encryptedData = ssEncrypt(JSON.stringify(payload));
  const verify = ssMd5(ssMd5(SS_APP_KEY) + SS_KEY + encryptedData);
  const body = JSON.stringify({ app_key: ssMd5(SS_APP_KEY), verify, encrypt_data: encryptedData });
  const form = new URLSearchParams();
  form.append('data', Buffer.from(body).toString('base64'));
  form.append('appid', '27'); form.append('platform', 'android'); form.append('version', '129');
  form.append('medium', 'Website'); form.append('token', ssRandomId());
  for (const [k, v] of Object.entries(formOverride)) { if (v === null) form.delete(k); else form.set(k, String(v)); }
  out.tries++;
  try {
    const res = await fetch('https://mbpapi.shegu.net/api/api_client/index/', { method: 'POST', headers: { Platform: 'android', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0' }, body: form.toString(), signal: AbortSignal.timeout(12000) });
    const txt = await res.text();
    let j = null; try { j = JSON.parse(txt); } catch { return { parse: txt.slice(0, 50) }; }
    return { code: j.code, msg: String(j.msg || '').slice(0, 40), listLen: j.data?.list?.length };
  } catch (e) { return { error: e.message }; }
}

const dl = { module: 'Movie_downloadurl_v3', mid: 4059, oss: '1', group: '' };
const FORM_VERSIONS = ['129', '130', '131', '132', '135', '140', '150', '160'];
const FORM_APPIDS = ['27', '1', '3', 'com.tdo.showbox', 'com.tdo.moviebox', 'com.febbox.app'];
for (const fv of FORM_VERSIONS) {
  for (const fa of FORM_APPIDS) {
    const r = await ssSend(dl, { version: fv, appid: fa });
    const hit = r.code === 1 || (r.listLen || 0) > 0;
    if (hit) out.hits.push({ fv, fa, ...r });
    // log only first appearance of each msg class
    console.log(`v=${fv} appid=${String(fa).padEnd(18)}`, JSON.stringify(r));
    if (hit) break;
  }
  if (out.hits.length) break;
}
writeFileSync('/tmp/task318h_form_sweep.json', JSON.stringify(out, null, 2));
console.log('HITS:', JSON.stringify(out.hits));
