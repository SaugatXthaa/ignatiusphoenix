import { msGet } from './ms_client3.mjs';
import fs from 'fs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const { extractServers } = await import('./ms_survey3.mjs').catch(() => ({}));
// reuse function inline
function extractServersInline(html) {
  let t = html.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
  const vi = t.indexOf('"videos":[');
  if (vi < 0) return [];
  let depth = 0, end = -1;
  for (let i = vi + 9; i < t.length; i++) {
    if (t[i] === '[') depth++; else if (t[i] === ']') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  try {
    const j = JSON.parse(t.slice(vi + 9, end));
    const list = Array.isArray(j[0]) ? j[0] : [];
    return list.map(e => Array.isArray(e) ? e[0] : e).filter(v => v && v.label);
  } catch { return []; }
}
// Browse pages to gather many item URLs
const items = new Set();
for (const page of ['/browse', '/movies', '/tv-shows', '/top-imdb', '/trending']) {
  const r = await msGet(page);
  if (r.status !== 200) continue;
  [...r.body.matchAll(/href="https:\/\/multishows\.top\/(movie|tv-show)\/([a-z0-9-]+)"/g)].forEach(m => items.add(m[0].replace('href="', '').replace('"', '')));
  await sleep(1200);
}
console.log('items found:', items.size);
const list = [...items].slice(0, 45);
const hostStats = new Map();
const hlsList = [];
let processed = 0;
for (const url of list) {
  const r = await msGet(url);
  processed++;
  if (r.status !== 200) continue;
  const servers = extractServersInline(r.body);
  for (const s of servers) {
    const type = s.type;
    const lbl = s.label;
    hostStats.set(type, (hostStats.get(type) || 0) + 1);
    if (type === 'hls') hlsList.push({ url, id: s.link.split('/').pop(), label: lbl });
  }
  await sleep(900);
}
console.log('processed:', processed, '| server types:', [...hostStats.entries()]);
console.log('hls-type embeds found:', hlsList.length);
hlsList.slice(0, 20).forEach(h => console.log('  ·', h.id, '|', h.label.slice(0, 60), '|', h.url.split('/').pop()));
fs.writeFileSync('/tmp/ms_hls_list.json', JSON.stringify(hlsList, null, 1));
