import { msGet } from './ms_client3.mjs';
import { got } from 'got-scraping';
import fs from 'fs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// find the azonahub/filesforever embeds again
const items = ['/movie/the-colony-2', '/movie/seeking-a-friend-for-the-end-of-the-world', '/movie/doing-life'];
const embeds = [];
for (const p of items) {
  const r = await msGet(p);
  if (r.status !== 200) continue;
  let t = r.body.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
  const vi = t.indexOf('"videos":[');
  let depth = 0, end = -1;
  for (let i = vi + 9; i < t.length; i++) { if (t[i] === '[') depth++; else if (t[i] === ']') { depth--; if (depth === 0) { end = i + 1; break; } } }
  const j = JSON.parse(t.slice(vi + 9, end));
  const list = Array.isArray(j[0]) ? j[0] : [];
  for (const e of list.map(x => Array.isArray(x) ? x[0] : x).filter(v => v && v.label)) embeds.push({ id: e.link.split('/').pop(), label: e.label, item: p.split('/').pop() });
  await sleep(1000);
}
console.log('embeds:', embeds.length);
for (const e of embeds.slice(0, 6)) {
  const r = await msGet(`/embed/${e.id}`, { headers: { accept: '*/*' } });
  const iframe = (r.body.match(/iframe[^>]*src="([^"]+)"/) || [])[1];
  console.log(`· [${e.id}] ${e.label} → ${iframe || 'NONE'}`);
  if (iframe && (iframe.includes('azonahub') || iframe.includes('filesforever'))) {
    // follow the chain
    const host = new URL(iframe).host;
    const c = await got(iframe, { headers: { 'user-agent': UA, referer: 'https://multishows.top/' }, throwHttpErrors: false, followRedirect: false, https: { rejectUnauthorized: false }, timeout: { request: 30000 } });
    console.log(`   chain[0]: ${c.statusCode} loc=${c.headers.location || '-'} len=${c.body.length}`);
    if (c.statusCode === 200 && c.body.length > 1000) {
      fs.writeFileSync(`/tmp/ms_chain_${e.id}.html`, c.body);
      // look for player/file refs
      for (const pat of ['iframe', 'file', 'm3u8', 'mp4', 'download', 'api', 'window.location', 'link']) {
        const ms = [...c.body.matchAll(new RegExp('.{60}' + pat + '.{110}', 'gi'))].map(m => m[0].replace(/\s+/g, ' '));
        if (ms.length) { console.log(`   · ${pat}:`); [...new Set(ms)].slice(0, 2).forEach(x => console.log('     ', x.slice(0, 165))); }
      }
    }
  }
  await sleep(1200);
}
