// Task 359 stellar.rip NEW-protocol chain diagnostic (sandbox vantage).
// Protocol RE'd from the live 2026-10 bundles: /api/ui/session → /api/ui/playback
// (PoW) → /api/ui/envelope{endpoint:'stream-encrypted'} → /api/stream-encrypted.
import crypto from 'crypto';

const STELLAR_RIP = 'https://stellar.rip';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// catalog from the live bundle (priority order): top-5 confirmed 4K
const SERVERS = ['s25', 's10', 's0', 's2', 's19', 's13', 's6', 's7', 's8'];

function solveBitPoW(challenge, difficulty) {
  for (let nonce = 0; nonce < 50_000_000; nonce++) {
    const h = crypto.createHash('sha256').update(challenge + nonce).digest();
    let bits = 0;
    for (const b of h) {
      if (b === 0) { bits += 8; continue; }
      bits += Math.clz32(b) - 24;
      break;
    }
    if (bits >= difficulty) return String(nonce);
  }
  return null;
}

(async () => {
  const [,, argId, argType] = process.argv;
  const tmdbId = Number(argId || 27205);
  const type = argType === 'tv' ? 'tv' : 'movie';
  const season = type === 'tv' ? 1 : null, episode = type === 'tv' ? 1 : null;
  const watchPath = type === 'tv' ? `/watch/embed/tv/${tmdbId}-${season}-${episode}` : `/watch/embed/movie/${tmdbId}`;
  const embedPath = `/en${watchPath}`;
  const tv_slug = type === 'tv' ? `${season}-${episode}` : '';

  const res = await fetch(STELLAR_RIP + embedPath, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  console.log('embed page:', res.status);
  const jar = (res.headers.getSetCookie ? res.headers.getSetCookie() : []).map(c => c.split(';')[0]).filter(Boolean);
  try { await res.body?.cancel(); } catch {}
  let jarMap = {};
  for (const c of jar) { const i = c.indexOf('='); if (i > 0) jarMap[c.slice(0, i)] = c.slice(i + 1); }
  const mergeJar = (resp) => {
    for (const c of (resp.headers.getSetCookie ? resp.headers.getSetCookie() : [])) {
      const first = c.split(';')[0];
      const i = first.indexOf('=');
      if (i > 0) jarMap[first.slice(0, i)] = first.slice(i + 1);
    }
  };
  const cookieOf = () => Object.entries(jarMap).map(([k, v]) => `${k}=${v}`).join('; ');
  let cookie = cookieOf();

  const sess = await fetch(STELLAR_RIP + '/api/ui/session', {
    method: 'POST', credentials: 'omit',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, ...(cookie && { Cookie: cookie }) },
    body: JSON.stringify({ path: watchPath, embedPlayback: true }),
    signal: AbortSignal.timeout(15000),
  });
  console.log('ui/session:', sess.status);
  mergeJar(sess); cookie = cookieOf();
  const sessData = await sess.json().catch(() => null);
  if (!sessData?.token) { console.log('session body:', JSON.stringify(sessData).slice(0, 200)); return; }
  const requestToken = sessData.token;
  console.log('requestToken acquired:', String(requestToken).slice(0, 40) + '…');

  const playback = async (body) => {
    const r = await fetch(STELLAR_RIP + '/api/ui/playback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
    });
    mergeJar(r); cookie = cookieOf();
    return r;
  };

  let init = await (await playback({ mediaId: tmdbId, mediaType: type, tv_slug, requestToken })).json();
  if (!init.success || !init.requiresPow) { console.log('init:', JSON.stringify(init).slice(0, 200)); return; }
  console.log('PoW difficulty:', init.pow.difficulty);
  const t0 = Date.now();
  const nonce = solveBitPoW(init.pow.challenge, init.pow.difficulty || 18);
  console.log('PoW solved:', nonce != null, `in ${Date.now() - t0}ms`);
  const solved = await (await playback({ mediaId: tmdbId, mediaType: type, tv_slug, requestToken, pow: { challengeId: init.pow.challengeId, nonce } })).json();
  if (!solved.success || !solved.token) { console.log('solve:', JSON.stringify(solved).slice(0, 200)); return; }
  const streamToken = solved.token;
  console.log('streamToken acquired');

  let delivered = 0;
  for (const src of SERVERS) {
    const env = await fetch(STELLAR_RIP + '/api/ui/envelope', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify({ data: { mediaId: tmdbId, mediaType: type, tv_slug, source: src }, endpoint: 'stream-encrypted', requestToken }),
      signal: AbortSignal.timeout(15000),
    });
    if (!env.ok) { console.log(`envelope ${src}:`, env.status); await new Promise(r => setTimeout(r, 2500)); continue; }
    const envData = await env.json().catch(() => null);
    if (!envData?.url) { console.log(`envelope ${src}: no url`, JSON.stringify(envData).slice(0, 120)); continue; }
    const opaque = STELLAR_RIP + envData.url + (envData.url.includes('?') ? '&' : '?') + 'requestToken=' + encodeURIComponent(requestToken) + '&token=' + encodeURIComponent(streamToken);
    const sr = await fetch(opaque, { headers: { Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, ...(cookie && { Cookie: cookie }) }, signal: AbortSignal.timeout(15000) });
    const sd = await sr.json().catch(() => null);
    const su = sd?.data?.stream_url;
    if (!sd?.success || !su || String(su).includes('playback-unavailable')) {
      console.log(`stream ${src}:`, sr.status, su ? 'unavailable' : JSON.stringify(sd).slice(0, 120));
    } else {
      const abs = su.startsWith('http') ? su : STELLAR_RIP + su;
      const mres = await fetch(abs, { headers: { 'User-Agent': UA, Referer: STELLAR_RIP + embedPath, Origin: STELLAR_RIP }, signal: AbortSignal.timeout(12000) });
      const mt = mres.ok ? await mres.text() : '';
      const variants = (mt.match(/RESOLUTION=\d+x(\d+)/g) || []).join(',');
      const hasSubs = /#EXT-X-MEDIA.*SUBTITLES|TYPE=SUBTITLES/.test(mt);
      const hasAudio = /TYPE=AUDIO/.test(mt);
      console.log(`stream ${src}: ${sr.status === 200 && mt.startsWith('#EXTM3U') ? 'HLS OK' : mres.status} ${variants} subs=${hasSubs} audio=${hasAudio} ${abs.slice(0, 70)}`);
      if (mres.ok && mt.startsWith('#EXTM3U')) delivered++;
    }
    await new Promise(r => setTimeout(r, 2500)); // client pacing ≈6/min … use 2.5s → ~14/min? keep ≤6: 10s
  }
  console.log('DELIVERED:', delivered, 'of', SERVERS.length);
})().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
