#!/usr/bin/env node
// Task 146: measure subtitle track end-timestamps vs the title runtime.
// A track whose last timestamp is far from the movie/episode runtime belongs
// to different content (episode subs on a movie, another cut, etc.)
import fs from 'fs';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const id = process.argv[2] || 'tt32820897';
const type = process.argv[3] || 'movie';
const RUNTIME_MIN = Number(process.argv[4] || 154);

const res = await fetch(`${BASE}/stream/${type}/${id}.json`, { headers: { accept: 'application/json' } });
const j = await res.json();
const card = (j.streams || []).find(s => s.subtitles?.length);
if (!card) { console.log('no card with subs'); process.exit(0); }

const toSec = (ts) => {
  const m = ts.match(/(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/);
  if (!m) return -1;
  return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
};

const targetSec = RUNTIME_MIN * 60;
console.log(`target runtime: ${RUNTIME_MIN} min (${Math.round(targetSec)}s)\n`);
console.log('lang'.padEnd(22), 'prov'.padEnd(10), 'end', '   verdict');
const picks = [];
const seenProv = new Map();
for (const t of card.subtitles) {
  const prov = t.id?.startsWith('gr-') ? 'granite' : t.id?.startsWith('nk-') ? 'natsuki' : t.id?.startsWith('sc-') ? 'subcat' : 'opensubs';
  // sample up to 3 per provider
  if ((seenProv.get(prov) || 0) >= 3) continue;
  seenProv.set(prov, (seenProv.get(prov) || 0) + 1);
  picks.push(t);
}

for (const t of picks) {
  const prov = t.id?.startsWith('gr-') ? 'granite' : t.id?.startsWith('nk-') ? 'natsuki' : t.id?.startsWith('sc-') ? 'subcat' : 'opensubs';
  try {
    const r = await fetch(t.url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) });
    const body = await r.text();
    let last = 0;
    for (const m of body.matchAll(/(\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->/g)) last = Math.max(last, toSec(m[0]));
    // SRT fallback: timestamps without --> (cue lines)
    if (last === 0) {
      for (const m of body.matchAll(/(\d{1,3}:\d{1,2}:\d{2}[.,]\d{1,3})/g)) last = Math.max(last, toSec(m[1]));
    }
    const mins = Math.round(last / 60);
    const verdict = Math.abs(last - targetSec) < targetSec * 0.2 ? 'MATCH' : 'WRONG-CONTENT?';
    console.log(String(t.lang).padEnd(22), prov.padEnd(10), `${mins} min`, verdict);
  } catch (e) {
    console.log(String(t.lang).padEnd(22), prov.padEnd(10), 'FETCH FAIL', e.message.slice(0, 40));
  }
}
