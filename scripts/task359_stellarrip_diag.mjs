// Task 359 stellar.rip step-by-step diagnostic (sandbox vantage).
import crypto from 'crypto';
const STELLAR_RIP = 'https://stellar.rip';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function solveBitPoW(challenge, difficulty) {
  const prefix = Buffer.concat([Buffer.from(challenge), Buffer.alloc(1)]);
  for (let nonce = 0; nonce < 50_000_000; nonce++) {
    const h = crypto.createHash('sha256').update(challenge + nonce).digest();
    let bits = 0;
    for (const b of h) {
      if (b === 0) { bits += 8; continue; }
      bits += Math.clz32(b) - 24;
      break;
    }
    if (bits >= difficulty) return nonce;
  }
  return null;
}

(async () => {
  const tmdbId = Number(process.argv[2] || 27205), type = process.argv[3] === 'tv' ? 'tv' : 'movie';
  const watchPath = type === 'tv' ? `/watch/embed/tv/${tmdbId}-1-1` : `/watch/embed/movie/${tmdbId}`;
  const embedPath = `/en${watchPath}`;
  const res = await fetch(STELLAR_RIP + embedPath, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  console.log('embed page:', res.status);
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const cookieJar = setCookies.map(c => c.split(';')[0]).filter(Boolean).join('; ');
  try { await res.body?.cancel(); } catch {}
  console.log('cookies:', cookieJar.slice(0, 80) || 'none');

  const tokRes = await fetch(STELLAR_RIP + '/api/request-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, ...(cookieJar && { Cookie: cookieJar }) },
    body: JSON.stringify({ path: watchPath, embedPlayback: true }),
    signal: AbortSignal.timeout(15000),
  });
  console.log('request-token:', tokRes.status);
  const tokData = await tokRes.json().catch(() => null);
  if (!tokData?.token) { console.log('no token:', JSON.stringify(tokData).slice(0, 200)); return; }
  const requestToken = tokData.token;
  const merged = [cookieJar, ...(tokRes.headers.getSetCookie ? tokRes.headers.getSetCookie().map(c => c.split(';')[0]) : [])].filter(Boolean).join('; ');

  const initRes = await fetch(STELLAR_RIP + '/api/playback-init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, Cookie: merged },
    body: JSON.stringify({ mediaId: tmdbId, mediaType: type, tv_slug: type === 'tv' ? '1-1' : '', requestToken }),
    signal: AbortSignal.timeout(15000),
  });
  console.log('playback-init:', initRes.status);
  const initData = await initRes.json();
  if (!initData.requiresPow) { console.log('unexpected init:', JSON.stringify(initData).slice(0, 200)); return; }
  console.log('PoW difficulty:', initData.pow.difficulty);
  const t0 = Date.now();
  const nonce = solveBitPoW(initData.pow.challenge, initData.pow.difficulty || 18);
  console.log('PoW solved:', nonce !== null, `in ${Date.now() - t0}ms`);
  const solveRes = await fetch(STELLAR_RIP + '/api/playback-init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, Cookie: merged },
    body: JSON.stringify({ mediaId: tmdbId, mediaType: type, tv_slug: type === 'tv' ? '1-1' : '', requestToken, pow: { challengeId: initData.pow.challengeId, nonce: String(nonce) } }),
    signal: AbortSignal.timeout(15000),
  });
  console.log('playback-init(solve):', solveRes.status);
  const solveData = await solveRes.json();
  if (!solveData.token) { console.log('no stream token:', JSON.stringify(solveData).slice(0, 200)); return; }
  const streamToken = solveData.token;
  console.log('stream token acquired');

  // encrypt for the top servers, one at a time, RAW evidence
  for (const src of ['s0', 's2']) {
    const encRes = await fetch(STELLAR_RIP + '/api/encrypt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath, 'User-Agent': UA, Cookie: merged },
      body: JSON.stringify({ data: { mediaId: tmdbId, mediaType: type, tv_slug: type === 'tv' ? '1-1' : '', source: src }, endpoint: 'stream-encrypted', requestToken }),
      signal: AbortSignal.timeout(15000),
    });
    const encBody = await encRes.text();
    console.log(`encrypt ${src}:`, encRes.status, encBody.slice(0, 140));
    if (encRes.status === 429) { console.log('  retry-after:', encRes.headers.get('retry-after')); continue; }
    let encData = null; try { encData = JSON.parse(encBody); } catch {}
    if (encData?.url) {
      const opaque = encData.url + (encData.url.includes('?') ? '&' : '?') + 'requestToken=' + encodeURIComponent(requestToken) + '&token=' + encodeURIComponent(streamToken);
      const streamRes = await fetch(STELLAR_RIP + opaque, { headers: { Referer: STELLAR_RIP + embedPath, 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
      const streamBody = await streamRes.text();
      console.log(`  stream-encrypted:`, streamRes.status, streamBody.slice(0, 160));
      let sd = null; try { sd = JSON.parse(streamBody); } catch {}
      if (sd?.data?.stream_url && !String(sd.data.stream_url).includes('playback-unavailable')) {
        console.log('  STREAM URL:', sd.data.stream_url.slice(0, 100));
        // probe the master with the site headers
        const mres = await fetch(sd.data.stream_url, { headers: { 'User-Agent': UA, Referer: STELLAR_RIP + embedPath, Origin: STELLAR_RIP }, signal: AbortSignal.timeout(12000) });
        const mt = await mres.text();
        console.log('  master probe:', mres.status, JSON.stringify(mt.slice(0, 80)));
      }
    }
    await new Promise(r => setTimeout(r, 3000));
  }
})().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
