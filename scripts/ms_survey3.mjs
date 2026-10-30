import { msGet } from './ms_client3.mjs';
import fs from 'fs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
export function extractServers(html) {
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
    return list.map(entry => Array.isArray(entry) ? entry[0] : entry).filter(v => v && v.label);
  } catch { return []; }
}
const targets = [
  ['/episode/jujutsu-kaisen/1-1', 'JJK S1E1'],
  ['/episode/solo-leveling/1-1', 'SoloLeveling S1E1'],
  ['/episode/sakamoto-days/1-1', 'Sakamoto S1E1'],
  ['/episode/frieren-beyond-journey-s-end/1-1', 'Frieren S1E1'],
  ['/movie/chainsaw-man-the-movie-reze-arc', 'RezeArc'],
  ['/movie/a-silent-voice-the-movie', 'SilentVoice'],
  ['/episode/spider-noir/1-1', 'SpiderNoir S1E1'],
  ['/episode/the-boys/1-1', 'TheBoys S1E1'],
  ['/movie/marty-supreme', 'MartySupreme'],
  ['/movie/project-hail-mary', 'ProjectHailMary'],
  ['/tv-show/from', 'From S1E1'],
  ['/episode/from/1-1', 'From S1E1'],
  ['/movie/thunderbolts', 'Thunderbolts'],
  ['/tv-show/gen-v', 'GenV'],
  ['/episode/gen-v/1-1', 'GenV S1E1'],
];
for (const [p, label] of targets) {
  const r = await msGet(p);
  if (r.status !== 200) { console.log(`${label}: HTTP ${r.status}`); continue; }
  const servers = extractServers(r.body);
  console.log(`${label}: ${servers.length} servers`);
  servers.forEach(s => console.log('   ·', `${s.label} [${s.type}]`, s.link.replace('https://multishows.top', '')));
  if (servers.length) fs.appendFileSync('/tmp/ms_servers_map.txt', `${label}|${p}\n` + servers.map(s => JSON.stringify(s)).join('\n') + '\n\n');
  await sleep(1600);
}
