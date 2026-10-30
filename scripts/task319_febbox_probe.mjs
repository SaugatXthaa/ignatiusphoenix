// Task 319 — febbox end-to-end re-verification with the FRESH ui JWT (uid 1710330, minted 2026-10-22T22:29Z).
// Phase 1: direct upstream probes — has ANY of the Task-318 gates healed?
//   ① fem gateway /info + /movie?ui=   ② shegu module API (Movie_detail anon + downloadurl w/ cookie)
//   ③ febbox.com console video_quality_list w/ fresh JWT + fresh share chain
//   ④ showbox.media anonymous share chain (the known-good mapping leg)
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const CryptoJS = require('crypto-js');

const JWT = process.env.FEBBOX_COOKIE || '';
if (!JWT) { console.error('FEBBOX_COOKIE env required'); process.exit(2); }
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const out = { at: new Date().toISOString(), jwtTail: JWT.slice(-8) };

// ─── ShowBox/febbox app-class TripleDES protocol (byte-identical constants to cinecat.cjs/Aether.js) ───
const SS_IV = atob('d0VpcGhUbiE=');
const SS_KEY = atob('MTIzZDZjZWRmNjI2ZHk1NDIzM2FhMXc2');
const SS_APP_KEY = atob('bW92aWVib3g=');
const SS_APP_ID = atob('Y29tLnRkby5zaG93Ym94');
const ssEncrypt = (s) => CryptoJS.TripleDES.encrypt(s, CryptoJS.enc.Utf8.parse(SS_KEY), { iv: CryptoJS.enc.Utf8.parse(SS_IV) }).toString();
const ssMd5 = (s) => CryptoJS.MD5(s).toString();
const ssRandomId = () => [...Array(32)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

async function ssSend(data, uid, host) {
  const payload = { childmode: '0', app_version: '11.5', appid: SS_APP_ID, lang: 'en',
    expired_date: `${Math.floor(Date.now() / 1e3 + 3600 * 12)}`, platform: 'android', channel: 'Website', uid: uid || '', ...data };
  const encryptedData = ssEncrypt(JSON.stringify(payload));
  const verify = ssMd5(ssMd5(SS_APP_KEY) + SS_KEY + encryptedData);
  const body = JSON.stringify({ app_key: ssMd5(SS_APP_KEY), verify, encrypt_data: encryptedData });
  const form = new URLSearchParams();
  form.append('data', Buffer.from(body).toString('base64'));
  form.append('appid', '27'); form.append('platform', 'android'); form.append('version', '129');
  form.append('medium', 'Website'); form.append('token', ssRandomId());
  try {
    const res = await fetch(host, { method: 'POST', headers: { Platform: 'android', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0' }, body: form.toString(), signal: AbortSignal.timeout(15000) });
    const txt = await res.text();
    try { const j = JSON.parse(txt); return { status: res.status, code: j.code, msg: String(j.msg || '').slice(0, 80), listLen: j.data?.list?.length, menuLen: j.data?.menu?.length }; }
    catch { return { status: res.status, parseError: String(txt).slice(0, 80) }; }
  } catch (e) { return { error: e?.message }; }
}

// ─── ① fem gateway ───
console.log('① FEM GATEWAY (fembox.aether.cx)');
out.fem = {};
try {
  const r = await fetch('https://fembox.aether.cx/info/movie/27205', { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': UA, Accept: 'application/json' } });
  const j = await r.json().catch(() => null);
  out.fem.info = { status: r.status, superstream: j?.superstream?.id ?? null, tmdb: j?.tmdb?.id ?? null };
  console.log('  /info/movie/27205 →', JSON.stringify(out.fem.info));
} catch (e) { out.fem.info = { error: e.message }; console.log('  /info failed:', e.message); }
for (const ui of [JWT, '']) {
  const tag = ui ? 'freshJWT' : 'anon';
  try {
    const r = await fetch(`https://fembox.aether.cx/movie/4059?ui=${encodeURIComponent(ui)}`, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': UA, Accept: 'application/json' } });
    const txt = await r.text();
    let j = null; try { j = JSON.parse(txt); } catch {}
    out.fem[`movie_${tag}`] = { status: r.status, sources: j?.sources?.length ?? null, subs: j?.subtitles?.length ?? null, body: j ? undefined : txt.slice(0, 80) };
    console.log(`  /movie/4059?ui=${tag} →`, JSON.stringify(out.fem[`movie_${tag}`]));
  } catch (e) { out.fem[`movie_${tag}`] = { error: e.message }; console.log(`  /movie/${tag} failed:`, e.message); }
}

// ─── ② shegu module API ───
console.log('② SHEGU MODULE API');
out.shegu = {};
for (const host of ['https://mbpapi.shegu.net/api/api_client/index/', 'https://showbox.shegu.net/api/api_client/index/']) {
  const hostTag = host.includes('mbpapi') ? 'mbpapi' : 'showbox';
  out.shegu[`${hostTag}_detail_anon`] = await ssSend({ module: 'Movie_detail', mid: 4059, oss: '1', group: '' }, '', host);
  console.log(`  ${hostTag} Movie_detail anon →`, JSON.stringify(out.shegu[`${hostTag}_detail_anon`]));
  out.shegu[`${hostTag}_dl_jwt`] = await ssSend({ module: 'Movie_downloadurl_v3', mid: 4059, oss: '1', group: '' }, JWT, host);
  console.log(`  ${hostTag} Movie_downloadurl_v3 +freshJWT →`, JSON.stringify(out.shegu[`${hostTag}_dl_jwt`]));
  out.shegu[`${hostTag}_dl_anon`] = await ssSend({ module: 'Movie_downloadurl_v3', mid: 4059, oss: '1', group: '' }, '', host);
  console.log(`  ${hostTag} Movie_downloadurl_v3 anon →`, JSON.stringify(out.shegu[`${hostTag}_dl_anon`]));
}

// ─── ④ showbox.media anonymous share chain (fresh fid/share_key for ③) ───
console.log('③ SHOWBOX SHARE CHAIN (anon) → ④ FEBBOX CONSOLE with fresh JWT');
out.share = {};
try {
  const sr = await fetch('https://showbox.media/search?keyword=Inception', { headers: { 'User-Agent': UA, Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: 'https://showbox.media/' }, signal: AbortSignal.timeout(15000) });
  const sj = await sr.json().catch(() => null);
  const hit = sj?.data?.list?.find((x) => /inception/i.test(x?.title || '')) || sj?.data?.list?.[0];
  out.share.search = { status: sr.status, first: hit ? { mid: hit.mid ?? hit.id, title: hit.title } : null };
  console.log('  search →', JSON.stringify(out.share.search));
  if (hit) {
    const mid = hit.mid ?? hit.id;
    const lr = await fetch(`https://showbox.media/movie/${mid}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    const html = await lr.text();
    const linkMatch = html.match(/febbox\.com\/share\/([A-Za-z0-9]+)/);
    out.share.shareLink = { status: lr.status, code: linkMatch ? linkMatch[1] : null };
    console.log('  share_link →', JSON.stringify(out.share.shareLink));
    if (linkMatch) {
      const code = linkMatch[1];
      const fr = await fetch(`https://www.febbox.com/file/file_share_list?share_key=${code}&parent_id=0&lang=en`, { headers: { 'User-Agent': UA, Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: `https://www.febbox.com/share/${code}` }, signal: AbortSignal.timeout(15000) });
      const fj = await fr.json().catch(() => null);
      const files = fj?.data?.list || [];
      out.share.fileShareList = { status: fr.status, code: fj?.code, files: files.length, first: files[0] ? { fid: files[0].fid ?? files[0].id, name: String(files[0].file_name || files[0].name || '').slice(0, 60) } : null };
      console.log('  file_share_list →', JSON.stringify(out.share.fileShareList));
      const fid = files[0]?.fid ?? files[0]?.id;
      if (fid) {
        out.share.fid = fid; out.share.shareKey = code;
        for (const [tag, cookie] of [['freshJWT', `ui=${JWT}`], ['anon', '']]) {
          const qr = await fetch(`https://www.febbox.com/console/video_quality_list?fid=${fid}&share_key=${code}&lang=en`, { headers: { 'User-Agent': UA, Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: `https://www.febbox.com/share/${code}`, Cookie: cookie }, signal: AbortSignal.timeout(15000) });
          const qt = await qr.text();
          let qj = null; try { qj = JSON.parse(qt); } catch {}
          out.share[`quality_${tag}`] = { status: qr.status, code: qj?.code, msg: String(qj?.msg || '').slice(0, 60), login: qj?.data?.login ?? qj?.login ?? null, hasHtml: !!qj?.html, listLen: qj?.data?.list?.length ?? null };
          console.log(`  video_quality_list ${tag} →`, JSON.stringify(out.share[`quality_${tag}`]));
        }
      }
    }
  }
} catch (e) { out.share.error = e.message; console.log('  share chain failed:', e.message); }

writeFileSync('/tmp/task319_phase1.json', JSON.stringify(out, null, 2));
console.log('DONE → /tmp/task319_phase1.json');
