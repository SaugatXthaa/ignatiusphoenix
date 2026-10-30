// Task 250 probe 5 — anikototv.com full chain mapping:
// /filter/?q= → /watch/{slug} → data-id → episode list → server list → embed.
// Also: does anikototv share the anime.vidy.st slug (jujutsu-kaisen-tv-8ssye)?
import { gotScraping } from 'got-scraping';
import * as cheerio from 'cheerio';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anikototv.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, referer, accept) {
  const res = await gotScraping.get(url, {
    headers: {
      'User-Agent': UA, Accept: accept || 'text/html,application/xhtml+xml,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9', 'X-Requested-With': 'XMLHttpRequest',
      ...(referer && { Referer: referer }),
    },
    timeout: { request: 20000 }, throwHttpErrors: false, http2: false,
  });
  return { status: res.statusCode, body: String(res.body || '') };
}

// 1. search
console.log('=== 1. /filter/?q=jujutsu kaisen ===');
const sr = await get(`${BASE}/filter/?q=jujutsu%20kaisen`, `${BASE}/home/`);
console.log('status:', sr.status, 'len:', sr.body.length);
const links = [...new Set([...sr.body.matchAll(/href="(\/watch\/[^"#?]+)"/g)].map((m) => m[1]))];
console.log('watch links:', JSON.stringify(links.slice(0, 10)));

// titles next to links
const $ = cheerio.load(sr.body);
const cards = [];
$('a[href^="/watch/"]').each((_i, el) => {
  const href = $(el).attr('href');
  const t = $(el).find('.name, .title, h3, .card-title').first().text().trim()
    || $(el).attr('title') || $(el).text().trim().split('\n')[0];
  if (href && !cards.some((c) => c.href === href)) cards.push({ href, title: t.slice(0, 60) });
});
console.log('cards:', JSON.stringify(cards.slice(0, 10), null, 1));

// 2. does the vidy slug exist here?
const hasVidySlug = links.some((l) => l.includes('jujutsu-kaisen-tv-8ssye'));
console.log('vidy slug jujutsu-kaisen-tv-8ssye present:', hasVidySlug);

// pick the JJK TV row
const pick = cards.find((c) => /\/watch\/jujutsu-kaisen(-tv)?[^/]*\/?$/.test(c.href)) || cards[0];
if (!pick) { console.log('NO WATCH LINK — dump head:', JSON.stringify(sr.body.slice(0, 1200))); process.exit(0); }

// 3. watch page
console.log('\n=== 2. watch page ===', pick.href, `(${pick.title})`);
await sleep(600);
const w = await get(`${BASE}${pick.href}`, `${BASE}/home/`);
console.log('status:', w.status, 'len:', w.body.length);
const dataId = w.body.match(/data-id="(\d+)"/);
console.log('data-id:', dataId ? dataId[1] : null);
const ajaxRefs = [...new Set([...w.body.matchAll(/(\/ajax\/[a-z0-9/_-]*)/g)].map((m) => m[1]))];
console.log('ajax refs:', JSON.stringify(ajaxRefs));
const vrfCode = w.body.match(/vrf["'\s:=]+([A-Za-z0-9+/=]{6,})/);
console.log('vrf sample:', vrfCode ? vrfCode[1].slice(0, 40) : null);
// how does the page JS build the vrf / ajax calls?
const apiHints = [...new Set([...w.body.matchAll(/["'](\/ajax\/[^"']{3,60})["']/g)].map((m) => m[1]))];
console.log('quoted ajax paths:', JSON.stringify(apiHints.slice(0, 10)));
// look for the RC4 key hint
const keyHints = [...new Set([...w.body.matchAll(/["']([a-z-]*hash[a-z-]*|simple[a-z-]*)["']/gi)].map((m) => m[1]))];
console.log('hash key hints:', JSON.stringify(keyHints.slice(0, 6)));

// save page for offline RE
const fs = await import('fs');
fs.writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task250_watch_page.html', w.body);

// 4. episode list via the same ajax API as anikoto.cz
console.log('\n=== 3. episode list ajax ===');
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

if (dataId) {
  await sleep(500);
  const ep = await get(`${BASE}/ajax/episode/list/${dataId[1]}?style=grid&vrf=${encodeURIComponent(vrf(dataId[1]))}`, `${BASE}${pick.href}`);
  console.log('ep-list status:', ep.status, 'len:', ep.body.length, 'head:', JSON.stringify(ep.body.slice(0, 200)));
  let epHtml = ep.body;
  try { const j = JSON.parse(ep.body); epHtml = j.result || ''; console.log('json ok, result len:', epHtml.length); } catch { /* html */ }
  const $$ = cheerio.load(epHtml);
  const eps = [];
  $$('a[data-ids]').each((_i, e2) => { if (eps.length < 3) eps.push({ num: $$(e2).attr('data-num'), slug: $$(e2).attr('data-slug'), ids: String($$(e2).attr('data-ids')).slice(0, 60) }); });
  console.log('episodes:', $$('a[data-ids]').length, JSON.stringify(eps));
  const ep1 = eps.find((e2) => String(e2.num) === '1') || eps[0];
  if (ep1) {
    await sleep(500);
    console.log('\n=== 4. server list ===');
    const sl = await get(`${BASE}/ajax/server/list?servers=${encodeURIComponent(ep1.ids)}`, `${BASE}${pick.href}/ep-1`);
    console.log('server-list status:', sl.status, 'len:', sl.body.length, 'head:', JSON.stringify(sl.body.slice(0, 150)));
    let svHtml = sl.body;
    try { const j = JSON.parse(sl.body); svHtml = j.result || ''; } catch { /* html */ }
    const $$$ = cheerio.load(svHtml);
    const servers = [];
    $$$('.type').each((_i, te) => {
      const type = $$$(`${te}`).attr?.('data-type') || 'sub';
      $$$(te).find('li[data-link-id]').each((_j, li) => {
        servers.push({ type, name: $$$(li).text().trim(), linkId: $$$(li).attr('data-link-id') });
      });
    });
    console.log('servers:', JSON.stringify(servers, null, 1).slice(0, 1000));
    // 5. embeds
    const chosen = [...servers.filter((s) => s.type === 'sub').slice(0, 2), ...servers.filter((s) => s.type === 'dub').slice(0, 2)];
    if (chosen.length) {
      console.log('\n=== 5. embed URLs ===');
      for (const s of chosen) {
        await sleep(400);
        const er = await get(`${BASE}/ajax/server?get=${encodeURIComponent(s.linkId)}`, `${BASE}${pick.href}/ep-1`, 'application/json');
        let url = null;
        try { const j = JSON.parse(er.body); url = j?.result?.url || j?.result || null; } catch { /* */ }
        console.log(`[${s.type}] ${s.name}: HTTP ${er.status} → ${typeof url === 'string' ? url.slice(0, 130) : JSON.stringify(url)?.slice(0, 130)}`);
      }
    }
  }
}
console.log('\nDONE');
