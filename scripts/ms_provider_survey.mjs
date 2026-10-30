import { msGet } from './ms_client3.mjs';
import { got } from 'got-scraping';
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// 1. collect items
const pages = ['/browse', '/movies', '/tv-shows'];
const items = new Set();
for (const p of pages) {
  const r = await msGet(p);
  [...r.body.matchAll(/href="https:\/\/multishows\.top\/(movie|tv-show)\/([a-z0-9-]+)"/g)].forEach(m => items.add(`/${m[1]}/${m[2]}`));
  await sleep(1000);
}
console.log('items:', items.size);
// 2. per item: servers → embed pages → inner hosts
const results = [];
const list = [...items].slice(0, 26);
for (const p of list) {
  const r = await msGet(p);
  if (r.status !== 200) continue;
  let t = r.body.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
  const vi = t.indexOf('"videos":[');
  if (vi < 0) continue;
  let depth = 0, end = -1;
  for (let i = vi + 9; i < t.length; i++) { if (t[i] === '[') depth++; else if (t[i] === ']') { depth--; if (depth === 0) { end = i + 1; break; } } }
  try {
    const j = JSON.parse(t.slice(vi + 9, end));
    const servers = (Array.isArray(j[0]) ? j[0] : []).map(e => Array.isArray(e) ? e[0] : e).filter(v => v && v.label);
    for (const s of servers) results.push({ item: p.split('/').pop(), type: s.type, label: s.label, id: s.link.split('/').pop() });
  } catch {}
  await sleep(1000);
}
console.log('servers found:', results.length);
// 3. probe hls-type and embed-type inner iframes
const inner = [];
for (const s of results) {
  const r = await msGet(`/embed/${s.id}`, { headers: { accept: '*/*' } });
  const src = (r.body.match(/<source\s+src="([^"]+)"/) || [])[1];
  const iframe = (r.body.match(/iframe[^>]*src="([^"]+)"/) || [])[1];
  inner.push({ ...s, src, iframe });
  await sleep(700);
}
// 4. for filesforever/iqsmart ones → call embedhelper2 → mresult
const out = [];
for (const s of inner) {
  if (s.src) { out.push({ ...s, kind: 'direct-source', stream: s.src }); continue; }
  if (!s.iframe) continue;
  const host = new URL(s.iframe).host;
  if (host.includes('iqsmartgames') || host.includes('filesforever')) {
    const sid = s.iframe.split('/').pop().split('?')[0];
    try {
      const r = await got('https://pro.iqsmartgames.com/embedhelper2.php', { method: 'POST', body: `sid=${sid}&UserFavSite=&currentDomain=${encodeURIComponent('["multishows.top","pro.iqsmartgames.com"]')}`, headers: { 'user-agent': UA, referer: s.iframe, 'content-type': 'application/x-www-form-urlencoded' }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 25000 } });
      if (r.statusCode === 200) {
        try {
          const j = JSON.parse(r.body);
          const mr = j.mresult ? JSON.parse(Buffer.from(j.mresult, 'base64').toString()) : {};
          out.push({ ...s, kind: 'iqsmart', providers: mr });
        } catch { out.push({ ...s, kind: 'iqsmart-parse-fail' }); }
      }
    } catch (e) { out.push({ ...s, kind: 'iqsmart-err' }); }
    await sleep(900);
  } else out.push({ ...s, kind: 'host:' + host });
}
fs.writeFileSync('/tmp/ms_provider_survey.json', JSON.stringify(out, null, 1));
console.log('classified:', out.length);
out.slice(0, 30).forEach(o => console.log('·', o.item?.slice(0, 20), o.type, (o.label || '').slice(0, 30), '→', o.kind, o.stream ? o.stream.slice(0, 60) : '', o.providers ? JSON.stringify(o.providers) : ''));
