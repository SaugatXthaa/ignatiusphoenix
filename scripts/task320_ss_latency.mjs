import CryptoJS from 'crypto-js';
const SS_IV = atob('d0VpcGhUbiE='), SS_KEY = atob('MTIzZDZjZWRmNjI2ZHk1NDIzM2FhMXc2');
const SS_APP_KEY = atob('bW92aWVib3g='), SS_APP_ID = atob('Y29tLnRkby5zaG93Ym94');
const URLS = ['https://showbox.shegu.net/api/api_client/index/', 'https://mbpapi.shegu.net/api/api_client/index/'];
const enc = (s) => CryptoJS.TripleDES.encrypt(s, CryptoJS.enc.Utf8.parse(SS_KEY), { iv: CryptoJS.enc.Utf8.parse(SS_IV) }).toString();
const md5 = (s) => CryptoJS.MD5(s).toString();
const rid = () => [...Array(32)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
for (const u of URLS) {
  const payload = { childmode: '0', app_version: '11.5', appid: SS_APP_ID, lang: 'en', expired_date: `${Math.floor(Date.now() / 1e3 + 3600 * 12)}`, platform: 'android', channel: 'Website', uid: '1710330', module: 'TV_downloadurl_v3', tid: 21088, season: 1, episode: 1, oss: '1', group: '' };
  const ed = enc(JSON.stringify(payload));
  const form = new URLSearchParams();
  form.append('data', Buffer.from(JSON.stringify({ app_key: md5(SS_APP_KEY), verify: md5(md5(SS_APP_KEY) + SS_KEY + ed), encrypt_data: ed })).toString('base64'));
  form.append('appid', '27'); form.append('platform', 'android'); form.append('version', '129'); form.append('medium', 'Website'); form.append('token', rid());
  const t0 = Date.now();
  try {
    const r = await fetch(u, { method: 'POST', headers: { Platform: 'android', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0' }, body: form.toString(), signal: AbortSignal.timeout(9000) });
    const t = await r.text();
    let verdict; try { const j = JSON.parse(t); verdict = `code=${j.code} msg=${String(j.msg||'').slice(0,40)}`; } catch { verdict = `non-JSON (${String(t).slice(0,40)})`; }
    console.log(`${u.split('/')[2]}: ${Date.now()-t0}ms http=${r.status} ${verdict}`);
  } catch (e) { console.log(`${u.split('/')[2]}: ${Date.now()-t0}ms ERR ${e.message}`); }
}
