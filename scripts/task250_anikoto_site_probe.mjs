// Task 250 probe 2 — the anikoto WEBSITE chain (anikoto.cz + mirrors) end to end:
// search → watch page → data-id → episode list (vrf) → server list (sub/dub) → embed URLs.
// Goal: verify the site works today and find the slug/id bridge from anime.vidy.st's catalog.
import * as cheerio from 'cheerio';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DOMAINS = ['anikoto.cz', 'anikoto.tv', 'anikoto.to', 'anikototv.com', 'anikoto.com'];

async function get(url, referer) {
  try {
    const { gotScraping } = await import('got-scraping');
    const res = await gotScraping.get(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(referer && { Referer: referer }),
      },
      timeout: { request: 15000 },
      throwHttpErrors: false,
      followRedirect: true,
      http2: false,
    });
    return { status: res.statusCode, body: res.body };
  } catch (e) { return { status: 0, body: '', error: String(e.message || e).slice(0, 120) }; }
}

function rc4(key, plaintext) {
  const s = new Array(256);
  for (let n = 0; n < 256; n++) s[n] = n;
  let a = 0;
  for (let n = 0; n < 256; n++) { a = (a + s[n] + key.charCodeAt(n % key.length)) % 256; [s[n], s[a]] = [s[a], s[n]]; }
  a = 0; let n = 0; let out = '';
  for (let r = 0; r < plaintext.length; r++) {
    n = (n + 1) % 256;
    const e = s[n];
    s[n] = s[a = (a + s[n]) % 256];
    s[a] = e;
    out += String.fromCharCode(plaintext.charCodeAt(r) ^ s[(s[n] + s[a]) % 256]);
  }
  return out;
}
const vrf = (id) => Buffer.from(rc4('simple-hash', String(id)), 'binary').toString('base64');

// 1. which domain is alive?
console.log('=== 1. domain liveness ===');
let BASE = null;
for (const d of DOMAINS) {
  const r = await get(`https://${d}/`);
  const cf = /Just a moment|challenge-platform/i.test(r.body || '');
  console.log(`${d}: HTTP ${r.status} len=${(r.body || '').length}${r.error ? ' err=' + r.error : ''}${cf ? ' [CF challenge]' : ''}`);
  if (r.status === 200 && r.body.length > 1000 && !cf && !BASE) BASE = `https://${d}`;
  await sleep(400);
}
if (!BASE) { console.log('NO LIVE ANIKOTO DOMAIN'); process.exit(0); }
console.log('BASE =', BASE);

// 2. search
console.log('\n=== 2. search "jujutsu kaisen" ===');
const sr = await get(`${BASE}/filter?keyword=jujutsu%20kaisen`, `${BASE}/`);
console.log('search status:', sr.status, 'len:', sr.body.length);
const $ = cheerio.load(sr.body);
const cards = [];
$('.item').each((_i, el) => {
  const t = $(el).find('.name.d-title');
  const href = t.attr('href');
  if (href && cards.length < 6) cards.push({ title: (t.text() || '').trim(), href, jp: t.attr('data-jp') || '' });
});
console.log(JSON.stringify(cards, null, 1));
if (!cards.length) { console.log('NO SEARCH CARDS — dump body head:', sr.body.slice(0, 600)); process.exit(0); }

// 3. watch page → data-id (use the exact "Jujutsu Kaisen (TV)" card if present)
const pick = cards.find((c) => /^\/watch\/jujutsu-kaisen-tv/.test(c.href)) || cards[0];
console.log('\n=== 3. watch page ===');
console.log('picking:', pick.href, `(${pick.title})`);
const wr = await get(`${BASE}${pick.href}`, `${BASE}/`);
console.log('watch status:', wr.status, 'len:', wr.body.length);
const idMatch = wr.body.match(/data-id="(\d+)"/);
const watchId = idMatch ? idMatch[1] : null;
console.log('data-id =', watchId);
if (!watchId) {
  // dump context around data-id or watch layout
  const i = wr.body.indexOf('data-id');
  console.log('data-id context:', i >= 0 ? JSON.stringify(wr.body.slice(i - 200, i + 200)) : 'NOT FOUND; body head: ' + JSON.stringify(wr.body.slice(0, 800)));
  process.exit(0);
}

// 4. episode list
await sleep(500);
console.log('\n=== 4. episode list (vrf) ===');
const el = await get(`${BASE}/ajax/episode/list/${watchId}?style=grid&vrf=${encodeURIComponent(vrf(watchId))}`, `${BASE}${pick.href}`);
console.log('ep-list status:', el.status, 'len:', el.body.length);
let epHtml = '';
try { const j = JSON.parse(el.body); epHtml = j.result || ''; console.log('json status:', j.status, 'result len:', epHtml.length); } catch { epHtml = el.body; }
const $$ = cheerio.load(epHtml);
const eps = [];
$$('a[data-ids]').each((_i, e2) => { if (eps.length < 4) eps.push({ num: $$(e2).attr('data-num'), slug: $$(e2).attr('data-slug'), ids: $$(e2).attr('data-ids') }); });
console.log('episodes found:', $$('a[data-ids]').length, JSON.stringify(eps));
const ep1 = eps.find((e2) => String(e2.num) === '1') || eps[0];
if (!ep1) { console.log('NO EPISODES'); process.exit(0); }

// 5. server list
await sleep(500);
console.log('\n=== 5. server list ===');
const sl = await get(`${BASE}/ajax/server/list?servers=${encodeURIComponent(ep1.ids)}`, `${BASE}${pick.href}/ep-1`);
console.log('server-list status:', sl.status, 'len:', sl.body.length);
let svHtml = '';
try { const j = JSON.parse(sl.body); svHtml = j.result || ''; } catch { svHtml = sl.body; }
const $$$ = cheerio.load(svHtml);
const servers = [];
$$$('.type').each((_i, te) => {
  const type = $$$(te).attr('data-type') || 'sub';
  $$$(te).find('li[data-link-id]').each((_j, li) => {
    servers.push({ type, name: $$$(li).text().trim(), linkId: $$$(li).attr('data-link-id') });
  });
});
console.log('servers:', JSON.stringify(servers, null, 1).slice(0, 1200));
if (!servers.length) { console.log('NO SERVERS; result head:', JSON.stringify(svHtml.slice(0, 500))); process.exit(0); }

// 6. resolve embed URLs (first 2 sub + 2 dub)
await sleep(500);
console.log('\n=== 6. embed URLs ===');
const chosen = [
  ...servers.filter((s) => s.type === 'sub').slice(0, 2),
  ...servers.filter((s) => s.type === 'dub').slice(0, 2),
];
for (const s of chosen) {
  const er = await get(`${BASE}/ajax/server?get=${encodeURIComponent(s.linkId)}`, `${BASE}${pick.href}/ep-1`);
  let url = null;
  try { const j = JSON.parse(er.body); url = j?.result?.url || null; } catch { /* html */ }
  console.log(`[${s.type}] ${s.name}: HTTP ${er.status} → ${url ? url.slice(0, 140) : 'null'}`);
  await sleep(500);
}
console.log('\nDONE — site chain verified');
