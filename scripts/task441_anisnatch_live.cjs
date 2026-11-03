#!/usr/bin/env node
// Task 441: replicate the site's exact browser search flow with TODAY's page values.
// Diagnostic only — mirrors anisnatch.cjs's cipher inline.
const BASE = 'https://anisnatch.top';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function b64utf8(str) { return Buffer.from(str, 'utf8').toString('base64'); }
function toHexNoPad(str) { let o = ''; for (let i = 0; i < str.length; i++) o += str.charCodeAt(i).toString(16); return o; }
function substRound(str, dir, charset) {
  const L = charset.length;
  let g = '';
  for (let b = 0; b < str.length; b++) {
    const ch = str[b];
    const pos = charset.indexOf(ch);
    if (pos === -1) { g += ch; continue; }
    let w;
    if (dir > 0) w = (charset[pos + 5] !== undefined) ? pos + 5 : 5 - (L - pos);
    else w = (charset[pos - 5] !== undefined) ? pos - 5 : L + pos - 5;
    g += charset[w];
  }
  return g.split('').reverse().join('');
}
function subst(str, dir, rounds, charset) { let e = str; for (let k = 0; k < rounds; k++) e = substRound(e, dir, charset); return e; }
function encryptPayload(str, charset) {
  const hex = toHexNoPad(b64utf8(str));
  const a = 1 + Math.floor(Math.random() * 10);
  const b = 1 + Math.floor(Math.random() * 10);
  return subst(subst(hex, 1, a, charset) + 'strSMCconvert' + a, 1, b, charset);
}
function checksum(str) { let r = 0; for (let i = 0; i < str.length; i++) r += str.charCodeAt(i); return String(r); }
function xorDecode(configTokenB64, metaToken, version, serverTime) {
  const raw = Buffer.from(configTokenB64, 'base64').toString('binary');
  const key = metaToken + version + String(serverTime);
  let out = '';
  for (let c = 0; c < raw.length; c++) out += String.fromCharCode(raw.charCodeAt(c) ^ key.charCodeAt(c % key.length));
  return JSON.parse(out);
}

(async () => {
  // 1. fresh page (got-scraping — plain fetch 403s on this host)
  const { gotScraping } = await import('got-scraping');
  const res = await gotScraping.get(BASE + '/home', {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  const html = res.body;
  const pick = (re) => { const m = html.match(re); return m ? m[1] : null; };
  const configToken = pick(/configToken\s*=\s*'([^']+)'/);
  const serverTime = Number(pick(/serverTime\s*=\s*(\d+)/));
  const version = pick(/version\s*=\s*'([^']+)'/);
  const metaToken = pick(/<meta name="token" content="([^"]+)"/);
  console.log('page:', res.status, 'version=' + version, 'serverTime=' + serverTime, 'configToken=' + (configToken ? configToken.length + 'B' : 'MISSING'), 'metaToken=' + (metaToken ? metaToken.length + 'B' : 'MISSING'));
  if (!configToken || !serverTime || !metaToken) { console.log('page extract failed'); process.exit(1); }

  // 2. decode config
  let cfg;
  try { cfg = xorDecode(configToken, metaToken, version, serverTime); }
  catch (e) { console.log('config decode FAILED:', e.message); process.exit(1); }
  const charset = cfg.key, marker = Buffer.from(cfg.mark);
  console.log('config decoded: charset len=' + charset.length + ' mark len=' + marker.length);
  console.log('charset head shape:', JSON.stringify(charset.slice(0, 12)).replace(/[\u{1F300}-\u{1FAFF}]/gu, (m) => 'E'));

  // 3. build wire body for the search
  const now = Date.now() / 1000 + (serverTime - (Date.now() / 1000) + 60); // accurateNow with loadClock≈now
  const payload = JSON.stringify({ keyword: 'naruto', page: 1 });
  const s = encryptPayload(payload, charset);
  const token = encryptPayload(String(Math.floor(now + 500)), charset);
  const chunks = [];
  for (let i = 0; i < s.length; i += 25) chunks.push(s.substring(i, i + 25));
  const pairs = chunks.map((data, id) => ({ id, data }));
  const data = [], key = [];
  while (pairs.length > 0) { const idx = Math.floor(Math.random() * pairs.length); const p = pairs.splice(idx, 1)[0]; data.push(p.data); key.push(p.id); }
  const body = JSON.stringify({ data, key, token, authenticator: checksum(token) });

  // 4. POST to api/search/<ts>
  const url = `${BASE}/api/search/${Math.floor(now)}`;
  const r2 = await fetch(url, {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Referer: BASE + '/home', 'Accept-Language': 'en-US' },
    signal: AbortSignal.timeout(20000),
  });
  const buf = Buffer.from(await r2.arrayBuffer());
  console.log('POST', r2.status, buf.length + 'B');
  const mIdx = buf.indexOf(marker);
  if (mIdx < 0) { console.log('marker NOT found in reply; head:', buf.slice(0, 80).toString('hex')); process.exit(1); }
  const tail = buf.slice(mIdx + marker.length);
  const xored = Buffer.alloc(tail.length);
  for (let i = 0; i < tail.length; i++) xored[i] = tail[i] ^ checksum(token).charCodeAt(i % checksum(token).length);
  const zlib = require('zlib');
  const text = zlib.gunzipSync(xored).toString('utf8');
  const out = JSON.parse(text);
  const list = (out.data && out.data.anime) || [];
  console.log('reply: success=' + out.success + ' kw=' + JSON.stringify(out.data && out.data.keyword) + ' anime n=' + (Array.isArray(list) ? list.length : '?'));
  if (Array.isArray(list) && list[0]) console.log('first:', JSON.stringify({ id: list[0].id, t: list[0].title || list[0].title_en, al: list[0].al }).slice(0, 140));
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
