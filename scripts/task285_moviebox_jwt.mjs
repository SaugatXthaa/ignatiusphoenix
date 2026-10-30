// Task 285 (cont.) — MovieBox JWT chain dig (movie-box.co / h5-api.aoneroom.com)
//
// Measured questions (no guesses, bounded request budget ~12):
//   Q1 What exactly does the x-user header carry on mint (search-suggest)?
//   Q2 What are the JWT header/payload claims — alg, iat, exp, subject — and
//      what is the MEASURED token lifetime vs the source's 1h cache TTL?
//   Q3 Chain semantics: does every API response re-issue x-user (rotation
//      per request), or is search-suggest the only mint point?
//   Q4 Are two consecutive mints identical (stable per IP/device) or fresh?
//   Q5 Is the Bearer actually validated on /subject/play (garbage-token A/B)?
//   Q6 Does the hakunaymatata CDN 429/426 class correlate with Referer
//      (movie-box.co) from this egress — Range request magic bytes?
//
// Output: scripts/task285_moviebox_jwt.json + console report.

const { gotScraping } = await import('got-scraping');
const fs = await import('fs');
const OUT = new URL('./task285_moviebox_jwt.json', import.meta.url).pathname;

const API = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';
const SITE = 'https://movie-box.co';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const calls = [];
async function record(tag, method, url, opts = {}) {
  const t0 = Date.now();
  let r;
  try {
    r = await gotScraping[method.toLowerCase()](url, {
      headers: { 'User-Agent': UA, Accept: 'application/json', ...opts.headers },
      ...(opts.body ? { body: opts.body } : {}),
      timeout: { request: 20000 },
      throwHttpErrors: false,
      ...(opts.redirect ? { redirect: opts.redirect } : {}),
    });
  } catch (e) {
    const rec = { tag, method, url, error: String(e).slice(0, 160), ms: Date.now() - t0 };
    calls.push(rec);
    console.log(`[FAIL] ${tag}: ${rec.error}`);
    return rec;
  }
  let xu = r.headers['x-user'] || null;
  let xuParsed = null;
  if (xu) { try { xuParsed = JSON.parse(xu); } catch { xuParsed = { _raw: String(xu).slice(0, 200) }; } }
  let body = null;
  try { body = JSON.parse(r.body); } catch { body = null; }
  const rec = {
    tag, method, url, status: r.statusCode, ms: Date.now() - t0,
    xUserPresent: !!xu, xUser: xuParsed,
    bodyKeys: body && typeof body === 'object' ? Object.keys(body) : null,
    body, _headers: r.headers,
  };
  calls.push(rec);
  console.log(`[${r.statusCode}] ${tag} (${rec.ms}ms) x-user=${xu ? 'yes' : 'no'}`);
  return rec;
}

function decodeJwt(tok) {
  if (!tok || typeof tok !== 'string') return null;
  const parts = tok.split('.');
  if (parts.length !== 3) return { shape: `not-a-jwt (${parts.length} parts, len=${tok.length})` };
  const dec = (s) => { try { return JSON.parse(Buffer.from(s, 'base64url').toString('utf8')); } catch (e) { return { _err: String(e).slice(0, 80) }; } };
  const header = dec(parts[0]);
  const payload = dec(parts[1]);
  const out = { shape: 'jwt', header, payload, signatureLen: parts[1].length };
  if (payload && payload.iat && payload.exp) {
    out.lifetimeSec = payload.exp - payload.iat;
    out.lifetimeHuman = `${(payload.exp - payload.iat) / 86400}d`;
    out.ageSec = Math.floor(Date.now() / 1000) - payload.iat;
    out.expiresInSeconds = payload.exp - Math.floor(Date.now() / 1000);
  }
  return out;
}

// ---------- Q1: mint via search-suggest ----------
const mint1 = await record('mint-1 search-suggest', 'POST', `${API}/subject/search-suggest`, {
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ keyword: 'a', perPage: 1 }),
});
const tok1 = mint1.xUser?.token || null;
console.log('\n--- x-user fields (mint-1):', mint1.xUser ? Object.keys(mint1.xUser).join(', ') : 'NONE');
const dec1 = decodeJwt(tok1);
console.log('--- JWT decode (mint-1):', JSON.stringify(dec1, null, 2));

// ---------- Q4: is a second mint identical? ----------
const mint2 = await record('mint-2 search-suggest (same egress, seconds later)', 'POST', `${API}/subject/search-suggest`, {
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ keyword: 'a', perPage: 1 }),
});
const tok2 = mint2.xUser?.token || null;
const sameToken = tok1 && tok2 && tok1 === tok2;
console.log(`\n--- mint-1 === mint-2 token? ${sameToken}`);
const dec2 = decodeJwt(tok2);
if (dec1?.payload?.iat && dec2?.payload?.iat) console.log(`--- iat delta: ${dec2.payload.iat - dec1.payload.iat}s`);

const JWT = tok1;

// ---------- Q3: search + play — do they RE-ISSUE x-user? ----------
const search = await record('search Inception (Bearer)', 'POST', `${API}/subject/search`, {
  headers: {
    'Content-Type': 'application/json',
    ...(JWT && { Authorization: `Bearer ${JWT}` }),
    'X-Client-Info': JSON.stringify({ timezone: 'UTC' }),
    'X-Request-Lang': 'en',
  },
  body: JSON.stringify({ keyword: 'Inception', page: 1, perPage: 5, subjectType: 1 }),
});
const items = search.body?.data?.items || [];
console.log(`--- search items: ${items.length}`);
const item = items[0];
console.log(`--- pick: ${item?.subjectId} "${item?.title}" (${item?.releaseDate}) detailPath=${item?.detailPath}`);

let play = null, playUrl = null;
if (item) {
  play = await record('play Inception (Bearer + Referer)', 'GET',
    `${API}/subject/play?subjectId=${item.subjectId}&se=0&ep=0&detailPath=${item.detailPath}&streamSignType=1`,
    { headers: { ...(JWT && { Authorization: `Bearer ${JWT}` }), Referer: `${SITE}/movies/${item.detailPath}` } });
  const streams = play.body?.data?.streams || [];
  console.log(`--- streams: ${streams.length}`);
  playUrl = streams.find((s) => s.url && !s.vipLocked)?.url || null;
  if (playUrl) console.log(`--- first url: ${playUrl.slice(0, 110)}...`);
}

// ---------- Q5: Bearer validation A/B on play ----------
if (item) {
  await record('play NO-Authorization', 'GET',
    `${API}/subject/play?subjectId=${item.subjectId}&se=0&ep=0&detailPath=${item.detailPath}&streamSignType=1`,
    { headers: { Referer: `${SITE}/movies/${item.detailPath}` } });
  await record('play GARBAGE-Bearer', 'GET',
    `${API}/subject/play?subjectId=${item.subjectId}&se=0&ep=0&detailPath=${item.detailPath}&streamSignType=1`,
    { headers: { Authorization: 'Bearer garbage.token.sig', Referer: `${SITE}/movies/${item.detailPath}` } });
}

// ---------- Q6: CDN 429/426 class — Referer correlation (Range magic bytes) ----------
if (playUrl) {
  for (const [tag, hdrs] of [
    ['CDN plain (no Referer)', {}],
    ['CDN + Referer movie-box.co', { Referer: `${SITE}/` }],
  ]) {
    const t0 = Date.now();
    let status = 0, ct = '', magic = '';
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 15000);
      const r = await fetch(playUrl, { headers: { 'User-Agent': UA, Range: 'bytes=0-15', ...hdrs }, signal: ac.signal });
      clearTimeout(timer);
      status = r.status;
      ct = r.headers.get('content-type') || '';
      const buf = Buffer.from(await r.arrayBuffer());
      magic = buf.subarray(0, 4).toString('hex') + ' ' + JSON.stringify(buf.subarray(0, 12).toString('latin1').replace(/[^\x20-\x7e]/g, '.'));
    } catch (e) { magic = String(e).slice(0, 80); }
    console.log(`[${status}] ${tag} (${Date.now() - t0}ms) ct=${ct} magic=${magic}`);
    calls.push({ tag, status, ct, magic, ms: Date.now() - t0 });
  }
}

// ---------- report ----------
console.log('\n================ MOVIEBOX JWT CHAIN — FINDINGS ================');
console.log(`mint-1 status ${mint1.status}; x-user keys: ${mint1.xUser ? Object.keys(mint1.xUser).join(',') : 'none'}`);
console.log(`JWT: ${JSON.stringify(dec1)}`);
console.log(`token stable across mints: ${sameToken}`);
console.log(`search x-user re-issued: ${search.xUserPresent}; play x-user re-issued: ${play?.xUserPresent}`);
const noAuth = calls.find((c) => c.tag === 'play NO-Authorization');
const badAuth = calls.find((c) => c.tag === 'play GARBAGE-Bearer');
console.log(`play no-Auth: ${noAuth?.status}; play garbage-Auth: ${badAuth?.status}`);

fs.writeFileSync(OUT, JSON.stringify({
  when: new Date().toISOString(),
  findings: {
    xUserKeys: mint1.xUser ? Object.keys(mint1.xUser) : [],
    jwt: dec1,
    tokenStableAcrossMints: sameToken,
    searchReissuesXUser: search.xUserPresent,
    playReissuesXUser: play?.xUserPresent || false,
    playNoAuthStatus: noAuth?.status || null,
    playGarbageAuthStatus: badAuth?.status || null,
  },
  calls: calls.map(({ _headers, ...c }) => c),
}, null, 2));
console.log(`saved: ${OUT}`);
