// Task 250 probe 8 — server mapping + JJK end-to-end through the new chain.
import { gotScraping } from 'got-scraping';
import crypto from 'crypto';
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAGE_KEY = 'ftqPWnK1A1VU7JFMLIxyCoFGWKeh5dmvDd34azebmgU';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, referer, accept) {
  const res = await gotScraping.get(url, {
    headers: { 'User-Agent': UA, Accept: accept || '*/*', ...(referer && { Referer: referer }) },
    timeout: { request: 20000 }, throwHttpErrors: false, http2: false,
  });
  return { status: res.statusCode, body: String(res.body || '') };
}
function unscramble(b64url) {
  const b64 = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const raw = b64(b64url);
  const key = b64(PAGE_KEY);
  const ct = raw.subarray(12);
  const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  d.setAuthTag(ct.subarray(ct.length - 16));
  return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]).toString('utf8');
}

// 0. catalog cache for tests
if (!fs.existsSync('scripts/task250_index.json')) {
  const idx = await get('https://anikototv.com/filter-index.json', 'https://anikototv.com/', 'application/json');
  fs.writeFileSync('scripts/task250_index.json', idx.body);
  console.log('index cached:', idx.body.length, 'bytes');
}
const index = JSON.parse(fs.readFileSync('scripts/task250_index.json', 'utf8'));
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const find = (q) => index.filter((r) => norm(r.n).includes(q) || norm(r.j).includes(q)).slice(0, 6).map((r) => ({ n: r.n, j: r.j, s: r.s, f: r.f, tt: r.tt, sb: r.sb }));

console.log('=== catalog rows: JJK / Frieren / One Piece ===');
console.log(JSON.stringify(find('jujutsu kaisen'), null, 1));
console.log(JSON.stringify(find('frieren'), null, 1));
console.log(JSON.stringify(find('one piece'), null, 1).slice(0, 700));

// JJK S1 watch page → sv pills + labels + F
const jjkRow = index.find((r) => norm(r.n) === 'jujutsu kaisen') || index.find((r) => norm(r.n) === 'jujutsu kaisen season 2');
console.log('\n=== JJK row picked:', jjkRow.n, jjkRow.s, '===');
const w = await get(`https://anikototv.com/watch/${jjkRow.s}/`, 'https://anikototv.com/home/');
console.log('watch status:', w.status, 'len:', w.body.length);
const F = (w.body.match(/F="([A-Za-z0-9_-]{20,})"/) || [])[1];
console.log('F:', F ? F.slice(0, 20) + '…' : null);

// sv pills with labels + disabled state
const pills = [...w.body.matchAll(/<button[^>]*class="[^"]*sv-pill[^"]*"[^>]*>([\s\S]*?)<\/button>/gi)].map((m) => {
  const attrs = m[0].match(/data-sv=(\d+)/);
  const label = (m[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return { sv: attrs ? +attrs[1] : null, label, disabled: /disabled/.test(m[0].split('>')[0]) };
});
console.log('sv pills:', JSON.stringify(pills, null, 1));
const langs = [...new Set([...w.body.matchAll(/data-lang=(sub|dub)/gi)].map((m) => m[1]))];
console.log('lang pills:', JSON.stringify(langs));

// episode range
const epNums = [...new Set([...w.body.matchAll(/data-num=(\d+)/g)].map((m) => +m[1]))].sort((a, b) => a - b);
console.log('episodes:', epNums.length, 'first:', epNums[0], 'last:', epNums[epNums.length - 1]);

// probe all sv × lang for ep1
console.log('\n=== /get/ probe all servers (ep1) ===');
for (const lang of ['sub', 'dub']) {
  for (const sv of [1, 2, 3, 4]) {
    const r = await get(`https://play.anikototv.com/get/${encodeURIComponent(`${F}.1.${sv}.${lang}`)}`, 'https://play.anikototv.com/watch', 'application/json');
    let out = `HTTP ${r.status}`;
    if (r.status === 200) {
      try {
        const j = JSON.parse(r.body);
        if (j.mode === 'embed' && j.info) {
          try { out += ` → ${unscramble(j.info)}`; } catch (e) { out += ` → decrypt-fail ${e.message}`; }
        } else out += ` → mode=${j.mode} info=${String(j.info).slice(0, 70)}`;
      } catch { out += ' → non-json'; }
    }
    console.log(`[${lang} sv${sv}] ${out}`);
    await sleep(500);
  }
}
console.log('\nDONE');
