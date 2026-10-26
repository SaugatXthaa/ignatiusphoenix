// Task 359: A/B the master-playlist fetch headers on the new CDN family.
import crypto from 'crypto';

const STELLAR_RIP = 'https://stellar.rip';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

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
  const tmdbId = 27205;
  const watchPath = `/watch/embed/movie/${tmdbId}`;
  const embedPath = `/en${watchPath}`;

  const res = await fetch(STELLAR_RIP + embedPath, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  const jarMap = {};
  for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) { const f = c.split(';')[0]; const i = f.indexOf('='); if (i > 0) jarMap[f.slice(0, i)] = f.slice(i + 1); }
  try { await res.body?.cancel(); } catch {}
  const mergeJar = (r2) => { for (const c of (r2.headers.getSetCookie ? r2.headers.getSetCookie() : [])) { const f = c.split(';')[0]; const i = f.indexOf('='); if (i > 0) jarMap[f.slice(0, i)] = f.slice(i + 1); } };
  const cookieOf = () => Object.entries(jarMap).map(([k, v]) => `${k}=${v}`).join('; ');
  let cookie = cookieOf();

  const sess = await fetch(STELLAR_RIP + '/api/ui/session', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, Cookie: cookie },
    body: JSON.stringify({ path: watchPath, embedPlayback: true }), signal: AbortSignal.timeout(15000),
  });
  mergeJar(sess); cookie = cookieOf();
  const requestToken = (await sess.json()).token;

  const pb = async (body) => {
    const r2 = await fetch(STELLAR_RIP + '/api/ui/playback', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, Cookie: cookie },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
    });
    mergeJar(r2); cookie = cookieOf();
    return r2.json();
  };
  const init = await pb({ mediaId: tmdbId, mediaType: 'movie', tv_slug: '', requestToken });
  const nonce = solveBitPoW(init.pow.challenge, init.pow.difficulty || 18);
  const solved = await pb({ mediaId: tmdbId, mediaType: 'movie', tv_slug: '', requestToken, pow: { challengeId: init.pow.challengeId, nonce } });
  const streamToken = solved.token;
  console.log('tokens ok');

  let su = null;
  for (const src of ['s25', 's10', 's0', 's19', 's8']) {
    const env = await fetch(STELLAR_RIP + '/api/ui/envelope', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, Cookie: cookie },
      body: JSON.stringify({ data: { mediaId: tmdbId, mediaType: 'movie', tv_slug: '', source: src }, endpoint: 'stream-encrypted', requestToken }),
      signal: AbortSignal.timeout(15000),
    });
    if (!env.ok) { console.log('env', src, env.status); await new Promise(r => setTimeout(r, 2000)); continue; }
    const envData = await env.json().catch(() => null);
    if (!envData?.url) continue;
    const opaque = STELLAR_RIP + envData.url + (envData.url.includes('?') ? '&' : '?') + 'requestToken=' + encodeURIComponent(requestToken) + '&token=' + encodeURIComponent(streamToken);
    const sr = await fetch(opaque, { headers: { Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, Cookie: cookie }, signal: AbortSignal.timeout(15000) });
    const sd = await sr.json().catch(() => null);
    const cand = sd?.data?.stream_url;
    if (cand && !String(cand).includes('unavailable')) { su = cand; console.log('got live url from', src); break; }
    await new Promise(r => setTimeout(r, 2000));
  }
  console.log('stream_url:', su);
  if (!su) return;

  const abs = su.startsWith('http') ? su : STELLAR_RIP + su;
  const host = new URL(abs).hostname;
  const combos = [
    ['referer-embed+origin', { 'User-Agent': UA, Referer: STELLAR_RIP + embedPath, Origin: STELLAR_RIP }],
    ['referer-embed only', { 'User-Agent': UA, Referer: STELLAR_RIP + embedPath }],
    ['origin only', { 'User-Agent': UA, Origin: STELLAR_RIP }],
    ['bare UA', { 'User-Agent': UA }],
    ['mobile UA + referer', { 'User-Agent': MOBILE_UA, Referer: STELLAR_RIP + embedPath, Origin: STELLAR_RIP }],
    ['no headers', {}],
  ];
  for (const [name, headers] of combos) {
    try {
      const m = await fetch(abs, { headers, signal: AbortSignal.timeout(10000) });
      const t = m.ok ? await m.text() : '';
      console.log(`${name}: ${m.status} ${t.startsWith('#EXTM3U') ? 'HLS! ' + t.slice(8, 120).replace(/\n/g, ' | ').slice(0, 100) : String(t).slice(0, 60)}`);
    } catch (e) { console.log(`${name}: ERR ${String(e.message).slice(0, 60)}`); }
  }
  console.log('host:', host);
})().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
