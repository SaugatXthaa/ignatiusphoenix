import { msGet } from './ms_client3.mjs';
import fs from 'fs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Collect embed ids + labels from the wide survey saved pages? Not saved. Re-fetch 10 items and probe their embeds.
const items = [
  '/movie/superman', '/tv-show/the-pitt', '/movie/frankenstein', '/tv-show/the-boys',
  '/movie/peaky-blinders-the-immortal-man', '/tv-show/chainsaw-man', '/movie/the-colony-2',
  '/movie/doing-life', '/movie/mahendragiri-vaaraahi', '/movie/seeking-a-friend-for-the-end-of-the-world',
];
const hostCount = new Map();
const probe = [];
for (const p of items) {
  const r = await msGet(p);
  if (r.status !== 200) continue;
  let t = r.body.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
  const vi = t.indexOf('"videos":[');
  if (vi < 0) continue;
  let depth = 0, end = -1;
  for (let i = vi + 9; i < t.length; i++) { if (t[i] === '[') depth++; else if (t[i] === ']') { depth--; if (depth === 0) { end = i + 1; break; } } }
  try {
    const j = JSON.parse(t.slice(vi + 9, end));
    const list = Array.isArray(j[0]) ? j[0] : [];
    const servers = list.map(e => Array.isArray(e) ? e[0] : e).filter(v => v && v.label);
    for (const s of servers) probe.push({ label: s.label, type: s.type, id: s.link.split('/').pop(), item: p.split('/').pop() });
  } catch {}
  await sleep(1200);
}
console.log('servers to probe:', probe.length);
for (const s of probe.slice(0, 24)) {
  const r = await msGet(`/embed/${s.id}`, { headers: { accept: '*/*' } });
  const src = (r.body.match(/<source\s+src="([^"]+)"/) || [])[1];
  const iframe = (r.body.match(/iframe[^>]*src="([^"]+)"/) || [])[1];
  let host = src ? new URL(src).host : (iframe ? new URL(iframe).host : 'DEAD/EMPTY');
  hostCount.set(host, (hostCount.get(host) || 0) + 1);
  console.log(`· ${s.item.slice(0, 24).padEnd(24)} ${s.type.padEnd(5)} ${s.label.slice(0, 42).padEnd(42)} → ${host}`);
  await sleep(900);
}
console.log('HOST MAP:', [...hostCount.entries()]);
