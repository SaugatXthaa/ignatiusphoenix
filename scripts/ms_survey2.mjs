import { msGet } from './ms_client3.mjs';
import fs from 'fs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function extractVideos(html) {
  let t = html.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
  const vi = t.indexOf('"videos":[');
  if (vi < 0) return { err: 'no-videos-key' };
  let depth = 0, end = -1;
  for (let i = vi + 9; i < t.length; i++) {
    if (t[i] === '[') depth++; else if (t[i] === ']') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  try { return { vids: JSON.parse(t.slice(vi + 9, end)) }; }
  catch (e) { return { err: 'parse: ' + e.message, raw: t.slice(vi + 9, Math.min(end, vi + 300)) }; }
}
const targets = [
  ['/episode/jujutsu-kaisen/1-1', 'JJK S1E1'],
  ['/episode/solo-leveling/1-1', 'SoloLeveling S1E1'],
  ['/episode/sakamoto-days/1-1', 'Sakamoto S1E1'],
  ['/movie/chainsaw-man-the-movie-reze-arc', 'RezeArc'],
  ['/movie/a-silent-voice-the-movie', 'SilentVoice'],
  ['/episode/spider-noir/1-1', 'SpiderNoir S1E1'],
  ['/episode/the-boys/1-1', 'TheBoys S1E1'],
  ['/episode/frieren-beyond-journey-s-end/1-28', 'Frieren S1E28'],
  ['/episode/frieren-beyond-journey-s-end/1-1', 'Frieren S1E1'],
  ['/movie/marty-supreme', 'MartySupreme'],
];
for (const [p, label] of targets) {
  const r = await msGet(p);
  if (r.status !== 200) { console.log(`${label}: HTTP ${r.status}`); continue; }
  const t = r.body.replace(/&quot;/g, '"');
  const upcoming = t.includes('video will be added soon');
  const ex = extractVideos(r.body);
  const servers = ex.vids ? ex.vids.flat().filter(v => v && v.label) : [];
  console.log(`${label}: upcoming=${upcoming} servers=${servers.length}${ex.err ? ' err=' + ex.err : ''}`);
  servers.forEach(s => console.log('   ·', JSON.stringify(s).slice(0, 140)));
  if (servers.length) fs.appendFileSync('/tmp/ms_servers_map.txt', `${label}|${p}\n` + servers.map(s => JSON.stringify(s)).join('\n') + '\n\n');
  await sleep(1800);
}
