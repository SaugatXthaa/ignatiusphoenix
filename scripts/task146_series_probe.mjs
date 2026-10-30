#!/usr/bin/env node
// Task 146: series round + per-card device-like probe for anime sources
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const [id, season, episode] = process.argv.slice(2);
const sid = `${id}:${season}:${episode}`;

const res = await fetch(`${BASE}/stream/series/${sid}.json`, { headers: { accept: 'application/json' } });
const j = await res.json();
const streams = j.streams || [];
console.log(`PROD series/${sid}: ${streams.length} cards`);

// group by source tag in name
const bySrc = new Map();
for (const s of streams) {
  const m = (s.name || '').match(/·\s*(.+?)\s*(?:·|$)/) || (s.name || '').match(/PhoeniX · \S+ · (.+?)(?:\s*·|$)/);
  const src = m ? m[1].trim() : (s.name || '?').split('·').pop().trim();
  if (!bySrc.has(src)) bySrc.set(src, []);
  bySrc.get(src).push(s);
}
console.log('\n── cards per source ──');
for (const [src, cards] of [...bySrc.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(src.padEnd(24), cards.length);
}

// probe first 2 cards per anime-ish source
const ANIME = ['AniKage', 'Animo', 'AniChan', 'AniDoor', 'AniBD', 'AniKoto', 'AnimeKai', 'HiAnime', 'AnimeFlix', 'AnimeSuge', 'AnimeGG', 'AniMoTV', 'ReAnime', '2Peckle', 'AnimesDigital', 'Animesuge'];
console.log('\n── device-like probe (first 2 cards per anime source) ──');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
for (const [src, cards] of bySrc) {
  if (!ANIME.some(a => src.toLowerCase().startsWith(a.toLowerCase().slice(0, 6)))) continue;
  for (const s of cards.slice(0, 2)) {
    const url = s.url || s.externalUrl;
    let verdict = '';
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
      const ct = r.headers.get('content-type') || '';
      const head = (await r.text()).slice(0, 120).replace(/\n/g, ' ');
      verdict = `HTTP ${r.status} ${ct.slice(0, 30)} | ${head.slice(0, 80)}`;
    } catch (e) { verdict = 'FETCH FAIL: ' + e.message.slice(0, 60); }
    console.log(`[${src}] ${(s.title || '').split('\n')[0].slice(0, 40)} → ${verdict}`);
  }
}
