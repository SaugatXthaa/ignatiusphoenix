import { msGet } from './ms_client3.mjs';
import fs from 'fs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function extractVideos(html) {
  let t = html.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
  const vi = t.indexOf('"videos":[');
  if (vi < 0) return null;
  let depth = 0, end = -1;
  for (let i = vi + 9; i < t.length; i++) {
    if (t[i] === '[') depth++; else if (t[i] === ']') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  try {
    const raw = t.slice(vi + 9, end);
    const cleaned = raw.replace(/,\{"s":"arr"\}/g, '');
    return JSON.parse(cleaned);
  } catch { return null; }
}
// probe list: path → label
const targets = [
  ['/tv-show/jujutsu-kaisen', 'JJK show'],
  ['/episode/jujutsu-kaisen/1-1', 'JJK S1E1'],
  ['/tv-show/solo-leveling', 'SoloLeveling show'],
  ['/episode/solo-leveling/1-1', 'SoloLeveling S1E1'],
  ['/tv-show/sakamoto-days', 'Sakamoto show'],
  ['/episode/sakamoto-days/1-1', 'Sakamoto S1E1'],
  ['/movie/demon-slayer-kimetsu-no-yaiba-infinity-castle', 'InfinityCastle movie'],
  ['/movie/chainsaw-man-the-movie-reze-arc', 'RezeArc movie'],
  ['/movie/a-silent-voice-the-movie', 'SilentVoice movie'],
  ['/tv-show/spider-noir', 'SpiderNoir show'],
  ['/episode/spider-noir/1-1', 'SpiderNoir S1E1'],
  ['/movie/marty-supreme', 'MartySupreme movie'],
  ['/tv-show/the-boys', 'TheBoys show'],
  ['/episode/the-boys/1-1', 'TheBoys S1E1'],
];
const out = [];
for (const [p, label] of targets) {
  const r = await msGet(p);
  const vids = r.status === 200 ? extractVideos(r.body) : null;
  const servers = vids && Array.isArray(vids) ? vids.flat().filter(v => v && v.label) : [];
  console.log(`${label}: ${r.status} len=${r.body.length} servers=${servers.length}`);
  servers.forEach(s => console.log('   ·', JSON.stringify(s).slice(0, 150)));
  if (servers.length) fs.appendFileSync('/tmp/ms_survey_servers.txt', `${label} (${p})\n` + servers.map(s => '  ' + JSON.stringify(s)).join('\n') + '\n');
  await sleep(1800);
}
