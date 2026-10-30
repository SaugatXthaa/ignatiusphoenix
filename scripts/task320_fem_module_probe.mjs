// Task 320 — anime TV hunt part 2: does the MODULE rung (TV_downloadurl_v3)
// rescue the TV windows the gateway misses? Compare movie vs TV module APIs
// for the measured titles. Uses the same crypto as cinecat.cjs legFem.
import CryptoJS from 'crypto-js';
const SS_IV = atob('d0VpcGhUbiE=');
const SS_KEY = atob('MTIzZDZjZWRmNjI2ZHk1NDIzM2FhMXc2');
const SS_APP_KEY = atob('bW92aWVib3g=');
const SS_APP_ID = atob('Y29tLnRkby5zaG93Ym94');
const URLS = ['https://showbox.shegu.net/api/api_client/index/', 'https://mbpapi.shegu.net/api/api_client/index/'];
const UI = '1710330'; // uid rides as token in module payloads
const enc = (s) => CryptoJS.TripleDES.encrypt(s, CryptoJS.enc.Utf8.parse(SS_KEY), { iv: CryptoJS.enc.Utf8.parse(SS_IV) }).toString();
const md5 = (s) => CryptoJS.MD5(s).toString();
const rid = () => [...Array(32)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
async function ssSend(data) {
  let last = null;
  for (const u of URLS) {
    const payload = { childmode: '0', app_version: '11.5', appid: SS_APP_ID, lang: 'en', expired_date: `${Math.floor(Date.now() / 1e3 + 3600 * 12)}`, platform: 'android', channel: 'Website', uid: UI, ...data };
    const ed = enc(JSON.stringify(payload));
    const verify = md5(md5(SS_APP_KEY) + SS_KEY + ed);
    const body = JSON.stringify({ app_key: md5(SS_APP_KEY), verify, encrypt_data: ed });
    const form = new URLSearchParams();
    form.append('data', Buffer.from(body).toString('base64'));
    form.append('appid', '27'); form.append('platform', 'android'); form.append('version', '129');
    form.append('medium', 'Website'); form.append('token', rid());
    try {
      const r = await fetch(u, { method: 'POST', headers: { Platform: 'android', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0' }, body: form.toString(), signal: AbortSignal.timeout(12000) });
      const t = await r.text();
      try { const j = JSON.parse(t); return { host: u.split('/')[2], status: r.status, ...j }; } catch { last = { host: u.split('/')[2], status: r.status, parse: t.slice(0, 60) }; }
    } catch (e) { last = { host: u.split('/')[2], err: e.message }; }
  }
  return last;
}
const dump = (tag, r) => {
  const list = r?.data?.list;
  console.log(`${tag}: host=${r?.host} code=${r?.code} ${r?.code === 1 && Array.isArray(list) ? `qualities=${list.length} [${list.map(q => q.real_quality || q.quality).join(',')}]` : `msg=${String(r?.msg || r?.parse || r?.err || '').slice(0, 70)}`}`);
};
// movies (control)
dump('MOVIE Inception (mid=27205)', await ssSend({ module: 'Movie_downloadurl_v3', mid: 27205, oss: '1', group: '' }));
// TV via superstream tid
dump('TV Breaking Bad (tid=125) 1x1', await ssSend({ module: 'TV_downloadurl_v3', tid: 125, season: 1, episode: 1, oss: '1', group: '' }));
dump('TV Frieren (tid=21088) 1x1', await ssSend({ module: 'TV_downloadurl_v3', tid: 21088, season: 1, episode: 1, oss: '1', group: '' }));
dump('TV One Piece (tid=39) 21x1', await ssSend({ module: 'TV_downloadurl_v3', tid: 39, season: 21, episode: 1, oss: '1', group: '' }));
dump('TV One Piece (tid=39) 1x1', await ssSend({ module: 'TV_downloadurl_v3', tid: 39, season: 1, episode: 1, oss: '1', group: '' }));
// Dan Da Dan: /info 404s on the gateway — is there a GetTVList search path? try direct tid guess is impossible; check detail
dump('TV Dan Da Dan detail probe', await ssSend({ module: 'TV_detail_v3', tid: 229672, oss: '1', group: '' }));
